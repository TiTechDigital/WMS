# Audit integrity (H3)

**Status:** TESTED locally (restricted role, owner-level tamper tests). Not verified in staging or production.

## Finding and original risk
The audit log, the stock ledger and serial events were protected only by row triggers. The application's database role owned the tables, so a compromised or buggy application could drop the triggers, `TRUNCATE` the tables (row triggers do not fire on TRUNCATE) or rewrite history, and nothing would show it.

## Solution
1. **Privileges (migration 034/035).** The runtime role `wms_app` has `SELECT, INSERT` only on `audit_log`, `ledger`, `serial_events`, `audit_seals`: no UPDATE, DELETE, TRUNCATE, TRIGGER, and it does not own the tables, so it cannot drop or disable the triggers (tested: `must be owner`).
2. **TRUNCATE protection.** `BEFORE TRUNCATE` statement triggers on the three tables and on the seals. They refuse unless a maintenance session says `SET LOCAL app.allow_truncate = 'on'` (the test reset does; nothing in the application does). This is a speed bump for the owner role, not a lock: the owner can drop the trigger.
3. **Tamper-evident sealing for `audit_log`** (`src/services/audit-seal.ts`, table `audit_seals`). Each seal covers a run of one company's audit rows and chains to the previous seal: `seal_hash = SHA-256(prev_hash | from | to | count | SHA-256 of every row's hash)`, with each row hashed over all its fields (id, company, user, action, entity, details JSON, timestamp to the microsecond). A worker seals rows older than 5 minutes every 10 minutes; `pg_try_advisory_xact_lock` per company lets several instances run safely. `verifyAudit` recomputes everything and reports changed/missing rows, rows slipped into a sealed range, edited seals and removed seals. `GET /diagnostics/audit-integrity` (Admin, own company) and `npx tsx scripts/verify-audit.ts [--seal]` (owner URL; exit code 1 on mismatch; prints the per-company head hash).

## Trade-off (why sealing is asynchronous)
A hash chain computed *at insert time* (each row hashing the previous row) forces every audit write of a company to wait for the previous one, because each must read the latest hash; audit rows are written inside business transactions (picks, receipts), so one company's long transaction would block its others and throughput would fall to one transaction at a time. Sealing in batches keeps the write path untouched (no extra locks, no extra round trips) and still makes any later change to a sealed row detectable. The price: rows are protected by the hash only after sealing (5–15 minutes), and a tamperer who can run as the owner and recompute the whole chain can rewrite history consistently.

## Limitations (honest)
* **Removal of the newest seals, or a full consistent rewrite of rows + seals by the owner, is not detectable from inside the database.** The defence is an external anchor: record the head hash printed by the verify script outside the database (the backup stage will include it in the backup manifest).
* The ledger and serial events are append-only by privilege and triggers but are **not hash-sealed** (volume; the ledger is also reconciled against stock by the existing integrity check).
* The 5-minute minimum age assumes no audit-writing transaction stays open longer; a row committed later with an id inside a sealed range would be reported as inserted. None of the application's transactions are that long.
* The owner role can disable the triggers; hence the sealing and the guidance to keep the owner URL out of the runtime environment.

## Files
`apps/api/migrations/035_audit_integrity.sql`, `src/services/audit-seal.ts`, `src/app.ts`, `src/server.ts`, `scripts/verify-audit.ts`, `test/audit-integrity.test.ts`, test resets updated to the explicit maintenance setting.

## Tests performed (actual)
`test/audit-integrity.test.ts` (13): runtime role refused UPDATE/DELETE/TRUNCATE on all four tables and refused DROP/DISABLE TRIGGER; owner stopped by row and TRUNCATE triggers; clean multi-seal verification for two companies; minimum age; sealing and verifying as the runtime role; **tamper tests** (changed action, changed JSON detail, deleted row, row forged into a sealed range, edited seal, removed middle seal); concurrent sealers; writes during sealing. Full API suite: 42 files / 386 tests passed. `verify-audit.ts` run against the test database: exit 0.
Not tested: a very large log (sealing is batched at 5,000 rows; not load-tested); behaviour on Neon.

## Deployment
Apply migration 035 (additive; creates `audit_seals`). Deploy the API; the seal worker starts automatically. After a day, run the verify script with the owner URL and store the head hashes outside the database. Alert if the script exits 1.

## Rollback
Redeploy the previous API (the worker stops). The triggers and table are harmless to leave; to remove: drop the three `*_no_truncate` triggers and `audit_seals`.
