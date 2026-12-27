import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/platform/licenses.ts", import.meta.url), "utf8");
const api = {};
new Function("exports", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(api);
const { licenseState, matchesTenant, validQuota, validProfile } = api;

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
