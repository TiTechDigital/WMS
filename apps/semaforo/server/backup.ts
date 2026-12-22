/** A complete copy of the data while the service keeps running: node server/backup.ts <data file> <folder> [copies to keep] */
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function backup(from: string, folder: string, keep = 14, now = new Date()): string {
  mkdirSync(folder, { recursive: true });
  const name = `semaforo-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.db`, half = join(folder, `.${name}.part`), done = join(folder, name);
  rmSync(half, { force: true });
  const live = new DatabaseSync(from, { readOnly: true });
  try { live.prepare("VACUUM INTO ?").run(half); } finally { live.close(); }
  // Only a copy that opens and is whole gets its real name, and only then are the old ones removed.
  const copy = new DatabaseSync(half, { readOnly: true });
  try {
    const answer = (copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (answer !== "ok") throw new Error(`The copy is damaged: ${answer}`);
    copy.prepare("SELECT count(*) FROM orders").get();
  } finally { copy.close(); }
  renameSync(half, done);
  for (const old of readdirSync(folder).filter((f) => /^semaforo-[\d-]+\.db$/.test(f)).sort().slice(0, -Math.max(1, keep))) rmSync(join(folder, old));
  return done;
}

if (import.meta.main) {
  const [from, folder, keep] = process.argv.slice(2);
  if (!from || !folder) { console.error("Usage: node server/backup.ts <data file> <folder> [copies to keep]"); process.exit(1); }
  const file = backup(from, folder, Number(keep ?? 14) || 14);
  console.log(`${file} ${statSync(file).size} bytes`);
}
