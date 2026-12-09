import type { Db } from "../db.js";
import { listTenantIds, runAsTenant, withTx } from "../db.js";
import { buildAs2, buildMdn, readAs2, readMdn, splitMime } from "../edi/as2.js";
import { connectSftp, type SftpConnector, type SftpConfig, type SftpSession } from "../edi/sftp.js";
import { openSecrets } from "../edi/secrets.js";
import { ediInboundHandler, type Partner } from "./edi.js";
import { checkEndpointUrl } from "./automation.js";

export type HttpPost = (url: string, headers: Record<string, string>, body: Buffer) => Promise<{ status: number; headers: Record<string, string>; body: Buffer }>;
export const realPost: HttpPost = async (url, headers, body) => {
  const r = await fetch(url, { method: "POST", headers, body: new Uint8Array(body), redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const h: Record<string, string> = {};
  r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
  return { status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) };
};

export interface TransportDeps { connect?: SftpConnector; post?: HttpPost; lookup?: (host: string) => Promise<string[]> }
const BACKOFF = [60, 300, 1800, 7200, 43200];
export const MAX_SEND_ATTEMPTS = BACKOFF.length + 1;

/** Latin-1 for the UNOA/UNOB/UNOC character sets, which is what EDIFACT mostly is; UTF-8 otherwise. */
export const decodeEdi = (b: Buffer) => (/UNB\+UNO[ABC]/.test(b.subarray(0, 80).toString("latin1")) ? b.toString("latin1") : b.toString("utf8"));
const encodeEdi = (t: string) => (/UNB\+UNO[ABC]/.test(t.slice(0, 80)) ? Buffer.from(t, "latin1") : Buffer.from(t, "utf8"));

const sftpConfig = (p: Partner): SftpConfig & { inboundDir: string; outboundDir: string } => {
  const c = p.transport_config as Record<string, string | number>, s = openSecrets(p.secrets_enc);
  return {
    host: String(c.host ?? ""), port: Number(c.port ?? 22), username: String(c.username ?? ""), password: s.password, privateKey: s.privateKey,
    hostFingerprint: String(c.hostFingerprint ?? ""), inboundDir: String(c.inboundDir ?? "/in"), outboundDir: String(c.outboundDir ?? "/out"),
  };
};
const fileName = (type: string, ref: string) => `${type}_${ref}.edi`;

/** Sends one partner's waiting messages over its transport. Returns how many were delivered. */
export async function deliverPartner(db: Db, tenantId: string, p: Partner, deps: TransportDeps = {}): Promise<number> {
  if (p.transport === "api") return 0;
  const due = (await db.query<{ id: string; message_type: string; interchange_ref: string; raw: string; attempts: number }>(
    "SELECT id, message_type, interchange_ref, raw, attempts FROM edi_messages WHERE tenant_id = $1 AND partner_id = $2 AND direction = 'out' AND status = 'pending' AND next_attempt_at <= now() ORDER BY created_at LIMIT 50", [tenantId, p.id])).rows;
  if (!due.length) return 0;
  let sent = 0;
  const done = (id: string, ref: string | null) => db.query("UPDATE edi_messages SET status = 'sent', processed_at = now(), transport_ref = $2, last_error = NULL WHERE id = $1", [id, ref]);
  const failed = (id: string, attempts: number, error: string) => attempts + 1 >= MAX_SEND_ATTEMPTS
    ? db.query("UPDATE edi_messages SET status = 'nacked', attempts = attempts + 1, last_error = $2 WHERE id = $1", [id, `Gave up after ${attempts + 1} attempts: ${error}`])
    : db.query("UPDATE edi_messages SET attempts = attempts + 1, last_error = $2, next_attempt_at = now() + make_interval(secs => $3) WHERE id = $1", [id, error, BACKOFF[attempts]]);
  if (p.transport === "sftp") {
    let session: SftpSession;
    try { session = await (deps.connect ?? connectSftp)(sftpConfig(p)); } catch (e) { for (const m of due) await failed(m.id, m.attempts, `SFTP: ${(e as Error).message}`); return 0; }
    try {
      const dir = sftpConfig(p).outboundDir;
      for (const m of due) {
        try { const name = fileName(m.message_type, m.interchange_ref); await session.write(`${dir}/${name}.part`, encodeEdi(m.raw)); await session.move(`${dir}/${name}.part`, `${dir}/${name}`); await done(m.id, name); sent++; }
        catch (e) { await failed(m.id, m.attempts, `SFTP: ${(e as Error).message}`); }
      }
    } finally { await session.end(); }
    return sent;
  }
  // AS2
  const c = p.transport_config as Record<string, string>, s = openSecrets(p.secrets_enc);
  const post = deps.post ?? realPost;
  for (const m of due) {
    try {
      if (!c.url || !p.partner_cert || !p.our_cert || !s.ourKey) throw new Error("AS2 is not fully set up (URL, partner certificate, our certificate and key).");
      const problem = await checkEndpointUrl(c.url, deps.lookup);
      if (problem) throw new Error(problem);
      const out = await buildAs2({ payload: encodeEdi(m.raw), filename: fileName(m.message_type, m.interchange_ref), from: c.as2From, to: c.as2To, subject: `${m.message_type} ${m.interchange_ref}`, ourCert: p.our_cert, ourKey: s.ourKey, partnerCert: p.partner_cert, encrypt: c.encrypt !== "false" && (c.encrypt as unknown) !== false });
      const res = await post(c.url, out.headers, out.body);
      if (res.status >= 300) throw new Error(`The partner answered HTTP ${res.status}.`);
      if (res.body.length === 0) { await done(m.id, out.messageId); sent++; continue; } // receipt will come separately
      const mdn = await readMdn({ headers: res.headers, body: res.body, partnerCert: p.partner_cert, expectedMic: out.mic });
      if (!mdn.ok) throw new Error(`The partner refused the message: ${mdn.text}`);
      if (mdn.micMatches === false) throw new Error("The receipt's integrity code does not match what we sent.");
      await done(m.id, out.messageId); sent++;
    } catch (e) { await failed(m.id, m.attempts, (e as Error).message); }
  }
  return sent;
}

/** Fetches a partner's waiting files from its SFTP server and processes them. Processed files move to `processed/`, refused ones to `rejected/`. */
export async function pollPartner(db: Db, tenantId: string, p: Partner, deps: TransportDeps = {}): Promise<{ files: number; failed: number }> {
  if (p.transport !== "sftp") return { files: 0, failed: 0 };
  const cfg = sftpConfig(p);
  const session = await (deps.connect ?? connectSftp)(cfg);
  let files = 0, failed = 0;
  try {
    for (const dir of ["processed", "rejected"]) await session.mkdir(`${cfg.inboundDir}/${dir}`).catch(() => undefined);
    for (const f of (await session.list(cfg.inboundDir)).filter((x) => !x.name.startsWith(".") && !x.name.endsWith(".part") && x.size <= 5_000_000)) {
      const path = `${cfg.inboundDir}/${f.name}`;
      let ok = true;
      try { await ediInboundHandler(db, tenantId, decodeEdi(await session.read(path)), `sftp:${p.name}`, { viaPartnerId: p.id }); } catch { ok = false; failed++; }
      await session.move(path, `${cfg.inboundDir}/${ok ? "processed" : "rejected"}/${Date.now()}-${f.name}`);
      files++;
    }
  } finally { await session.end(); }
  return { files, failed };
}

/** One pass for every company: collect from SFTP partners, then send what is waiting. Safe to run often; one broken partner never stops the rest. */
export async function runEdiTransports(db: Db, deps: TransportDeps = {}, log: (e: unknown, msg: string) => void = () => undefined): Promise<void> {
  for (const tenantId of await listTenantIds(db)) {
    await runAsTenant(tenantId, async () => {
      const partners = (await db.query<Partner>("SELECT * FROM edi_partners WHERE tenant_id = $1 AND active AND transport <> 'api'", [tenantId])).rows;
      for (const p of partners) {
        try { await pollPartner(db, tenantId, p, deps); } catch (e) { log(e, `EDI poll failed for ${p.name}`); }
        try { await deliverPartner(db, tenantId, p, deps); } catch (e) { log(e, `EDI delivery failed for ${p.name}`); }
      }
    }).catch((e) => log(e, "EDI pass failed"));
  }
}

/** The AS2 receiver: one request in, one receipt out. */
export async function receiveAs2(db: Db, tenantId: string, partnerId: string, headers: Record<string, string>, body: Buffer, deps: { post?: HttpPost } = {}) {
  const p = (await db.query<Partner>("SELECT * FROM edi_partners WHERE id = $1 AND tenant_id = $2", [partnerId, tenantId])).rows[0];
  const c = (p?.transport_config ?? {}) as Record<string, string>;
  const s = p ? openSecrets(p.secrets_enc) : {};
  const originalId = headers["message-id"] ?? "";
  const reply = async (ok: boolean, mic: string, text?: string) => {
    if (!p?.our_cert || !s.ourKey) return { status: ok ? 200 : 500, headers: {} as Record<string, string>, body: Buffer.from(ok ? "" : text ?? "") };
    const mdn = await buildMdn({ originalMessageId: originalId, from: c.as2To, to: c.as2From, mic, ok, text, ourCert: p.our_cert, ourKey: s.ourKey, sign: true });
    return { status: 200, ...mdn };
  };
  if (!p || !p.partner_cert || !p.our_cert || !s.ourKey) return reply(false, "", "This partner's AS2 settings are incomplete.");
  let mic = "";
  try {
    const got = await readAs2({ headers, body, ourCert: p.our_cert, ourKey: s.ourKey, partnerCert: p.partner_cert, allowUnsigned: c.allowUnsigned === "true" });
    mic = got.mic;
    await ediInboundHandler(db, tenantId, decodeEdi(got.payload), `as2:${p.name}`, { viaPartnerId: p.id });
    // Asynchronous receipts are posted back to the address the partner gave.
    const asyncTo = headers["receipt-delivery-option"];
    if (asyncTo) {
      const mdn = await reply(true, mic);
      void (deps.post ?? realPost)(asyncTo, mdn.headers, mdn.body).catch(() => undefined);
      return { status: 200, headers: {} as Record<string, string>, body: Buffer.alloc(0) };
    }
    return reply(true, mic);
  } catch (e) {
    return reply(false, mic, (e as Error).message.slice(0, 200).replace(/[\r\n]+/g, " "));
  }
}
void withTx; void splitMime;
