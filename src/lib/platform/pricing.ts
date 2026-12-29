import Decimal from "decimal.js";

export type Rates = {
  daily: number;
  min: number;
  max: number;
  monthly: number;
  quarterly: number;
  annual: number;
  vouchers: { code: string; percent: number }[];
};
export function validMoney(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 2000000;
}
export function validRates(r: Rates) {
  const pct = (v: number) => Number.isInteger(v) && v >= 0 && v <= 99;
  return (
    !!r &&
    validMoney(r.daily) &&
    Number.isInteger(r.min) &&
    Number.isInteger(r.max) &&
    r.min >= 1 &&
    r.min <= r.max &&
    r.max <= 365 &&
    [r.monthly, r.quarterly, r.annual].every(pct) &&
    r.monthly <= r.quarterly &&
    r.quarterly <= r.annual &&
    Array.isArray(r.vouchers) &&
    r.vouchers.length <= 50 &&
    r.vouchers.every(
      (v) =>
        v && typeof v.code === "string" && /^[A-Z0-9_-]{3,24}$/.test(v.code) && pct(v.percent) && v.percent > 0,
    ) &&
    new Set(r.vouchers.map((v) => v.code)).size === r.vouchers.length
  );
}
export function price(r: Omit<Rates, "vouchers">, days: number, promo = 0) {
  if (!r.daily || !Number.isInteger(days) || days < r.min || days > r.max) return null;
  const tier = days >= 365 ? r.annual : days >= 90 ? r.quarterly : days >= 30 ? r.monthly : 0;
  const percent = Math.max(tier, promo);
  const gross = new Decimal(r.daily).times(days);
  return {
    days,
    daily: r.daily,
    percent,
    gross: gross.toNumber(),
    amount: Decimal.max(
      1,
      gross
        .times(100 - percent)
        .div(100)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP),
    ).toNumber(),
  };
}
