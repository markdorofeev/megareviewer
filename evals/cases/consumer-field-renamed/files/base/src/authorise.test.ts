import { describe, expect, it } from "vitest";
import { callAuthorise } from "./testing.ts";

describe("POST /payments/authorise", () => {
  it("authorises a payment under the limit", async () => {
    const body = await callAuthorise({ amount: 40 });
    expect(body.authorised).toBe(true);
  });

  it("declines a payment over the limit, and says why", async () => {
    const body = await callAuthorise({ amount: 400 });
    expect(body.authorised).toBe(false);
    expect(body.message).toBe("Payment declined: over the limit");
  });
});
