# CSV formula injection (M1)

**Status:** TESTED.

**Original risk.** Cells starting with `= + - @`, tab or CR could execute as spreadsheet formulas.

**Files changed.** `src/lib/csv-safe.ts` (the one shared function: `neutraliseFormula`, `csvCell`, `csvQuoted`), `src/lib/csv.ts`, `src/lib/domain/billing.ts`, `src/lib/domain/trace.ts`, `apps/api/src/routes/reports.ts` (server ledger export); tests `tests/unit/csv-safe.test.ts`.

**Solution.** Text whose first significant character (after whitespace, control and invisible characters, including NBSP, zero-width and BOM) is `= + - @`, a fullwidth form of those, or a leading tab/CR gets a leading apostrophe. Typed numbers and numeric text such as `-12.5` stay untouched. Headers go through the same function. Commas, quotes, CR and LF are quoted and escaped.

**Tests (actual).** 32 cases passing (16 malicious, 15 benign, numeric, quoting, table export parsed back with the app's own importer parser, invoice and recall exports) plus the existing billing CSV tests and browser CSV download tests.

**Limits.** An exported apostrophe stays if the file is re-imported (visible, not executable). Opening in real spreadsheet software was not done. Leading `|` (DDE-style) is not covered.

**Deployment.** None. **Rollback.** Revert the commit.
