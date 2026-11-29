export interface Coupon {
  readonly code: string;
  readonly percentOff: number;
  readonly expiresAt: Date | null;
}

export const isExpired = (coupon: Coupon, now: Date): boolean =>
  coupon.expiresAt !== null && coupon.expiresAt.getTime() <= now.getTime();

export const couponCodes = (coupons: readonly Coupon[]): string[] =>
  coupons.map((coupon) => coupon.code);

export function usableCouponCodes(coupons: readonly Coupon[], now: Date): string[] {
  const codes: string[] = [];
  for (const coupon of coupons) {
    if (!isExpired(coupon, now)) {
      codes.push(coupon.code);
    }
  }
  return codes;
}

export const bestCoupon = (coupons: readonly Coupon[], now: Date): Coupon | null =>
  coupons
    .filter((coupon) => !isExpired(coupon, now))
    .reduce<Coupon | null>(
      (best, coupon) => (best === null || coupon.percentOff > best.percentOff ? coupon : best),
      null,
    );
