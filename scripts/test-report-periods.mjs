import assert from "node:assert/strict";

export async function seedReportPeriods({dbQuery, b, o, otherOutlet, owner}) {
  const date = "2026-01-10";
  // Tied timestamps exercise the UUID tie-break. One shift ends exactly at midnight WIB.
  const {rows} = await dbQuery(`
    INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id,status,opened_at,closed_at,
      opening_cash,expected_cash,actual_cash,cash_variance)
    SELECT $1,CASE WHEN i=52 THEN $4::uuid ELSE $2::uuid END,$3,'closed',
      CASE WHEN i=0 THEN '2026-01-09 23:00+07' ELSE '2026-01-10 08:00+07' END::timestamptz,
      CASE WHEN i=0 THEN '2026-01-10 00:00+07' WHEN i=51 THEN '2026-01-11 00:00+07'
        ELSE '2026-01-10 16:00+07' END::timestamptz,
      1000,CASE WHEN i=0 THEN 1600 ELSE 1000 END,CASE WHEN i=0 THEN 1500 ELSE 1000 END,
      CASE WHEN i=0 THEN -100 ELSE 0 END
    FROM generate_series(0,52) i RETURNING id,cash_variance`, [b,o,owner,otherOutlet]);
  await dbQuery(`INSERT INTO cashier_shifts(business_id,outlet_id,cashier_id,opened_at)
    VALUES($1,$2,$3,'2026-01-12 04:00+07')`,[b,o,owner]);
  const shift = rows.find(r=>Number(r.cash_variance)===-100).id;
  await dbQuery(`WITH docs AS (
    INSERT INTO orders(business_id,outlet_id,cashier_id,shift_id,idempotency_key,invoice_number,status)
    SELECT $1,$2,$3,$4,gen_random_uuid(),gen_random_uuid()::text,s::order_status
    FROM (VALUES ('completed'),('voided')) t(s) RETURNING id,status,business_id
  ) INSERT INTO order_payments(business_id,order_id,method,amount)
    SELECT business_id,id,method::payment_method,amount FROM docs
    JOIN (VALUES ('completed','cash',700),('completed','qris',500),('voided','cash',100)) t(s,method,amount)
    ON status::text=s`,[b,o,owner,shift]);
  await dbQuery(`INSERT INTO shift_cash_logs(business_id,outlet_id,shift_id,created_by,log_type,amount,notes)
    SELECT $1,$2,$3,$4,t,a,'Test' FROM (VALUES ('cash_in',200),('petty_cash_out',100),('cash_drop',200)) v(t,a)`,
    [b,o,shift,owner]);
  await dbQuery(`WITH entries AS (
    INSERT INTO journal_entries(business_id,outlet_id,entry_date,reference_type,description)
    SELECT $1,CASE WHEN i=202 THEN $3::uuid ELSE $2::uuid END,DATE '2026-01-10' - (i=0)::int,
      'manual','Test '||i FROM generate_series(0,202) i RETURNING id,business_id
  ) INSERT INTO journal_lines(business_id,journal_entry_id,account_code,debit,credit)
    SELECT business_id,id,c,d,k FROM entries CROSS JOIN (VALUES ('1101',1000,0),('4101',0,1000)) t(c,d,k)`,[b,o,otherOutlet]);

  return {o,shift,date};
}

export async function checkReportPeriods({o,shift,date,admin,modules,loadTs,resolve,statements,check}) {
  modules["@/lib/api/routeHelpers"].requireRole=async()=>({session:admin});
  modules["@/lib/uploads/compressImage"]={};
  const {lumaposApi:api}=loadTs("api/client",resolve);
  const accounting=loadTs("../app/api/owner/accounting/route",resolve);
  const shifts=loadTs("../app/api/owner/shifts/route",resolve);
  const {shiftReport,journalReport}=loadTs("exports/periodReports",resolve);
  const exporter=modules["@/lib/exports/reportExporter"]=loadTs("exports/reportExporter",resolve);
  const excel=loadTs("../app/api/exports/excel/route",resolve);
  const pdf=loadTs("../app/api/exports/pdf/route",resolve);
  const testExports=async (payload,n,amount)=>{
    const body=JSON.stringify(payload);
    const request=()=>new Request("http://localhost",{method:"POST",headers:{"Content-Type":"application/json"},body});
    const csv=exporter.buildCsvString(payload);
    const xml=await (await excel.POST(request())).text();
    const html=await (await pdf.POST(request())).text();
    assert.equal(csv.split("\n").length,n+1);
    assert.equal(xml.match(/<Row>/g).length,n+3);
    assert.equal(html.match(/<tr>/g).length,n+1);
    assert.ok(csv.split("\n").at(-1).includes(String(amount)));
    assert.ok(xml.split("<Row>").at(-1).includes(">"+amount+"<"));
    assert.ok(html.split("<tr>").at(-1).includes(">"+amount.toLocaleString("id-ID")+"<"));
  };
  const saved=globalThis.fetch;
  try {
    globalThis.fetch=async url=>{
      const req=new Request(new URL(url,"http://localhost"));
      return url.startsWith("/api/owner/shifts") ? shifts.GET(req) : accounting.GET(req);
    };
    const all=await api.getShiftReport(date,date,o);
    assert.equal(all.length,51);
    assert.equal(all.at(-1).id,shift);
    assert.equal((await api.getShiftReport("2026-01-09","2026-01-09",o)).length,0);
    assert.equal((await api.getShiftReport("2026-01-11","2026-01-11",o)).length,1);
    const open=await api.getShiftReport("2026-01-12","2026-01-12",o);
    assert.equal(open.length,1);
    assert.deepEqual(shiftReport("Shift",date,open,x=>x??"-").rows[0].slice(-3),["-","-","-"]);
    const report=shiftReport("Shift",date,all,x=>x);
    assert.deepEqual(report.rows.at(-1).slice(5),[2,51000,800,500,0,100,200,100,200,51600,51500,-100]);
    await testExports(report,52,51600);
    check("51 shift WIB, lintas hari, split, void, mutasi laci, CSV/Excel/cetak");
    const live=await api.getFinancialStatements(date,date,o);
    assert.equal(live.journals.length,201);
    const summary=await api.getFinancialStatements(date,date,o,false);
    assert.equal(summary.journals,undefined);
    assert.deepEqual(summary.trial_balance,live.trial_balance);
    const trial=statements(live);
    assert.equal(trial.tbTotalDebit,201000);
    assert.equal(trial.tbTotalCredit,201000);
    const byCode=code=>summary.trial_balance.find(r=>r.code===code);
    assert.equal(byCode("1101").line_count,201);
    assert.equal(byCode("1101").ending_balance,202000);
    assert.equal(byCode("3103").ending_balance,1000);
    assert.equal(byCode("3103").total_credit,0);
    const journal=journalReport("Journal",date,live.journals);
    assert.deepEqual(journal.rows.at(-1).slice(4),[201000,201000]);
    await testExports(journal,403,201000);
    check("201 jurnal, buku besar, neraca saldo dan ekspor Rp201.000, saldo akhir Rp202.000");
    globalThis.fetch=async url=>accounting.GET(new Request(new URL(url.replace("page=2","page=1"),"http://localhost")));
    await assert.rejects(api.getFinancialStatements(date,date,o),/Data laporan berubah/);
    check("laporan dengan halaman tumpang tindih ditolak");
  } finally {
    globalThis.fetch=saved;
  }
}
