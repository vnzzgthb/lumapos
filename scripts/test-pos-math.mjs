import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";

// Verifikasi kalkulasi finansial presisi LumaPOS (identik dengan src/lib/calculators/posMath.ts & SQL process_pos_checkout)
function calculatePosTotals(input) {
  let gross = new Decimal(0);
  let itemDisc = new Decimal(0);

  for (const item of input.items) {
    const unit = new Decimal(item.unitPrice).plus(item.modifiersTotal ?? 0);
    const lineGross = unit.times(item.qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const lineDisc = lineGross
      .times(new Decimal(item.itemDiscountPct ?? 0).div(100))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    gross = gross.plus(lineGross);
    itemDisc = itemDisc.plus(lineDisc);
  }

  const voucherDisc = new Decimal(input.voucherDiscountAmount ?? 0);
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

function calculateMdrFee(amount, mdrRatePct, mdrMinAmount) {
  const amt = new Decimal(amount);
  const minAmt = new Decimal(mdrMinAmount ?? 0);
  if (amt.lte(minAmt)) return 0;
  return amt.times(new Decimal(mdrRatePct).div(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

test("keranjang kosong menghasilkan 0 tanpa NaN", () => {
  const r = calculatePosTotals({ items: [], taxRatePct: 11, serviceChargePct: 5, roundingUnit: 100 });
  assert.deepEqual(r, {
    grossAmount: 0,
    discountAmount: 0,
    serviceChargeAmount: 0,
    taxAmount: 0,
    roundingAmount: 0,
    netAmount: 0,
  });
});

test("diskon item + voucher + PB1 10% eksklusif + service 5% + pembulatan 100", () => {
  const r = calculatePosTotals({
    items: [
      { unitPrice: 25000, modifiersTotal: 3000, qty: 2, itemDiscountPct: 10 }, // gross 56000, disc 5600
    ],
    voucherDiscountAmount: 400, // total disc 6000 -> base 50000
    serviceChargePct: 5, // 2500 -> preTax 52500
    taxRatePct: 10, // 5250 -> preRound 57750
    taxInclusive: false,
    roundingUnit: 100, // net 57700, rounding -50
  });
  assert.equal(r.grossAmount, 56000);
  assert.equal(r.discountAmount, 6000);
  assert.equal(r.serviceChargeAmount, 2500);
  assert.equal(r.taxAmount, 5250);
  assert.equal(r.roundingAmount, -50);
  assert.equal(r.netAmount, 57700);
});

test("pajak inklusif tidak menambah total net", () => {
  const r = calculatePosTotals({
    items: [{ unitPrice: 110000, modifiersTotal: 0, qty: 1, itemDiscountPct: 0 }],
    taxRatePct: 10,
    taxInclusive: true,
  });
  assert.equal(r.taxAmount, 10000);
  assert.equal(r.netAmount, 110000);
});

test("diskon melebihi gross tidak pernah menghasilkan net negatif", () => {
  const r = calculatePosTotals({
    items: [{ unitPrice: 10000, modifiersTotal: 0, qty: 1, itemDiscountPct: 0 }],
    voucherDiscountAmount: 50000,
    taxRatePct: 11,
  });
  assert.equal(r.netAmount, 0);
});

test("MDR QRIS threshold: <= 500rb gratis (0%), > 500rb kena 0.3%", () => {
  assert.equal(calculateMdrFee(50000, 0.3, 500000), 0);
  assert.equal(calculateMdrFee(500000, 0.3, 500000), 0);
  assert.equal(calculateMdrFee(500001, 0.3, 500000), 1500);
  assert.equal(calculateMdrFee(1000000, 0.3, 500000), 3000);
});
