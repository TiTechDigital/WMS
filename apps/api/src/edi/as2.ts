import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * AS2 (RFC 4130): EDI over HTTP, signed and encrypted with S/MIME. The cryptography is done by the system's `openssl smime`,
 * which is the mature implementation of exactly this; this module only builds and unpicks the MIME envelopes.
 * Keys and certificates are written to a private temporary folder for the duration of one call and removed afterwards.
 */

export class As2Error extends Error { constructor(readonly code: string, message: string) { super(message); } }

const CRLF = "\r\n";

async function openssl(args: string[], input: Buffer | string, files: Record<string, string> = {}): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "as2-"));
  try {
    const paths: Record<string, string> = {};
    for (const [name, content] of Object.entries(files)) { paths[name] = join(dir, name); await writeFile(paths[name], content, { mode: 0o600 }); }
    const resolved = args.map((a) => (a.startsWith("@") ? paths[a.slice(1)] : a));
    return await new Promise<Buffer>((resolve, reject) => {
      const child = execFile("openssl", resolved, { encoding: "buffer", maxBuffer: 20_000_000, timeout: 30_000 }, (err, stdout, stderr) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          reject(new As2Error(code === "ENOENT" ? "openssl_missing" : "crypto_failed", code === "ENOENT" ? "openssl is not installed on this server." : `openssl: ${stderr.toString().trim().split("\n").pop() ?? "failed"}`));
        } else resolve(stdout);
      });
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input);
    });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Splits a MIME entity into its (unfolded, lower-cased) headers and its body bytes. */
export function splitMime(raw: Buffer): { headers: Record<string, string>; body: Buffer } {
  let i = raw.indexOf("\r\n\r\n"), gap = 4;
  const j = raw.indexOf("\n\n");
  if (i < 0 || (j >= 0 && j < i)) { i = j; gap = 2; }
  if (i < 0) return { headers: {}, body: raw };
  const headers: Record<string, string> = {};
  let last = "";
  for (const line of raw.subarray(0, i).toString("latin1").split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && last) headers[last] += " " + line.trim();
    else { const k = line.indexOf(":"); if (k > 0) { last = line.slice(0, k).trim().toLowerCase(); headers[last] = line.slice(k + 1).trim(); } }
  }
  return { headers, body: raw.subarray(i + gap) };
}

const micOf = (entity: Buffer) => createHash("sha256").update(entity).digest("base64");
const entity = (type: string, payload: Buffer, filename: string) =>
  Buffer.concat([Buffer.from(`Content-Type: ${type}${CRLF}Content-Transfer-Encoding: binary${CRLF}Content-Disposition: attachment; filename="${filename}"${CRLF}${CRLF}`), payload]);

async function sign(content: Buffer, certPem: string, keyPem: string): Promise<Buffer> {
  return openssl(["smime", "-sign", "-binary", "-md", "sha256", "-signer", "@cert.pem", "-inkey", "@key.pem", "-outform", "SMIME"], content, { "cert.pem": certPem, "key.pem": keyPem });
}

export interface As2Out { headers: Record<string, string>; body: Buffer; mic: string; messageId: string }

/** An outgoing AS2 message: the EDI payload, signed with our key, encrypted for the partner. */
export async function buildAs2(i: { payload: Buffer; filename: string; from: string; to: string; subject?: string; ourCert: string; ourKey: string; partnerCert: string; host?: string; encrypt?: boolean }): Promise<As2Out> {
  // Line ends are made CRLF up front so the signed bytes and the received bytes are the same however a mail-style transport treats them.
  const part = entity("application/edifact", Buffer.from(i.payload.toString("latin1").replace(/\r?\n/g, CRLF), "latin1"), i.filename);
  const signed = await sign(part, i.ourCert, i.ourKey);
  const messageId = `<${randomBytes(12).toString("hex")}@${i.host ?? "stokka"}>`;
  const base: Record<string, string> = {
    "as2-version": "1.2", "as2-from": i.from, "as2-to": i.to, "message-id": messageId, subject: i.subject ?? "EDI message",
    "mime-version": "1.0", "disposition-notification-to": "edi@stokka.invalid",
    "disposition-notification-options": "signed-receipt-protocol=required, pkcs7-signature; signed-receipt-micalg=required, sha256",
    "ediint-features": "CEM,multiple-attachments,CEM",
  };
  if (i.encrypt === false) {
    const { headers, body } = splitMime(signed);
    return { headers: { ...base, "content-type": headers["content-type"] }, body, mic: micOf(part), messageId };
  }
  const enc = await openssl(["smime", "-encrypt", "-binary", "-aes256", "-outform", "DER", "@partner.pem"], signed, { "partner.pem": i.partnerCert });
  return { headers: { ...base, "content-type": 'application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"', "content-transfer-encoding": "binary" }, body: enc, mic: micOf(part), messageId };
}

