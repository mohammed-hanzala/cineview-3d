import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { startDevPostgres, type DevPostgres } from "../src/db/devPostgres";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

let server: DevPostgres | undefined;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const dataDir = mkdtempSync(join(tmpdir(), "cineview-pg-"));
  server = await startDevPostgres({
    dataDir,
    port: await freePort(),
    database: "cineview_test",
    persistent: true,
  });
  project.provide("databaseUrl", server.url);
  return async () => {
    await server?.stop();
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch {
      /* Windows can keep the folder locked for a moment after shutdown; it is a temp directory, so leaving it is harmless. */
    }
  };
}
