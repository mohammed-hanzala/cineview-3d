import { eq } from "drizzle-orm";
import { loadConfig } from "../src/config";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import { users } from "../src/db/schema";
import { hashPassword } from "../src/lib/password";

/**
 * Creates an administrator, or promotes and re-passwords an existing account.
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a long passphrase' pnpm --filter @cineview/api admin:create
 * The password is read from the environment so it never lands in shell history as an argument.
 */
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME?.trim() || "Administrator";
if (!email || !email.includes("@")) throw new Error("Set ADMIN_EMAIL to the administrator's email address.");
if (!password || password.length < 12) throw new Error("Set ADMIN_PASSWORD to a passphrase of at least 12 characters.");

const handle = createDb(loadConfig().databaseUrl);
await runMigrations(handle.db);
const passwordHash = await hashPassword(password);
const [existing] = await handle.db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
if (existing) {
  await handle.db.update(users).set({ role: "admin", passwordHash }).where(eq(users.id, existing.id));
  console.log(`Promoted ${email} to administrator and set a new password.`);
} else {
  await handle.db.insert(users).values({ email, name, passwordHash, role: "admin" });
  console.log(`Created administrator ${email}.`);
}
await handle.close();
