import Decimal from "decimal.js";

// Mirror process_pos_checkout on the applied amount of each payment.
export const computeMdrPreview = (amount: number, ratePct: number, minAmount: number) => {
  const amt = new Decimal(Math.max(0, amount));
  if (ratePct <= 0 || amt.lte(minAmount)) {
    return { fee: 0, netSettle: amt.toNumber(), isFreeByThreshold: ratePct > 0 && amt.lte(minAmount) };
  }
  const fee = amt.times(new Decimal(ratePct).div(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return { fee: fee.toNumber(), netSettle: amt.minus(fee).toNumber(), isFreeByThreshold: false };
};
