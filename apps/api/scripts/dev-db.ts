import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDevPostgres } from "../src/db/devPostgres";

const dataDir = join(fileURLToPath(new URL("..", import.meta.url)), ".pgdata");
const port = Number(process.env.PGPORT ?? 54329);

const server = await startDevPostgres({ dataDir, port, database: "cineview" });
console.log(`Postgres ready: ${server.url}`);
console.log("Press Ctrl+C to stop.");

let stopping = false;
const shutdown = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
setInterval(() => undefined, 1 << 30);
