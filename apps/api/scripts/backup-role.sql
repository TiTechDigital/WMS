-- A read-only role for the backup job. Run once, as the database owner/admin, after choosing a strong password (store it in the secret manager).
-- It can read every table (pg_read_all_data) and must bypass row-level security to do so (pg_dump sees no rows otherwise); it can change nothing.
-- It is deliberately a different credential from the application's runtime role (wms_app) and from the owner role.
--   CREATE ROLE wms_backup LOGIN PASSWORD '<generated>' NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT pg_read_all_data TO wms_backup;
-- Not granted on purpose: INSERT/UPDATE/DELETE/TRUNCATE, ownership, CREATE, membership of any application role.
