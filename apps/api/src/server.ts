import { buildAppWithRealtime } from "./app";
import { loadConfig } from "./config";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { attachSocketIo } from "./realtime";
import { startSweeper } from "./services/sweeper";

const config = loadConfig();
if (!config.allowDemoPayments) {
  // The only provider in this build books seats without charging anyone.
  throw new Error(
    "Refusing to start: the demo payment provider is the only one available, and it takes no money. Set ALLOW_DEMO_PAYMENTS=true to run it knowingly, or implement a real PaymentProvider (see src/services/payments.ts) and pass it to buildAppWithRealtime.",
  );
}
const handle = createDb(config.databaseUrl);
await runMigrations(handle.db);

const { app, realtime } = await buildAppWithRealtime({
  db: handle.db,
  config,
  logger: { level: config.logLevel },
  realtime: (instance) => attachSocketIo(instance, config.corsOrigins, instance.metrics),
});
const stopSweeper = startSweeper(handle.db, realtime, config.sweepIntervalMs, (error) => app.log.error(error, "hold sweep failed"), app.metrics);
await app.listen({ port: config.port, host: config.host });

const shutdown = async (): Promise<void> => {
  stopSweeper();
  await app.close();
  await handle.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