export interface As2In { payload: Buffer; filename: string; mic: string; signed: boolean }

/** Unpicks an incoming AS2 body: decrypts if needed, verifies the signature against the partner's pinned certificate, returns the EDI payload. */
export async function readAs2(i: { headers: Record<string, string>; body: Buffer; ourCert: string; ourKey: string; partnerCert: string; allowUnsigned?: boolean }): Promise<As2In> {
  let type = (i.headers["content-type"] ?? "").toLowerCase(), body = i.body, headers = i.headers;
  if (type.startsWith("application/pkcs7-mime") || type.includes("enveloped-data")) {
    const isB64 = (headers["content-transfer-encoding"] ?? "").toLowerCase() === "base64";
    const der = isB64 ? Buffer.from(body.toString("latin1").replace(/\s+/g, ""), "base64") : body;
    const inner = await openssl(["smime", "-decrypt", "-binary", "-inform", "DER", "-recip", "@cert.pem", "-inkey", "@key.pem"], der, { "cert.pem": i.ourCert, "key.pem": i.ourKey });
    // The decrypted content is itself a MIME entity: keep it whole, its headers belong to what was signed.
    headers = splitMime(inner).headers; body = inner; type = (headers["content-type"] ?? "").toLowerCase();
  } else {
    // Rebuild the entity from the HTTP headers so a signature over it can be checked.
    body = Buffer.concat([Buffer.from(`Content-Type: ${i.headers["content-type"] ?? ""}${CRLF}${CRLF}`), i.body]);
  }
  if (type.startsWith("multipart/signed")) {
    let content: Buffer;
    try {
      content = await openssl(["smime", "-verify", "-binary", "-noverify", "-nointern", "-certfile", "@partner.pem", "-inform", "SMIME"], body, { "partner.pem": i.partnerCert });
    } catch (e) { throw new As2Error("bad_signature", `The signature does not match the partner's certificate. ${(e as Error).message}`); }
    const part = splitMime(content);
    const name = /filename="?([^";]+)"?/i.exec(part.headers["content-disposition"] ?? "")?.[1] ?? "message.edi";
    return { payload: part.body, filename: name, mic: micOf(content), signed: true };
  }
  if (!i.allowUnsigned) throw new As2Error("unsigned", "This partner must sign its messages.");
  const part = splitMime(body);
  return { payload: part.body, filename: "message.edi", mic: micOf(body), signed: false };
}

/** The receipt (MDN) we return for a received message: signed, says processed or failed, and repeats the message integrity code. */
export async function buildMdn(i: { originalMessageId: string; from: string; to: string; mic: string; ok: boolean; text?: string; ourCert: string; ourKey: string; sign?: boolean }): Promise<{ headers: Record<string, string>; body: Buffer }> {
  const b = `mdn-${randomBytes(8).toString("hex")}`;
  const disposition = i.ok ? "automatic-action/MDN-sent-automatically; processed" : `automatic-action/MDN-sent-automatically; processed/Error: ${i.text ?? "unexpected-processing-error"}`;
  const text = `${i.ok ? "The message was received and processed." : `The message was not processed: ${i.text ?? "error"}`}`;
  const report = Buffer.from([
    `Content-Type: multipart/report; report-type=disposition-notification; boundary="${b}"`, "",
    `--${b}`, "Content-Type: text/plain", "Content-Transfer-Encoding: 7bit", "", text, "",
    `--${b}`, "Content-Type: message/disposition-notification", "Content-Transfer-Encoding: 7bit", "",
    "Reporting-UA: Stokka", `Original-Recipient: rfc822; ${i.from}`, `Final-Recipient: rfc822; ${i.from}`,
    `Original-Message-ID: ${i.originalMessageId}`, `Disposition: ${disposition}`, ...(i.ok ? [`Received-Content-MIC: ${i.mic}, sha256`] : []), "",
    `--${b}--`, "",
  ].join(CRLF));
  const base = { "as2-version": "1.2", "as2-from": i.from, "as2-to": i.to, "message-id": `<${randomBytes(12).toString("hex")}@stokka>`, "mime-version": "1.0" };
  if (i.sign === false) { const m = splitMime(report); return { headers: { ...base, "content-type": m.headers["content-type"] }, body: m.body }; }
  const signed = await sign(report, i.ourCert, i.ourKey);
  const m = splitMime(signed);
  return { headers: { ...base, "content-type": m.headers["content-type"] }, body: m.body };
}

