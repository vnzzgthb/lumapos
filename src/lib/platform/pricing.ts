import Decimal from "decimal.js";

export const durations = [7, 15, 30, 60, 90, 365] as const;
export const suggested = [14000, 28000, 50000, 95000, 135000, 480000] as const;

export type Rates = {
  // Missing = legacy daily tariff. Zero disables the duration, including custom entry.
  packages?: Record<string, number>;
  custom?: boolean;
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
    (r.custom === undefined || typeof r.custom === "boolean") &&
    (r.packages === undefined ||
      (!!r.packages &&
        typeof r.packages === "object" &&
        !Array.isArray(r.packages) &&
        Object.entries(r.packages).every(
          ([k, v]) =>
            durations.some((n) => String(n) === k) && Number.isSafeInteger(v) && v >= 0 && v <= 730000000,
        ))) &&
    (!r.daily || availableDays(r).length > 0) &&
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
        v &&
        typeof v.code === "string" &&
        /^[A-Z0-9_-]{3,24}$/.test(v.code) &&
        pct(v.percent) &&
        v.percent > 0,
    ) &&
    new Set(r.vouchers.map((v) => v.code)).size === r.vouchers.length
  );
}
type PublicRates = Omit<Rates, "vouchers">;
export function availableDays(r: PublicRates) {
  return Array.from({ length: 365 }, (_, i) => i + 1).filter(
    (n) =>
      n >= r.min &&
      n <= r.max &&
      r.packages?.[n] !== 0 &&
      (r.custom !== false || durations.some((d) => d === n)),
  );
}
export function defaultDays(r?: PublicRates) {
  if (!r) return 30;
  const options = availableDays(r);
  return options.includes(30) ? 30 : (options[0] ?? r.min);
}

export function price(r: Omit<Rates, "vouchers">, days: number, promo = 0) {
  if (!r.daily || !Number.isInteger(days) || days < r.min || days > r.max) return null;
  const fixed = r.packages?.[days];
  if (fixed === 0 || (r.custom === false && !durations.some((d) => d === days))) return null;
  const tier = days >= 365 ? r.annual : days >= 90 ? r.quarterly : days >= 30 ? r.monthly : 0;
  const percent = fixed ? promo : Math.max(tier, promo);
  const gross = fixed ? new Decimal(fixed) : new Decimal(r.daily).times(days);
  return {
    days,
    fixed: Boolean(fixed),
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
