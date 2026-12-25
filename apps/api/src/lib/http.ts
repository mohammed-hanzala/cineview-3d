import type { FastifyReply } from "fastify";
import type { ZodType } from "zod";
import type { ApiError } from "@cineview/shared";

export function sendError(reply: FastifyReply, status: number, error: string, message: string, details?: unknown): FastifyReply {
  const body: ApiError = details === undefined ? { error, message } : { error, message, details };
  return reply.status(status).send(body);
}

export function parseOrReply<T>(schema: ZodType<T>, data: unknown, reply: FastifyReply): T | null {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  sendError(
    reply,
    400,
    "invalid_request",
    "The request did not match the expected shape.",
    result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
  return null;
}
