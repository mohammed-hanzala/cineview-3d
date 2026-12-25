import type { BookingDto } from "@cineview/shared";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookings } from "../src/db/schema";
import { DemoPaymentProvider, type ChargeRequest } from "../src/services/payments";
import { createTestContext, freeSeatKeys, holdRequest, pickShowtime, registerUser, type TestContext } from "./helpers";

/** A processor that takes a moment, as real ones do. That moment is when a client's timeout-and-retry lands. */
class SlowPayments extends DemoPaymentProvider {
  charges = 0;
  override async charge(request: ChargeRequest) {
    this.charges += 1;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return super.charge(request);
  }
}

let ctx: TestContext;
const payments = new SlowPayments();

beforeAll(async () => {
  ctx = await createTestContext({ payments });
});

afterAll(async () => {
  await ctx.close();
});

describe("checkout retries while the original is still in flight", () => {
  it("answers every overlapping retry of one Idempotency-Key with the original booking, and charges once", async () => {
    const showtimeId = await pickShowtime(ctx, 1);
    const user = await registerUser(ctx.app);
    expect((await holdRequest(ctx, showtimeId, user, await freeSeatKeys(ctx, showtimeId, 2, 70))).statusCode).toBe(200);

    const before = payments.charges;
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        ctx.app.inject({
          method: "POST",
          url: `/showtimes/${showtimeId}/bookings`,
          headers: { ...user.auth, "idempotency-key": "overlap-key-0001" },
          payload: { paymentMethod: "demo" },
        }),
      ),
    );

    expect(results.map((response) => response.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((response) => response.json<BookingDto>().id)).size).toBe(1);
    expect(payments.charges - before).toBe(1);
    const [{ n }] = await ctx.handle.db.select({ n: count() }).from(bookings).where(eq(bookings.userId, user.id));
    expect(n).toBe(1);
  });
});