export interface MdnResult { ok: boolean; micMatches: boolean | null; text: string }
/** Reads the receipt a partner returned for our message. */
export async function readMdn(i: { headers: Record<string, string>; body: Buffer; partnerCert: string; expectedMic: string }): Promise<MdnResult> {
  let entityBytes: Buffer;
  const type = (i.headers["content-type"] ?? "").toLowerCase();
  if (type.startsWith("multipart/signed")) {
    const whole = Buffer.concat([Buffer.from(`Content-Type: ${i.headers["content-type"]}${CRLF}MIME-Version: 1.0${CRLF}${CRLF}`), i.body]);
    try { entityBytes = await openssl(["smime", "-verify", "-binary", "-noverify", "-nointern", "-certfile", "@partner.pem", "-inform", "SMIME"], whole, { "partner.pem": i.partnerCert }); }
    catch (e) { throw new As2Error("bad_mdn_signature", `The receipt's signature is not the partner's. ${(e as Error).message}`); }
  } else entityBytes = Buffer.concat([Buffer.from(`Content-Type: ${i.headers["content-type"] ?? ""}${CRLF}${CRLF}`), i.body]);
  const text = entityBytes.toString("latin1");
  const disp = /^Disposition:\s*(.+)$/im.exec(text)?.[1]?.trim() ?? "";
  if (!disp) throw new As2Error("no_mdn", "The partner's answer is not a receipt (no Disposition).");
  const ok = /;\s*processed\s*$/i.test(disp) && !/error|failed/i.test(disp);
  const mic = /^Received-Content-MIC:\s*([^,\s]+)/im.exec(text)?.[1] ?? null;
  return { ok, micMatches: mic ? mic === i.expectedMic : null, text: disp };
}

/** A self-signed certificate and key for our side of an AS2 relationship, valid three years. The partner is given the certificate. */
export async function generateIdentity(commonName: string): Promise<{ cert: string; key: string }> {
  const dir = await mkdtemp(join(tmpdir(), "as2gen-"));
  try {
    const c = join(dir, "cert.pem"), k = join(dir, "key.pem");
    await openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1095", "-subj", `/CN=${commonName.replace(/[^A-Za-z0-9._ -]/g, "")}`, "-keyout", k, "-out", c], "");
    const { readFile } = await import("node:fs/promises");
    return { cert: (await readFile(c)).toString(), key: (await readFile(k)).toString() };
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
}

/** Expiry and fingerprint of a PEM certificate, and whether a private key belongs to it. */
export async function inspectIdentity(certPem: string, keyPem?: string): Promise<{ subject: string; notAfter: string; fingerprint: string; keyMatches: boolean | null }> {
  const out = (await openssl(["x509", "-noout", "-subject", "-enddate", "-fingerprint", "-sha256"], certPem)).toString();
  const get = (re: RegExp) => re.exec(out)?.[1]?.trim() ?? "";
  let keyMatches: boolean | null = null;
  if (keyPem) {
    const a = (await openssl(["x509", "-noout", "-pubkey"], certPem)).toString().trim();
    const b = (await openssl(["pkey", "-pubout"], keyPem)).toString().trim();
    keyMatches = a === b;
  }
  return { subject: get(/subject=\s*(.+)/), notAfter: get(/notAfter=(.+)/), fingerprint: get(/Fingerprint=(.+)/i), keyMatches };
}
