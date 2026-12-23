import Decimal from "decimal.js";

export interface CartCalculationInput {
  items: {
    unitPrice: number;
    modifiersTotal: number;
    qty: number;
    itemDiscountPct: number;
  }[];
  voucherDiscountAmount?: number;
  taxRatePct?: number;
  taxInclusive?: boolean;
  serviceChargePct?: number;
  roundingUnit?: number;
}

export interface CartCalculationResult {
  grossAmount: number;
  discountAmount: number;
  serviceChargeAmount: number;
  taxAmount: number;
  roundingAmount: number;
  netAmount: number;
}

export function calculatePosTotals(input: CartCalculationInput): CartCalculationResult {
  let gross = new Decimal(0);
  let itemDisc = new Decimal(0);

  for (const item of input.items) {
    const qty = Decimal.max(0, new Decimal(item.qty || 0));
    const discPct = Decimal.min(100, Decimal.max(0, new Decimal(item.itemDiscountPct || 0)));
    const unit = new Decimal(item.unitPrice || 0).plus(item.modifiersTotal || 0);
    const lineGross = unit.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const lineDisc = lineGross
      .times(discPct.div(100))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    gross = gross.plus(lineGross);
    itemDisc = itemDisc.plus(lineDisc);
  }

  const remainingBeforeVoucher = Decimal.max(0, gross.minus(itemDisc));
  const rawVoucherDisc = Decimal.max(0, new Decimal(input.voucherDiscountAmount ?? 0));
  const voucherDisc = Decimal.min(remainingBeforeVoucher, rawVoucherDisc);
  const totalDisc = itemDisc.plus(voucherDisc);
  const taxableBase = Decimal.max(0, gross.minus(totalDisc));

  const serviceRate = new Decimal(input.serviceChargePct ?? 0).div(100);
  const serviceAmt = taxableBase.times(serviceRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const taxRate = new Decimal(input.taxRatePct ?? 0).div(100);
  let taxAmt = new Decimal(0);
  let preRound = taxableBase.plus(serviceAmt);

  if (taxRate.gt(0)) {
    if (input.taxInclusive) {
      const divisor = new Decimal(1).plus(taxRate);
      taxAmt = preRound.minus(preRound.div(divisor)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } else {
      taxAmt = preRound.times(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      preRound = preRound.plus(taxAmt);
    }
  }

  const roundUnit = new Decimal(input.roundingUnit ?? 0);
  let net = preRound;
  let roundingAmt = new Decimal(0);

  if (roundUnit.gt(0)) {
    net = preRound.div(roundUnit).floor().times(roundUnit);
    roundingAmt = net.minus(preRound);
  }

  return {
    grossAmount: gross.toNumber(),
    discountAmount: totalDisc.toNumber(),
    serviceChargeAmount: serviceAmt.toNumber(),
    taxAmount: taxAmt.toNumber(),
    roundingAmount: roundingAmt.toNumber(),
    netAmount: net.toNumber(),
  };
}
