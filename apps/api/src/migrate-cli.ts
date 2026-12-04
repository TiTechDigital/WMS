import { createPool } from "./db.js";
import { migrate } from "./migrate.js";

const db = createPool();
migrate(db)
  .then((a) => console.log(a.length ? `Applied: ${a.join(", ")}` : "Database is up to date."))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => db.end());
