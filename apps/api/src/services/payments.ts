import { randomUUID } from "node:crypto";
import type { PaymentMethod } from "@cineview/shared";

export interface ChargeRequest {
  amountCents: number;
  currency: string;
  method: PaymentMethod;
  reference: string;
}

export type ChargeResult = { ok: true; receipt: string } | { ok: false; reason: string };

export interface PaymentProvider {
  charge(request: ChargeRequest): Promise<ChargeResult>;
}

/**
 * Stand-in for a real payment processor: no card data is collected or sent anywhere.
 * `demo` always succeeds; `demo-decline` always fails, so the failure path can be exercised.
 * A production provider implements the same interface (create intent, confirm, reconcile by webhook).
 */
export class DemoPaymentProvider implements PaymentProvider {
  async charge(request: ChargeRequest): Promise<ChargeResult> {
    if (request.method === "demo-decline") return { ok: false, reason: "The demo card was declined." };
    return { ok: true, receipt: `demo_${randomUUID()}` };
  }
}
