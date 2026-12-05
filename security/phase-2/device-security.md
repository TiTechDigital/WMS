# Handheld device security (N1)

**Status:** TESTED (unit/integration and local browser e2e; not verified in staging or production).

## Finding and original risk
A handheld's revoked or re-issued device key only stopped requests that *sent* the device headers. The person's cookie session stayed valid on its own, so after an Admin revoked, deleted or re-enrolled a lost handheld, anyone holding the cookie kept working, simply by not sending the device headers. The "enrolled handhelds only" policy keyed off a client-sent `x-client: handheld` header, which a caller controls.

Reproduced before the fix: enrol a handheld, sign in on it, revoke it, then call `/sync` and other endpoints with the old cookie and no device headers. All were accepted.

## Solution
* **Migration `032_device_sessions.sql`:** `sessions.device_id` (FK to `devices`, `ON DELETE CASCADE`, partial index) and `tenants.operators_need_device` (default `false`, so no existing company changes behaviour).
* **Binding is decided by the server.** A session is bound to a handheld (a) when the person enrols the handheld (`POST /devices/enroll`) or (b) when they sign in with valid device credentials (`POST /auth/login` with `x-device-id` + `x-device-token`; invalid credentials are refused with `device_locked`, not ignored).
* **Checked on every request** (`plugins/auth.ts`): a bound session needs valid device credentials *and* the id must equal the session's own `device_id` read from the database. `x-client` is never a credential. Exempt only: `/auth/*`, `/agent/*` (own bearer key), `/devices/enroll`, `/devices/heartbeat`, `/health`, and in-process `/sync` sub-requests (identified by the per-process secret; the outer request was already checked).
* **Revocation ends sessions:** `PATCH /devices/:id {active:false}` and `POST /devices/:id/enrollment` (re-enrol) delete the sessions bound to the device; `DELETE /devices/:id` cascades. A disabled device is also refused on its key.
* **Opt-in tenant policy** `operatorsNeedDevice` (`PUT /device-policy`): an Operator whose session is not bound can call only `/auth/*`, `/devices/enroll` and `/device-policy` until they enrol a handheld. Admins and other roles are unaffected. Default off.
* Print agents: a disabled agent is refused (`agent_disabled`) and receives no jobs; regression test added.

## Files changed
`apps/api/migrations/032_device_sessions.sql`, `src/auth/sessions.ts`, `src/plugins/auth.ts`, `src/routes/auth.ts`, `src/routes/devices.ts`, `src/app.ts` (`req.internal`), `src/ai/actions.ts` (type), `src/lib/api-client.ts`, tests `test/device-sessions.test.ts`, `test/devices.test.ts` (updated for the new, stricter behaviour).

## Tests performed
`test/device-sessions.test.ts` (8 cases): bound session rejected with no headers / wrong key / `x-client` only / a different enrolled device, accepted with its own device; login from the handheld binds, bad credentials refused; revoke, re-enrol and delete each end the sessions and the old key is refused; Admin browser session unaffected; policy on blocks an unbound Operator except enrolment; policy off by default; disabled agent gets no jobs. Existing `devices.test.ts` assertions were updated where behaviour intentionally changed (a revoked device's old cookie now returns 401).
Results: API vitest 39 files / 339 tests passed (one earlier full run showed 1 failure that did not reproduce on two re-runs; cause not identified). Browser e2e results are recorded in `test-evidence.md`.

## Limitations
* Enrolment binds the *enrolling* session. An Admin who enrols a handheld from their own browser binds that session to it; the web client then sends the device headers it stored.
* A stolen device key plus cookie still works from another machine; the binding ties the session to a device credential, not to hardware.
* `/devices/enroll` accepts a bound session without device headers (the client never sends them there); it is limited by the one-time code.
* Verified only on a local database; not on Render/Vercel.

## Deployment
Apply migration 032 (additive, no downtime). Existing sessions stay unbound and keep working. Re-sign-in on handhelds binds them. Turn on `operatorsNeedDevice` only after handhelds are enrolled.

## Rollback
Redeploy the previous API (the new columns are ignored by it). Optional cleanup: `ALTER TABLE sessions DROP COLUMN device_id; ALTER TABLE tenants DROP COLUMN operators_need_device;`.
