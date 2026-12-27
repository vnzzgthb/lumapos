import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

// Invoked only against the disposable database in test-outlet-scope.
export async function checkLedgerIntegrity({admin, drawer, foreignDrawer, scalar, postFinance, settle, journal, statements, check}) {
  const {userId: user, businessId: b, outletId: o} = admin;
  const value = (sql,args=[]) => scalar(user,sql,args);
  const balance = id => value("SELECT current_balance r FROM financial_accounts WHERE id=$1",[id]);
  const insert = (sql,args) => value(sql+" RETURNING id r",args);
  const bank = await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Bank','bank','1103')",[b,o]);
  const otherOutlet = await insert("INSERT INTO outlets(business_id,code,name) VALUES ($1,'Z','Z')",[b]);
  const remote = await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Laci','cash_drawer','1101')",[b,otherOutlet]);
  const post = (dr,cr,amount,extra={}) => journal({outletId:o,lines:[{...dr,debit:amount},{...cr,credit:amount}],...extra});
  const cash = {accountCode:"1101",financialAccountId:drawer};
  const capital = {accountCode:"3101"};
  const expense = {accountCode:"6104"};
  const deposit = {accountCode:"1103",financialAccountId:bank};
  await assert.rejects(postFinance({action:"create_asset",assetName:"Tanpa rekening",acquisitionCost:12500,usefulLifeMonths:12,outletId:o}),/rekening pembayaran/i);
  const shift = await value("SELECT id r FROM open_cashier_shift($1,$2,0)",[b,o]);
  await assert.rejects(post(expense,{accountCode:"1101"},1),/rekening/i);
  for (const id of [foreignDrawer,remote,bank]) {
    await assert.rejects(post(expense,{...cash,financialAccountId:id},1000),{code:"P0001",message:/rekening/i});
  }
  await assert.rejects(post(deposit,cash,1000,{entryDate:"2020-01-01"}),/tanggal/);
  assert.equal(await balance(bank),"0.00");
  assert.equal(await balance(drawer),"140000.00");
  await post(deposit,capital,500000);
  await post(cash,deposit,50000);
  await post(expense,cash,12500);
  assert.equal(await balance(bank),"450000.00");
  assert.equal(await balance(drawer),"177500.00");
  assert.equal(await value("SELECT count(*)::int r FROM shift_cash_logs WHERE shift_id=$1 AND journal_line_id IS NOT NULL",[shift]),2);
  await assert.rejects(postFinance({action:"create_account",name:"Salah",accountType:"bank",coaCode:"1101",outletId:o}),/tidak valid/);
  await assert.rejects(postFinance({action:"create_expense",entryKind:"opex",amount:20000,description:"Uji",financialAccountId:bank,coaCode:"1103"}),/jenis transaksi/);
  check("Jurnal manual memperbarui rekening dan laci, menolak salah cabang, akun dan tanggal secara atomik");

  const dash = () => value("SELECT get_owner_dashboard_overview($1,$2,current_date,current_date) r",[b,o]);
  const report = async () => statements(await value("SELECT get_financial_statements($1,current_date,current_date,$2) r",[b,o]));
  const reconcile = async () => {
    const {kpis:k,balance_series:[day]} = await dash();
    const s = await report();
    assert.equal(s.isJournalBalanced,true);
    assert.equal(s.balanceSheet.isBalanced,true);
    assert.equal(k.total_balance,s.balanceSheet.cashAndBank);
    assert.equal(k.net_cash_flow,s.cashFlow.netChange);
    assert.equal(k.net_cash_flow,k.total_balance);
    assert.equal(k.net_profit,s.pnl.netProfit);
    assert.equal(k.total_cost_opex,s.pnl.cogs+s.pnl.totalOpex);
    assert.equal(k.net_sales,s.pnl.netSales);
    assert.equal(day.revenue,k.net_sales);
    assert.equal(day.gross_profit,s.pnl.grossProfit);
  };
  await reconcile();
  const product = await insert("INSERT INTO products(business_id,sku,name,sell_price,track_inventory) VALUES ($1,'Q','Pembulatan',10250,false)",[b]);
  await value("UPDATE businesses SET rounding_unit=500 WHERE id=$1 RETURNING id r",[b]);
  const checkout = payment => value("SELECT process_pos_checkout($1) r",[{business_id:b,outlet_id:o,
    shift_id:shift,idempotency_key:randomUUID(),items:[{product_id:product,qty:1}],payments:[payment]}]);
  await assert.rejects(checkout({method:"cash",financial_account_id:bank,amount:10000}),/rekening/);
  await assert.rejects(checkout({method:"bank_transfer",financial_account_id:drawer,amount:10000}),/rekening/);
  const payment = {method:"bank_transfer",financial_account_id:bank,amount:10100,base_amount:10000,surcharge_pct:1};
  const bank2=await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'Bank Dua','bank','1103')",[b,o]);
  const auditSql=readFileSync(new URL("../db/admin/account-review.sql",import.meta.url),"utf8");
  const audit=()=>value(`SELECT json_build_array(rekening_selisih,kelompok_ambigu) r FROM (${auditSql}) t`);
  assert.deepEqual(await audit(),[0,0]);
  const sale = await checkout(payment);
  assert.equal(sale.net_amount,10100);
  assert.deepEqual(await audit(),[0,0]);
  // Two equal and opposite differences cancel in the old grouped check.
  const drift=amount=>value("UPDATE financial_accounts SET current_balance=current_balance+CASE WHEN id=$1 THEN $3::numeric ELSE -$3::numeric END WHERE id IN ($1,$2) RETURNING id r",[bank2,bank,amount]);
  await drift("125.25");
  assert.deepEqual(await audit(),[2,0]);
  await drift("-125.25");
  assert.deepEqual(await audit(),[0,0]);
  await reconcile();
  const req=await insert("INSERT INTO approval_requests(business_id,outlet_id,reference_id,request_type,reason,requested_by) VALUES($1,$2,$3,'void_order','Uji',$4)",[b,o,sale.order_id,user]);
  await value("SELECT approve_void_refund($1,'approved') r",[req]);
  await reconcile();
  assert.equal(await balance(bank),"450000.00");
  assert.deepEqual(await audit(),[0,0]);
  check("Selisih berlawanan di dua bank 1103 terdeteksi, penjualan dan void cocok per rekening");
  check("Omzet tanpa biaya admin dan pembulatan, HPP dan beban sesuai jurnal, void membalik pembulatan");
  for(let i=0;i<100;i++) {
    if (i%4===0) await checkout(payment);
    if (i%4===1) await checkout({method:"cash",financial_account_id:drawer,amount:15000});
    if (i%4===2) await postFinance({action:"create_expense",entryKind:"prive",financialAccountId:bank,description:"Prive",amount:"2500.25"});
    if (i%4===3) await post(expense,deposit,"500.75");
  }
  assert.equal(await balance(bank),"627475.00");
  assert.equal(await balance(drawer),"427500.00");
  const close=await value("SELECT close_shift_blind($1,287500) r",[shift]);
  assert.equal(close.cash_variance,0);
  assert.equal(await value(`SELECT count(*)::int r FROM (
    SELECT journal_entry_id FROM journal_lines WHERE business_id=$1 GROUP BY journal_entry_id
    HAVING sum(debit)<>sum(credit)) t`,[b]),0);
  await reconcile();
  check("100 transaksi tambahan, selisih shift nol, kas, neraca, laba, arus kas dan jurnal konsisten");
  const ledgerId = await value("SELECT id r FROM ap_ar_ledgers WHERE business_id=$1 AND outlet_id=$2 AND ledger_type='ar_customer' AND remaining_amount>0 LIMIT 1",[b,o]);
  const ar = {action:"settle_ar",financialAccountId:bank,ledgerId,amount:1000};
  await assert.rejects(settle({...ar,paymentMethod:"cash"}),{code:"P0001",message:/rekening/i});
  assert.equal(await balance(bank),"627475.00");
  const due=()=>value("SELECT remaining_amount r FROM ap_ar_ledgers WHERE id=$1",[ledgerId]);
  assert.equal(await due(),"60000.00");
  await settle({...ar,paymentMethod:"bank_transfer"});
  const qr = await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES ($1,$2,'QRIS','qris_settlement','1104')",[b,o]);
  await settle({...ar,paymentMethod:"qris",financialAccountId:qr});
  assert.equal(await due(),"58000.00");
  assert.equal(await balance(qr),"1000.00");
  assert.equal(await balance(bank),"628475.00");
  await reconcile();
  assert.deepEqual(await audit(),[0,0]);
  const untagged = await insert("INSERT INTO journal_entries(business_id,outlet_id,reference_type,description,created_by) VALUES ($1,$2,'capital','Riwayat lama',$3)",[b,o,user]);
  await value("INSERT INTO journal_lines(journal_entry_id,business_id,account_code,debit,credit) VALUES ($1,$2,'1103',100,0),($1,$2,'1103',0,100) RETURNING id r",[untagged,b]);
  assert.deepEqual(await audit(),[0,1]);
  check("Riwayat rekening ambigu ditandai tanpa menebak tujuan");
  check("Kasir menerima cicilan bank dan QRIS, metode tidak sesuai membatalkan seluruh mutasi");
}
