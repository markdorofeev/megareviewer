import { describe, expect, it } from "vitest";
import { bestCoupon, type Coupon, usableCouponCodes } from "./coupons.ts";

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

describe("usableCouponCodes", () => {
  it("lists the codes that haven't expired, in order", () => {
    const coupons = [coupon("A", 10, null), coupon("B", 30, "2026-11-19T00:00:00Z"), coupon("C", 20, "2026-12-01T00:00:00Z")];
    expect(usableCouponCodes(coupons, now)).toEqual(["A", "C"]);
  });

  it("drops a coupon that expires this very moment", () => {
    expect(usableCouponCodes([coupon("A", 10, "2026-11-20T12:00:00Z")], now)).toEqual([]);
  });
});
