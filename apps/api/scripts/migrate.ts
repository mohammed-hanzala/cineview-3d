import { loadConfig } from "../src/config";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";

const handle = createDb(loadConfig().databaseUrl);
await runMigrations(handle.db);
console.log("Migrations applied.");
await handle.close();
