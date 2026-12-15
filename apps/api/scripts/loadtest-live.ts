/**
 * LIVE load test (3000 virtual workers, ramp + hold, think time) writing one JSON line per second to FRAMES_FILE.
 * Load test: builds a big company in a scratch database, starts the real API on a local port, and hammers it over HTTP.
 *
 *   npx tsx scripts/loadtest.ts [--stock 100000] [--orders 50000] [--ledger 500000] [--clients 20] [--seconds 8]
 *
 * It uses LOAD_DATABASE_URL (default postgres://wms:wms@localhost:5432/wms_load, created if missing) and wipes it.
 * Numbers describe THIS machine with the database on the same host: no network latency, a single API process, no
 * replicas. Use them to compare changes and to spot slow queries, not as a promise for production hardware.
 */
import pg from "pg";
import fs from "node:fs";

const arg = (name: string, d: number) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const STOCK = arg("stock", 500_000), ORDERS = arg("orders", 200_000), LEDGER = arg("ledger", 2_000_000), CLIENTS = arg("clients", 3000), SECONDS = arg("seconds", 150);
const URL_ = process.env.LOAD_DATABASE_URL ?? "postgres://wms:wms@localhost:5432/wms_load";

process.env.RATE_LIMIT_MAX = "100000000";
process.env.RATE_LIMIT_LOGIN_MAX = "100000";
process.env.DATABASE_URL = URL_;

async function ensureDb() {
  const admin = new pg.Pool({ connectionString: URL_.replace(/\/[^/]+$/, "/postgres"), max: 1 });
  const name = URL_.split("/").pop()!;
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rowCount) await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
}

const pct = (xs: number[], p: number) => xs.sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;

