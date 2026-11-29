import { describe, expect, it } from "vitest";
import { bestCoupon, type Coupon } from "./coupons.ts";

const now = new Date("2026-11-20T12:00:00Z");
const coupon = (code: string, percentOff: number, expiresAt: string | null): Coupon => ({
  code,
  percentOff,
  expiresAt: expiresAt === null ? null : new Date(expiresAt),
});

describe("bestCoupon", () => {
  it("picks the largest discount that hasn't expired", () => {
    const coupons = [coupon("A", 10, null), coupon("B", 30, "2026-11-19T00:00:00Z"), coupon("C", 20, null)];
    expect(bestCoupon(coupons, now)?.code).toBe("C");
  });
});
