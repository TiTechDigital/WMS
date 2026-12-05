# Handheld device security (N1): NOT STARTED

**Status:** NOT STARTED.

**Finding (to be reproduced first, with a failing test):** a handheld whose device record is revoked can keep using the person's existing session, because the device check currently depends on a client-sent device header and only on the handheld screens.

**Planned:** bind the session to the enrolled device at sign-in from a handheld; check the bound device on every protected request (not a client header); revoke/delete/re-enrol invalidates the sessions bound to it; disabled print agents get no jobs (the agent key check already refuses disabled agents; a regression test will be added); tenant policy requiring enrolled handhelds for Operators with a compatibility switch for existing companies. Test sequence as in the brief (enrol, authenticate, revoke, `/sync`, other endpoints, without headers, sessions gone).

**Tests performed:** none yet. Existing tests cover enrolment, `device_locked` on switched-off devices and the policy switch (`devices.test.ts`, `e2e-api/handheld.spec.ts`), not the finding itself.