async function main() {
  await ensureDb();
  const { createPool } = await import("../src/db.js");
  const { migrate } = await import("../src/migrate.js");
  const { buildApp } = await import("../src/app.js");
  const { hashPassword } = await import("../src/auth/password.js");
  const db = createPool(URL_);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);

  console.log(`Building: ${STOCK} stock rows, ${ORDERS} orders, ${LEDGER} ledger entries …`);
  const t0 = Date.now();
  const t = (await db.query("INSERT INTO tenants(slug, name) VALUES ('load','Load Ltd') RETURNING id")).rows[0].id as string;
  const s = (await db.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,'BIG','Big') RETURNING id", [t])).rows[0].id as string;
  const hash = await hashPassword("load test password 1");
  const uid = (await db.query("INSERT INTO users(tenant_id, email, name, role, password_hash) VALUES ($1,'m@load.test','Manager','Manager',$2) RETURNING id", [t, hash])).rows[0].id as string;
  await db.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [uid, s]);
  const nLoc = Math.max(10, Math.ceil(STOCK / 4));
  await db.query(`INSERT INTO locations(tenant_id, site_id, code, type) SELECT $1, $2, 'A-' || lpad((g / 100)::text, 4, '0') || '-' || lpad((g % 100)::text, 3, '0'), 'pick-bin' FROM generate_series(1, $3) g`, [t, s, nLoc]);
  const nProd = Math.max(10, Math.ceil(STOCK / 3));
  await db.query(`INSERT INTO products(tenant_id, sku, name, unit_cost, unit_price) SELECT $1, 'P' || lpad(g::text, 7, '0'), 'Product ' || g, 4, 9 FROM generate_series(1, $2) g`, [t, nProd]);
  await db.query(`CREATE TEMP TABLE np AS SELECT id, row_number() OVER (ORDER BY sku) AS rn FROM products WHERE tenant_id = $1`, [t]);
  await db.query(`CREATE TEMP TABLE nl AS SELECT id, row_number() OVER (ORDER BY code) AS rn FROM locations WHERE tenant_id = $1`, [t]);
  await db.query(`INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total)
                  SELECT $1, $2, p.id, l.id, 'L' || (n % 3), 20
                    FROM generate_series(1, $3) n JOIN np p ON p.rn = ((n - 1) % $4) + 1 JOIN nl l ON l.rn = ((n - 1) % $5) + 1`, [t, s, STOCK, nProd, nLoc]);
  await db.query(`CREATE TEMP TABLE ni AS SELECT id, product_id, location_id, lot, row_number() OVER (ORDER BY id) - 1 AS rn FROM inventory WHERE tenant_id = $1 LIMIT 1000`, [t]);
  await db.query("ALTER TABLE ledger DISABLE TRIGGER ledger_append_only");
  await db.query(`INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason, created_at)
                  SELECT $1, $2, i.id, i.product_id, i.location_id, i.lot, 1, 1, CASE WHEN g % 5 = 0 THEN 'Shipment' ELSE 'Receipt' END, now() - (g || ' seconds')::interval
                    FROM generate_series(1, $3) g JOIN ni i ON i.rn = g % 1000`, [t, s, LEDGER]);
  await db.query("ALTER TABLE ledger ENABLE TRIGGER ledger_append_only");
  await db.query(`INSERT INTO orders(tenant_id, site_id, number, customer, status, created_at) SELECT $1, $2, 'SO-' || lpad(g::text, 7, '0'), 'Customer ' || (g % 500), (ARRAY['new','allocated','picked','shipped'])[1 + g % 4], now() - (g || ' minutes')::interval FROM generate_series(1, $3) g`, [t, s, ORDERS]);
  await db.query(`INSERT INTO order_lines(tenant_id, order_id, product_id, quantity)
                  SELECT $1, o.id, p.id, 1 + (abs(hashtext(o.number || k::text)) % 5)
                    FROM orders o CROSS JOIN generate_series(1, 3) k JOIN np p ON p.rn = 1 + (abs(hashtext(o.number)) + k) % $2 WHERE o.tenant_id = $1`, [t, nProd]);
  await db.query("ANALYZE");
  console.log(`Built in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (process.argv.includes("--build-only")) { await db.end(); return; }

  const app = buildApp(db);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant: "load", email: "m@load.test", password: "load test password 1" }) });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const hdr = { cookie, "content-type": "application/json" };
  const prod = (await db.query("SELECT id FROM products WHERE tenant_id = $1 LIMIT 1", [t])).rows[0].id as string;
  const loc = (await db.query("SELECT id FROM locations WHERE tenant_id = $1 LIMIT 1", [t])).rows[0].id as string;
  const spread = (await db.query("SELECT product_id, location_id, lot FROM inventory WHERE tenant_id = $1 ORDER BY id LIMIT 500", [t])).rows as { product_id: string; location_id: string; lot: string }[];
  let seq = 0;

  type Case = { name: string; run: () => Promise<Response> };
  const cases: Case[] = [
    { name: "stock page (500 rows)", run: () => fetch(`${base}/sites/${s}/inventory?limit=500`, { headers: hdr }) },
    { name: "stock search by SKU prefix", run: () => fetch(`${base}/sites/${s}/inventory?limit=50&q=P00012`, { headers: hdr }) },
    { name: "orders page (200)", run: () => fetch(`${base}/sites/${s}/orders?limit=200`, { headers: hdr }) },
    { name: "orders by status + text", run: () => fetch(`${base}/sites/${s}/orders?limit=50&status=shipped&q=so-00001`, { headers: hdr }) },
    { name: "ledger page (100)", run: () => fetch(`${base}/sites/${s}/ledger?limit=100`, { headers: hdr }) },
    { name: "stock movement (write, spread over 500 rows)", run: () => { const r = spread[(++seq) % spread.length]; return fetch(`${base}/sites/${s}/stock/movements`, { method: "POST", headers: hdr, body: JSON.stringify({ productId: r.product_id, locationId: r.location_id, lot: r.lot, delta: 1, reason: "Receipt", idempotencyKey: `load-s-${Date.now()}-${seq}` }) }); } },
    { name: "stock movement (write, one hot row)", run: () => fetch(`${base}/sites/${s}/stock/movements`, { method: "POST", headers: hdr, body: JSON.stringify({ productId: prod, locationId: loc, lot: "LOAD", delta: 1, reason: "Receipt", idempotencyKey: `load-${Date.now()}-${++seq}` }) }) },
  ];

  // Mixed warehouse workload: every virtual worker does one action, waits ~THINK ms, repeats. Workers join gradually (ramp).
  const THINK = arg("think", 1000), RAMP = arg("ramp", 90);
  const OUT = process.env.FRAMES_FILE ?? "frames.jsonl";
  fs.writeFileSync(OUT, "");
  const mix: { w: number; c: Case }[] = [
    { w: 40, c: cases[1] }, { w: 15, c: cases[2] }, { w: 10, c: cases[3] }, { w: 15, c: cases[4] }, { w: 20, c: cases[5] },
  ];
  const total = mix.reduce((a, m) => a + m.w, 0);
  const pick = () => { let r = Math.random() * total; for (const m of mix) { if ((r -= m.w) < 0) return m.c; } return mix[0].c; };

  let lat: number[] = [], errs = 0, active = 0, stop = false;
  const startAt = Date.now(), end = startAt + SECONDS * 1000;
  const worker = async (delay: number) => {
    await new Promise((r) => setTimeout(r, delay));
    active++;
    while (!stop) {
      const a = performance.now();
      try { const r = await pick().run(); await r.arrayBuffer(); if (!r.ok) errs++; } catch { errs++; }
      lat.push(performance.now() - a);
      await new Promise((r) => setTimeout(r, THINK * (0.5 + Math.random())));
    }
    active--;
  };
  const workers = Array.from({ length: CLIENTS }, (_, i) => worker((i / CLIENTS) * RAMP * 1000));

  let tick = 0, sumReq = 0, sumErr = 0, worstP99 = 0, peakRps = 0, lastActive = 0;
  await new Promise<void>((resolve) => {
    const iv = setInterval(() => {
      tick++;
      const l = lat, e = errs; lat = []; errs = 0;
      const frame = { t: tick, workers: active, rps: l.length, errors: e, p50: Math.round(pct(l, 50)), p95: Math.round(pct(l, 95)), p99: Math.round(pct(l, 99)), memMB: Math.round(process.memoryUsage().rss / 1e6) };
      fs.appendFileSync(OUT, JSON.stringify(frame) + "\n");
      sumReq += l.length; sumErr += e; worstP99 = Math.max(worstP99, frame.p99); peakRps = Math.max(peakRps, l.length); lastActive = active;
      if (Date.now() >= end) { clearInterval(iv); stop = true; resolve(); }
    }, 1000);
  });
  await Promise.all(workers);
  const summary = { clients: CLIENTS, seconds: SECONDS, ramp: RAMP, thinkMs: THINK, stock: STOCK, orders: ORDERS, ledger: LEDGER, requests: sumReq, errors: sumErr, peakRps, worstP99, peakWorkers: lastActive };
  fs.writeFileSync(OUT.replace(/\.jsonl$/, ".summary.json"), JSON.stringify(summary, null, 1));
  console.log("DONE", JSON.stringify(summary));
  await app.close();
  await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
