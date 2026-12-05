# Backups and disaster recovery (M8)

**Status:** TESTED locally (scripts run end to end against local PostgreSQL 16). **No storage provider has been chosen or activated, no paid service used, and nothing runs in CI or production until an operator sets `BACKUPS_ENABLED=true` and the secrets.** Not verified in staging or production.

## Finding and original risk
Backups were a manual script writing a plaintext dump; nothing was scheduled, encrypted, kept off the host, or restore-tested. A lost database host, a ransomware-style deletion or a bad migration would have meant unbounded data loss, and a stolen dump would have exposed every company's data.

## What was built
* `apps/api/scripts/backup-encrypted.sh`: `pg_dump` streamed straight into **age** (public-key encryption; the plaintext dump never touches disk); refuses to run without `BACKUP_AGE_RECIPIENTS`; staging directory mode 700; writes a manifest (ciphertext SHA-256, size, migration count, row counts of the append-only tables before and after the dump, audit-seal head hashes); optional `BACKUP_UPLOAD_CMD` runs any upload command (provider-neutral, unset by default); local staging retention `KEEP_DAYS`.
* `apps/api/scripts/backup-role.sql`: a **separate read-only backup role** (`pg_read_all_data` + `BYPASSRLS`, which pg_dump needs now that tenant isolation is on; no write, no ownership). Verified locally: dump works; DELETE, INSERT and TRUNCATE are refused.
* `apps/api/scripts/restore-verify.sh` + `verify-restore.ts`: checks the manifest hash, decrypts with the private key, restores into a scratch database, checks ledger and audit-log counts fall within the manifest's before/after range, then checks every table's count, that applied migrations ≤ known migrations, that **RLS is still on** everywhere, that **ledger equals stock for every company**, and that the **audit chain verifies**. Drops the scratch database on exit. Exit 1 on any failure.
* `apps/api/scripts/backup-selftest.sh`: 10 checks including the failure cases (see Tests).
* `.github/workflows/backup.yml` (daily) and `backup-verify.yml` (monthly restore proof). Both are gated by the repository variable `BACKUPS_ENABLED`, use pinned actions, and on failure raise an error annotation (GitHub emails the repository watchers) and post to an optional `BACKUP_ALERT_WEBHOOK`.

## Keys and recovery (read before enabling)
* Generate **at least two** age key pairs on separate offline machines (`age-keygen`). Put **all public keys** in `BACKUP_AGE_RECIPIENTS`. Keep each private key with a different named custodian, in a password manager vault or sealed paper copy, never in the repository, CI, or the host that runs backups. Any single recipient key can decrypt: losing one key is survivable, losing all of them makes every backup permanently unreadable. Record who holds which key (not the keys) in the runbook.
* The monthly verification job needs a private key in a CI secret. Use a **dedicated verification key** (also a recipient), so it can be revoked without touching the recovery keys. A CI compromise can then read backups: if that risk is unacceptable, run `restore-verify.sh` by hand on an offline machine instead and leave `backup-verify.yml` disabled.
* Restore drill, any machine with `age`, `pg_restore`: `age -d -i key.txt wms-….dump.age | pg_restore --no-owner -d <new database>`. Then reapply roles/grants (migrations do), create `wms_app`, point the app at it.
* Key rotation: add the new public key to `BACKUP_AGE_RECIPIENTS`; older backups remain readable only by the old keys, so keep them until those backups expire.

## Retention and immutability
Immutable, delete-protected storage is a **provider setting** (object lock / versioning with a retention period, a write-only upload credential that cannot delete). It is not configured because no provider is chosen. Requirements to apply when choosing: retention ≥ 35 days dailies plus monthlies for 12 months, versioning on, the upload credential without delete permission, a second region or provider copy for the monthlies. Until then the only copy is whatever `BACKUP_UPLOAD_CMD` writes.

## RPO and RTO (targets, not measurements)
* **RPO:** 24 hours with the daily logical dump. Lower needs the database provider's continuous archiving / point-in-time recovery, which this work does not configure (check the plan: Neon's history window).
* **RTO:** not yet measured against production-size data. Local restore of the e2e database (62 tables, a few hundred ledger rows) takes seconds; time a restore of a full-size dump in staging before quoting an RTO. A realistic first target is "hours", dominated by download and `pg_restore` of the largest tables.

## Tests performed (actual, local)
`backup-selftest.sh` against a seeded local database: **10 passed, 0 failed**: refuses without recipients; refuses a non-age recipient; creates backup + manifest; decrypts to a pg_dump archive only with the private key; stored file contains no plaintext archive header; directory mode 700; restore-verify passes on an untouched backup (including ledger-vs-stock, RLS and audit chain checks); **fails** with the wrong key, on a one-byte-damaged file, and without a manifest. Read-only role checked by hand (dump succeeds; DELETE/INSERT/TRUNCATE refused).
**Not executed:** the two GitHub workflows (they need an enabled repository and secrets), any upload, any real storage provider, Neon (pg_dump version must be ≥ the server's; use the direct, not pooled, connection string), restore of a production-size dump, alert delivery.

## Limitations
* Logical dump: RPO up to 24 h; restore time grows with data size.
* The manifest is not signed; an attacker who can replace both the file and the manifest defeats the hash. Detection of silent replacement relies on provider object lock and on the audit-seal head hashes recorded in the manifest.
* Counts-in-range checks are for the append-only tables only (other tables change during the dump).
* age keys protect confidentiality; availability depends on the key custody above.

## Deployment (needs approval; none done)
1. Create the backup role on the database (`backup-role.sql`), generate ≥ 2 age keys, choose and configure storage with retention/lock, set `BACKUP_UPLOAD_CMD` and `BACKUP_FETCH_CMD`.
2. Add secrets `BACKUP_DATABASE_URL`, `BACKUP_AGE_RECIPIENTS`, `BACKUP_UPLOAD_CMD`, `BACKUP_FETCH_CMD`, `BACKUP_AGE_IDENTITY`, optional `BACKUP_ALERT_WEBHOOK`; run `backup` and `backup-verify` once by hand (`workflow_dispatch`); then set variable `BACKUPS_ENABLED=true`.

## Rollback
Set `BACKUPS_ENABLED` to anything else; delete the workflows/scripts. Nothing in the application depends on them.
