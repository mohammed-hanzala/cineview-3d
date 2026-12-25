import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface DevPostgresOptions {
  dataDir: string;
  port: number;
  database: string;
  user?: string;
  password?: string;
  persistent?: boolean;
}

export interface DevPostgres {
  url: string;
  stop: () => Promise<void>;
}

/**
 * Starts a real PostgreSQL server from the npm-distributed binaries, so local development and tests
 * need neither Docker nor a system install. Production points DATABASE_URL at a managed Postgres instead.
 */
export async function startDevPostgres(options: DevPostgresOptions): Promise<DevPostgres> {
  const user = options.user ?? "cineview";
  const password = options.password ?? "cineview";
  const server = new EmbeddedPostgres({
    databaseDir: options.dataDir,
    user,
    password,
    port: options.port,
    persistent: options.persistent ?? true,
    onLog: () => undefined,
    onError: (message: unknown) => {
      const text = String(message);
      if (/ERROR|FATAL|PANIC/.test(text)) console.error(`[postgres] ${text.trim()}`);
    },
  });

  if (!existsSync(join(options.dataDir, "PG_VERSION"))) {
    await server.initialise();
  }
  await server.start();
  try {
    await server.createDatabase(options.database);
  } catch (error) {
    if (!/already exists/i.test(String(error))) throw error;
  }
  return {
    url: `postgres://${user}:${password}@127.0.0.1:${options.port}/${options.database}`,
    stop: () => server.stop(),
  };
}
