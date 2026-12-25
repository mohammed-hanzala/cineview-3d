import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AuthResponse, UserDto } from "@cineview/shared";
import type { Db } from "../db/client";
import { users, type User } from "../db/schema";
import { parseOrReply, sendError } from "../lib/http";
import { hashPassword, verifyPassword } from "../lib/password";
import { LIMITS, limited } from "../security";

const registerBody = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  name: z.string().trim().min(1).max(80),
  password: z.string().min(8).max(128),
});

const loginBody = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string().min(1).max(128),
});

function toDto(user: User): UserDto {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

/** Checked when the email is unknown, so a missing account takes as long to reject as a wrong password. */
let decoyHash: Promise<string> | null = null;
const decoy = (): Promise<string> => (decoyHash ??= hashPassword("decoy-password-for-timing"));

export function registerAuthRoutes(app: FastifyInstance, db: Db): void {
  const issue = (user: User): AuthResponse => ({
    token: app.jwt.sign({ sub: user.id, role: user.role }, { expiresIn: "7d" }),
    user: toDto(user),
  });

  app.post("/auth/register", limited(LIMITS.register), async (request, reply) => {
    const body = parseOrReply(registerBody, request.body, reply);
    if (!body) return reply;
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email)).limit(1);
    if (existing) return sendError(reply, 409, "email_taken", "An account with this email already exists.");
    const [created] = await db
      .insert(users)
      .values({ email: body.email, name: body.name, passwordHash: await hashPassword(body.password) })
      .returning();
    if (!created) return sendError(reply, 500, "internal", "Could not create the account.");
    return reply.status(201).send(issue(created));
  });

  app.post("/auth/login", limited(LIMITS.login, true), async (request, reply) => {
    const body = parseOrReply(loginBody, request.body, reply);
    if (!body) return reply;
    const [user] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    const valid = await verifyPassword(body.password, user ? user.passwordHash : await decoy());
    if (!user || !valid) return sendError(reply, 401, "invalid_credentials", "Email or password is incorrect.");
    return issue(user);
  });

  app.get("/auth/me", { onRequest: [app.authenticate] }, async (request, reply) => {
    const [user] = await db.select().from(users).where(eq(users.id, request.user.sub)).limit(1);
    if (!user) return sendError(reply, 401, "unauthorized", "The account no longer exists.");
    return toDto(user);
  });
}
