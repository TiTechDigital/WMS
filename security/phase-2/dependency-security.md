# Dependency and CI security (H5)

**Status:** dependency patch TESTED; CI scanning IMPLEMENTED (not yet run on GitHub).

**Original risk.** `npm audit` reported next <=15.5.28 (GHSA-7qx7-33qx-rqx2, GHSA-f3mh-rxg3-f5g2, GHSA-pc58-hwjq-p385) and postcss <=8.5.22 inside Next (GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-fxqj-rqcc-2cmp, GHSA-r28c-9q8g-f849).

**Solution.** `next` ^15.5.29; npm `overrides` makes Next use postcss ^8.5.34; no `--force`, no major upgrade (React 19.1 unchanged). The API lockfile had no findings. Advisory titles and ranges were read from `npm audit` output, not independently from the advisory pages; re-check before relying on this.

**CI.** `.github/workflows/security.yml`: npm audit (both lockfiles, high+ enforced), CycloneDX SBOM, Gitleaks over full history (redacted), Semgrep (metrics off), Trivy; actions pinned to commit SHAs; reports are private artifacts; only `npm audit` fails builds until `SECURITY_ENFORCE=true`. `.github/dependabot.yml`: weekly npm PRs for both lockfiles (majors of next/react excluded), monthly for actions. Details: `security/scans/README.md`.

**Tests (actual).** `npm audit`: 0 vulnerabilities at the root and in `apps/api`; production build and all suites pass on the new versions.

**Limits.** The workflow and Dependabot config have not run on GitHub; Semgrep rule download was blocked in the sandbox so there is no Semgrep result; Gitleaks and Trivy were not executed. The postcss override can be dropped when Next ships a patched copy.

**Rollback.** Revert `package.json`/lockfile; delete the workflow or `dependabot.yml`.
