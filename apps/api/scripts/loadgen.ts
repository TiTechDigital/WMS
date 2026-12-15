/**
 * Load generator in its own process: talks to an API that is already running (so the API does not share a CPU thread with the clients).
 *
 *   npx tsx scripts/loadgen.ts --url http://127.0.0.1:4100 [--clients 3000] [--seconds 150] [--ramp 90] [--think 1000]
 *
 * Needs the database built by `loadtest-live.ts --build-only` (tenant "load"). Writes one JSON line per second to FRAMES_FILE.
 */
import pg from "pg";
import fs from "node:fs";

const arg = (name: string, d: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const sarg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const CLIENTS = arg("clients", 3000), SECONDS = arg("seconds", 150), RAMP = arg("ramp", 90), THINK = arg("think", 1000);
const base = sarg("url", "http://127.0.0.1:4100");
const OUT = process.env.FRAMES_FILE ?? "frames.jsonl";
const URL_ = process.env.LOAD_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_load";
const pct = (xs: number[], p: number) => xs.sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;

async function main() {
  const db = new pg.Pool({ connectionString: URL_, max: 2 });
  const t = (await db.query("SELECT id FROM tenants WHERE slug='load'")).rows[0].id as string;
  const s = (await db.query("SELECT id FROM sites WHERE tenant_id=$1 LIMIT 1", [t])).rows[0].id as string;
  const prod = (await db.query("SELECT id FROM products WHERE tenant_id=$1 LIMIT 1", [t])).rows[0].id as string;
  const loc = (await db.query("SELECT id FROM locations WHERE tenant_id=$1 LIMIT 1", [t])).rows[0].id as string;
  const spread = (await db.query("SELECT product_id, location_id, lot FROM inventory WHERE tenant_id=$1 ORDER BY id LIMIT 500", [t])).rows as { product_id: string; location_id: string; lot: string }[];
  await db.end();
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant: "load", email: "m@load.test", password: "load test password 1" }) });
  if (!login.ok) throw new Error(`login failed: ${login.status}`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const hdr = { cookie, "content-type": "application/json" };
  let seq = 0;
  type Case = () => Promise<Response>;
  const cases: { w: number; run: Case }[] = [
    { w: 40, run: () => fetch(`${base}/sites/${s}/inventory?limit=50&q=P00012`, { headers: hdr }) },
    { w: 15, run: () => fetch(`${base}/sites/${s}/orders?limit=200`, { headers: hdr }) },
    { w: 10, run: () => fetch(`${base}/sites/${s}/orders?limit=50&status=shipped&q=so-00001`, { headers: hdr }) },
    { w: 15, run: () => fetch(`${base}/sites/${s}/ledger?limit=100`, { headers: hdr }) },
    { w: 20, run: () => { const r = spread[(++seq) % spread.length]; return fetch(`${base}/sites/${s}/stock/movements`, { method: "POST", headers: hdr, body: JSON.stringify({ productId: r.product_id, locationId: r.location_id, lot: r.lot, delta: 1, reason: "Receipt", idempotencyKey: `lg-${process.pid}-${Date.now()}-${seq}` }) }); } },
  ];
  const total = cases.reduce((a, c) => a + c.w, 0);
  const pick = () => { let r = Math.random() * total; for (const c of cases) { if ((r -= c.w) < 0) return c.run; } return cases[0].run; };

  fs.writeFileSync(OUT, "");
  let lat: number[] = [], errs = 0, active = 0, stop = false;
  const end = Date.now() + SECONDS * 1000;
  const worker = async (delay: number) => {
    await new Promise((r) => setTimeout(r, delay));
    active++;
    while (!stop) {
      const a = performance.now();
      try { const r = await pick()(); await r.arrayBuffer(); if (!r.ok) errs++; } catch { errs++; }
      lat.push(performance.now() - a);
      await new Promise((r) => setTimeout(r, THINK * (0.5 + Math.random())));
    }
    active--;
  };
  const workers = Array.from({ length: CLIENTS }, (_, i) => worker((i / CLIENTS) * RAMP * 1000));
  let tick = 0, sumReq = 0, sumErr = 0, worstP99 = 0, peakRps = 0, peakWorkers = 0;
  await new Promise<void>((resolve) => {
    const iv = setInterval(() => {
      tick++;
      const l = lat, e = errs; lat = []; errs = 0;
      const f = { t: tick, workers: active, rps: l.length, errors: e, p50: Math.round(pct(l, 50)), p95: Math.round(pct(l, 95)), p99: Math.round(pct(l, 99)), memMB: Math.round(process.memoryUsage().rss / 1e6) };
      fs.appendFileSync(OUT, JSON.stringify(f) + "\n");
      sumReq += l.length; sumErr += e; worstP99 = Math.max(worstP99, f.p99); peakRps = Math.max(peakRps, l.length); peakWorkers = Math.max(peakWorkers, active);
      if (Date.now() >= end) { clearInterval(iv); stop = true; resolve(); }
    }, 1000);
  });
  await Promise.all(workers);
  const summary = { url: base, clients: CLIENTS, seconds: SECONDS, ramp: RAMP, thinkMs: THINK, requests: sumReq, errors: sumErr, peakRps, worstP99, peakWorkers };
  fs.writeFileSync(OUT.replace(/\.jsonl$/, ".summary.json"), JSON.stringify(summary, null, 1));
  console.log("DONE", JSON.stringify(summary));
}
main().catch((e) => { console.error(e); process.exit(1); });
