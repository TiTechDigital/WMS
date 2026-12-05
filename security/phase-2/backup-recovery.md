# Backups and disaster recovery (M8): NOT STARTED

**Status:** NOT STARTED. High-risk: stopped for approval; storage provider must not be chosen or activated without approval.

**Current state.** No application-controlled backup exists; the database host's own point-in-time recovery (if the plan has it) is the only protection and has not been verified.

**Planned (provider-neutral).** A scheduled job (GitHub Actions or a worker) running `pg_dump` with a separate read-only backup role, encrypting with `age` before upload (public key in configuration, private key held offline by two people, recovery procedure documented), uploading to any S3-compatible bucket with object lock/retention configured later through `BACKUP_*` variables (no provider chosen). A monthly job restores the latest backup into a scratch database and checks row counts on all business tables, the ledger sum against stock, and the audit log; failures raise an alert (a failing workflow plus an email through the existing mail service). RPO and RTO targets to be proposed from the chosen schedule (for example daily dump = RPO 24 h; RTO to be measured in the first restore test).

**Tests performed:** none yet.
