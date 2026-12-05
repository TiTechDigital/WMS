# Audit log integrity (H3): NOT STARTED

**Status:** NOT STARTED. High-risk: stopped for approval; depends on stage 9 (separate database roles).

**Current state.** `audit_log`, `ledger` and `serial_events` reject UPDATE and DELETE through database triggers (earlier migrations). The application role owns the tables, so the application (or someone with its credentials) can drop or disable the triggers, or TRUNCATE. This is the open finding.

**Hash chain (evaluation, to be decided with you).**
- Benefit: tampering with any existing record is detectable even by a database owner who disabled the triggers, if the latest hash is kept outside the database (for example in the backups manifest).
- Cost: each insert must read the previous hash and be serialised per tenant (an advisory lock or a single `SELECT ... FOR UPDATE` row). Audit writes happen inside many request transactions, so a per-tenant lock adds contention between concurrent writes of the same company; with one chain per tenant the cost is small for normal warehouse volumes but it is a new place where a bug can block writes. A per-tenant chain and a verification script, with the lock held only for the insert, is the proposal; I will measure the effect with the existing load-test script before recommending it.
- Not implemented yet.

**Tests performed:** none yet.
