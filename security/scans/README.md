# Automated security scanning

Workflow: `.github/workflows/security.yml`. It runs on pushes and pull requests to `main`, every Monday, and on demand.

| Check | Tool (pinned) | Scope | Fails the run? |
|---|---|---|---|
| Dependency advisories | `npm audit` | both lockfiles (`/`, `apps/api`), production dependencies | **Yes**, HIGH and above |
| Dependency advisories, all | `npm audit` | same, including dev dependencies | No (report in the log) |
| Secrets in the whole Git history | Gitleaks 8.30.1 (binary, SHA-256 checked) | all commits | Only when `SECURITY_ENFORCE=true` |
| Static analysis | Semgrep 1.188.0, rule packs `p/typescript`, `p/javascript`, `p/nodejs`, `p/owasp-top-ten`, `p/secrets` | `src`, `apps/api/src`, `tools` (tests excluded) | Only when `SECURITY_ENFORCE=true` |
| Vulnerabilities, secrets, misconfiguration | Trivy 0.77.0 (binary, SHA-256 checked), HIGH and CRITICAL with a fix available | the repository files | Only when `SECURITY_ENFORCE=true` |
| Software bill of materials | CycloneDX (`@cyclonedx/cyclonedx-npm` 7.0.1), CycloneDX 1.5 JSON | production dependencies of web app and API | No |

## How reporting works

- Reports are uploaded as **private workflow artifacts** (14 days; SBOM 30 days), visible only to people with access to the repository. Nothing is posted to pull requests, the Security tab, or any outside service. Gitleaks output is redacted.
- Source code never leaves the runner. Semgrep runs with `--metrics=off` and only downloads rule packs; Trivy only downloads its vulnerability database.
- Third-party actions are pinned to commit SHAs (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`). Gitleaks and Trivy are downloaded as release binaries and checked against a pinned SHA-256, instead of using their marketplace actions (Gitleaks' action needs a paid licence for organisations; this keeps the pipeline free and removes one moving part).
- When bumping a tool: update the version **and** its SHA-256 together (take the checksum from the project's release page), then run the workflow manually.

## Controlled failure thresholds

1. **Now:** `npm audit` (high+) is enforced. Everything else reports only, so the first run shows the real baseline without blocking work.
2. **After triage:** review the first reports, record each finding in `remediation-tracking.md` (fix, accept with a reason, or false positive), add suppressions where justified (`.gitleaksignore`, `# nosemgrep: rule-id` with a comment, `.trivyignore`).
3. **Then:** set the repository variable `SECURITY_ENFORCE` to `true` (Settings → Secrets and variables → Actions → Variables) so Gitleaks, Semgrep and Trivy fail the run on new findings.

## Run locally

```
npm audit --omit=dev --audit-level=high                 # at the root and in apps/api
npm exec --yes --package=@cyclonedx/cyclonedx-npm@7.0.1 -- cyclonedx-npm --omit dev --output-format JSON --output-file web.cdx.json
python3 -m pip install semgrep==1.188.0 && semgrep scan --metrics=off --config p/typescript --config p/owasp-top-ten src apps/api/src tools
```

Gitleaks and Trivy: download the pinned release from the project's page and run `gitleaks git --redact .` or `trivy fs --scanners vuln,secret,misconfig .`.

## Status of this pipeline

The workflow file was written and its YAML parsed, but it has **not yet run on GitHub**: the first run is the first real test of the Gitleaks, Semgrep and Trivy steps (the sandbox this was prepared in could not reach the Semgrep rule registry nor run downloaded binaries). The npm audit and CycloneDX commands were run locally with the results in `phase-2-immediate-fixes.md`.
