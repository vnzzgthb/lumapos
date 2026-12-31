import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";

const source = readFileSync(new URL("../src/lib/platform/licenses.ts", import.meta.url), "utf8");
const api = {};
new Function("exports", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(api);
const { licenseState, matchesTenant, validQuota, validProfile } = api;

const pricing = {};
const ratesSource = readFileSync(new URL("../src/lib/platform/pricing.ts", import.meta.url), "utf8");
new Function("exports", "require", ts.transpileModule(ratesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(pricing, createRequire(import.meta.url));
const { catalog, defaultDays, storefrontPlans } = pricing;
const rates = { min: 1, max: 365, daily: 2000, monthly: 10, quarterly: 15, annual: 25 };

test("Beranda, daftar dan perpanjangan mengikuti harga paket dari Superadmin", () => {
  const all = catalog({ ...rates, packages: { 30: 49900, 90: 125000, 365: 425000 } });
  assert.deepEqual(storefrontPlans(all), [
    { days: 30, amount: 49900 },
    { days: 90, amount: 125000 },
    { days: 365, amount: 425000 },
  ]);
  assert.deepEqual(all.map(p => p.days), [7, 15, 30, 60, 90, 365]);
});

test("Paket nonaktif disembunyikan dan tarif harian mengikuti batas durasi", () => {
  const plans = storefrontPlans(catalog({ ...rates, max: 180, packages: { 30: 0 } }));
  assert.deepEqual(plans, [{ days: 90, amount: 153000 }]);
  assert.equal(defaultDays(plans), 90);
  assert.deepEqual(storefrontPlans(catalog({ ...rates, daily: 0 })), []);
  assert.deepEqual(storefrontPlans(catalog({ ...rates, max: 15 })), []);
});

test("Batas lisensi 7 hari, masa habis, Lifetime dan penangguhan", () => {
  const now = Date.parse("2026-12-27T09:00:00+07:00");
  const row = {status:"active", expires_at:"2027-01-03T02:00:00Z"};
  assert.equal(licenseState(row, now - 1), "active");
  assert.equal(licenseState(row, now), "soon");
  assert.equal(licenseState(row, Date.parse(row.expires_at)), "expired");
  assert.equal(licenseState({...row,expires_at:null}, now), "lifetime");
  for (const expires_at of [null, row.expires_at, "2024-01-01"]) {
    assert.equal(licenseState({status:"suspended", expires_at}, now), "suspended");
  }
});

test("Cari pelanggan menurut akun, toko, paket, telepon dan catatan", () => {
  const row = {username:"toko", full_name:"Bu Ani", store_code:"TOK01", business_name:"Kafe",
    business_label:"Kedai", plan_name:"Pro", contact_phone:"08123456789", notes:"Transfer"};
  for (const term of [" TOko ", "ani", "tok01", "kafe", "kedai", "PRO", "81234", "transfer", ""]) {
    assert.ok(matchesTenant(row,term));
  }
  assert.equal(matchesTenant({plan_name:null},"lain"), false);
});

test("Validasi kuota akun dan cabang", () => {
  for (const pair of [[1,1],[100,500]]) assert.ok(validQuota(...pair));
  for (const pair of [[0,1],[1,0],[101,1],[1,501],[1.5,2],[true,1],[1,"2"]]) {
    assert.equal(validQuota(...pair), false);
  }
});

test("Profil lama tanpa kontak tetap valid, nilai tidak valid ditolak", () => {
  assert.ok(validProfile({}));
  assert.ok(validProfile({contactPhone:"+628123456789",planName:"Bisnis"}));
  for (const body of [{contactPhone:"abc"}, {contactPhone:12345678}, {planName:"a".repeat(61)},
    {notes:"a".repeat(301)}, {businessLabel:"a".repeat(121)}]) assert.equal(validProfile(body), false);
});

function contactWith(env) {
  const contact = {};
  const source = readFileSync(new URL("../src/lib/platform/memberSupport.ts", import.meta.url), "utf8");
  new Function("exports", "process", ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(contact, { env });
  return contact.memberWhatsApp;
}

test("Kontak member mensyaratkan lisensi berlaku dan sesi tanpa pembatasan", () => {
  const number = "6280000000000";
  const contact = contactWith({ ADMIN_WHATSAPP: "+" + number });
  assert.equal(contact(null, false), number);
  assert.equal(contact(new Date(Date.now() + 86400000), false), number);
  assert.equal(contact(new Date(0).toISOString(), false), null);
  assert.equal(contact("invalid", false), null);
  assert.equal(contact(undefined, false), null);
  assert.equal(contact(null, true), null);
  assert.equal(contactWith({ ADMIN_WHATSAPP: number, NEXT_PUBLIC_ENABLE_DEMO_PREVIEW: "true" })(null, false), null);
});

test("Nomor bantuan lama hanya dipakai jika konfigurasi server baru belum disetel", () => {
  const legacy = { NEXT_PUBLIC_ADMIN_WHATSAPP: "6280000000000" };
  assert.equal(contactWith(legacy)(null, false), legacy.NEXT_PUBLIC_ADMIN_WHATSAPP);
  assert.equal(contactWith({ ...legacy, ADMIN_WHATSAPP: "" })(null, false), null);
  assert.equal(contactWith({ ADMIN_WHATSAPP: "123?text=test" })(null, false), null);
  assert.equal(contactWith({})(null, false), null);
});

test("Biaya per hari dan penghematan beranda memakai harga aktual, tanpa mengubah tagihan", () => {
  const monthly = { days: 30, amount: 50000 };
  const quarter = { days: 90, amount: 135000 };
  assert.deepEqual(pricing.planComparison(monthly, monthly), { daily: 1667, saving: 0 });
  assert.deepEqual(pricing.planComparison(quarter, monthly), { daily: 1500, saving: 10 });
  assert.deepEqual(pricing.planComparison({ days: 365, amount: 480000 }, monthly), { daily: 1315, saving: 21 });
  assert.equal(pricing.planComparison(quarter).saving, 0);
  assert.equal(pricing.planComparison({ days: 90, amount: 160000 }, monthly).saving, 0);
  assert.equal(pricing.planComparison({ days: 90, amount: 149999 }, monthly).saving, 0);
  assert.equal(pricing.planComparison({ days: 365, amount: 1 }, monthly).saving, 99);
  assert.deepEqual(quarter, { days: 90, amount: 135000 });
});
