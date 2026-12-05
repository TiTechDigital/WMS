#!/usr/bin/env node
/**
 * Stokka print agent. Runs on any computer inside the warehouse network (Windows, Mac, Linux, a Raspberry Pi), needs Node 18+ and no packages.
 * It asks the Stokka server for labels waiting for its printers and sends them to the printers over the local network (raw port 9100).
 * It only ever makes outgoing connections, so no firewall or router change is needed.
 *
 *   node agent.mjs enroll <CODE> --url https://your-stokka-address/api    (once, with the code an Admin gave you)
 *   node agent.mjs                                                         (keep running; start it with the computer)
 */
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FILE = process.env.STOKKA_AGENT_FILE ?? path.join(os.homedir(), ".stokka-print-agent.json");
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const log = (m) => console.log(`${new Date().toISOString()} ${m}`);

/** Same rule as the server: only printers on a private network (RFC 1918), written as a plain dotted IPv4 address. No names, no octal forms. */
export function isPrivateHost(host) {
  if (!net.isIPv4(host) || !/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(host)) return false;
  const [a, b, c, d] = host.split(".").map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Printers listen on 9100 (or 6101). The server cannot point this agent at other services on the warehouse network, even if it is compromised. */
const PORTS = (process.env.PRINT_AGENT_PORTS ?? "9100,6101").split(",").map(Number);
export const isPrinterPort = (port) => PORTS.includes(Number(port));

export function sendToPrinter(host, port, data, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const done = (err) => { sock.destroy(); err ? reject(err) : resolve(); };
    sock.setTimeout(timeoutMs, () => done(new Error("The printer did not answer.")));
    sock.once("error", done);
    sock.once("connect", () => sock.end(Buffer.from(data, "utf8"), () => done()));
  });
}

async function api(base, key, method, url, body) {
  const res = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? `${res.status} ${res.statusText}`);
  return data;
}

async function enroll() {
  const code = args[1]; const url = (flag("url") ?? process.env.STOKKA_URL ?? "").replace(/\/+$/, "");
  if (!code || !url) { console.error("Usage: node agent.mjs enroll <CODE> --url https://your-stokka-address/api"); process.exit(2); }
  const r = await api(url, null, "POST", "/agent/enroll", { code });
  fs.writeFileSync(FILE, JSON.stringify({ url, key: r.key }), { mode: 0o600 });
  log(`Enrolled as "${r.name}". Saved to ${FILE}. Now run: node agent.mjs`);
}

async function run() {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { console.error(`Not enrolled yet. Run: node agent.mjs enroll <CODE> --url <address>`); process.exit(2); }
  log("Print agent running. Waiting for labels.");
  let wait = 2000;
  for (;;) {
    try {
      const { jobs } = await api(cfg.url, cfg.key, "GET", "/agent/jobs");
      for (const j of jobs) {
        try {
          if (!isPrivateHost(j.host)) throw new Error("Refused: not a local network address.");
          if (!isPrinterPort(j.port ?? 9100)) throw new Error("Refused: not a printer port.");
          await sendToPrinter(j.host, j.port ?? 9100, j.zpl);
          await api(cfg.url, cfg.key, "POST", `/agent/jobs/${j.id}/result`, { ok: true });
          log(`Printed ${j.id} on ${j.host}`);
        } catch (e) {
          log(`Failed ${j.id}: ${e.message}`);
          await api(cfg.url, cfg.key, "POST", `/agent/jobs/${j.id}/result`, { ok: false, error: String(e.message).slice(0, 250) }).catch(() => undefined);
        }
      }
      wait = jobs.length ? 500 : 2000;
    } catch (e) {
      log(`Server not reachable (${e.message}). Retrying.`);
      wait = Math.min(30000, wait * 2);
      if (/key is not valid|switched off/i.test(e.message)) { console.error("This agent was switched off or re-issued. Ask an Admin for a new code."); process.exit(1); }
    }
    await new Promise((r) => setTimeout(r, wait));
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("agent.mjs")) {
  (args[0] === "enroll" ? enroll() : run()).catch((e) => { console.error(e.message); process.exit(1); });
}
