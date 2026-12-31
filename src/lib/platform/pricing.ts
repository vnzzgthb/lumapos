import Decimal from "decimal.js";

export const durations = [7, 15, 30, 60, 90, 365] as const;
export const suggested = [14000, 28000, 50000, 95000, 135000, 480000] as const;

export type Rates = {
  // Missing = legacy daily tariff. Zero disables a package.
  packages?: Record<string, number>;
  custom?: boolean;
  daily: number;
  min: number;
  max: number;
  monthly: number;
  quarterly: number;
  annual: number;
  vouchers: { code: string; percent: number; referrer?: string }[];
};
export function validMoney(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 2000000;
}
export function validRates(r: Rates) {
  const pct = (v: number) => Number.isInteger(v) && v >= 0 && v <= 99;
  return (
    !!r &&
    validMoney(r.daily) &&
    (r.custom === undefined || r.custom === false) &&
    (r.packages === undefined ||
      (!!r.packages &&
        typeof r.packages === "object" &&
        !Array.isArray(r.packages) &&
        Object.entries(r.packages).every(
          ([k, v]) =>
            durations.some((n) => String(n) === k) && Number.isSafeInteger(v) && v >= 0 && v <= 730000000,
        ))) &&
    (!r.daily || durations.some((days) => enabled(r, days))) &&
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
type Tariff = Omit<Rates, "vouchers">;
export type Plan = { days: number; amount: number };

// An older stored custom flag must never open arbitrary durations to customers.
function enabled(r: Tariff, days: number) {
  return days >= r.min && days <= r.max && r.packages?.[days] !== 0;
}

export function catalog(r: Tariff): Plan[] {
  return durations.flatMap((days) => {
    const quote = price(r, days);
    return quote ? [{ days, amount: quote.amount }] : [];
  });
}

// Keep existing tariffs for special arrangements and invoices. Only these plans
// appear in the public storefront, signup and renewal selectors.
export const storefrontNames: Readonly<Partial<Record<number, string>>> = {
  30: "Bulanan",
  90: "Tiga bulan",
  365: "Tahunan",
};
export function storefrontPlans(plans: Plan[]) {
  return plans.filter(({ days }) => storefrontNames[days] !== undefined);
}

export function defaultDays(plans?: Plan[]) {
  return plans?.some((p) => p.days === 30) ? 30 : (plans?.[0]?.days ?? 30);
}

export function price(r: Tariff, days: number, promo = 0) {
  if (!r.daily || !durations.some((n) => n === days) || !enabled(r, days)) return null;
  const fixed = r.packages?.[days];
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

// Compare exact daily rates before rounding. Never change the invoiced amount.
export function planComparison(plan: Plan, monthly?: Plan) {
  const daily = new Decimal(plan.amount).div(plan.days).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  if (!monthly || monthly.days !== 30 || monthly.amount <= 0 || plan.days <= 30) return { daily, saving: 0 };
  const baseline = new Decimal(monthly.amount).times(plan.days);
  const difference = baseline.minus(new Decimal(plan.amount).times(30));
  const saving = Decimal.max(0, difference.times(100).div(baseline).floor()).toNumber();
  return { daily, saving };
}
