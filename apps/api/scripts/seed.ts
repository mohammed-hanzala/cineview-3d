import { loadConfig } from "../src/config";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { seedDatabase } from "../src/db/seed";

if (process.env.NODE_ENV === "production") {
  // The seed empties every table first. It exists for development and tests only.
  throw new Error("Refusing to run the seed with NODE_ENV=production: it wipes all data.");
}
const handle = createDb(loadConfig().databaseUrl);
await runMigrations(handle.db);
const summary = await seedDatabase(handle.db);
console.log(
  `Seeded ${summary.movies} movies, ${summary.showtimes} showtimes, ${summary.seats} seats per hall, ` +
    `${summary.bookedSeats} demo bookings and ${summary.heldSeats} demo holds.`,
);
console.log(`Demo login: ${summary.demoEmail} / ${summary.demoPassword}`);
console.log("Demo admin: admin@cineview.test / admin-password-123");
await handle.close();
