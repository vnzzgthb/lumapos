import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkDrawerReconciliation({admin, drawer, clerk, scalar, postFinance, requestVoid, modules, check}) {
  const {userId:owner,businessId:b,outletId:o} = admin;
  modules["@/lib/api/routeHelpers"].requireRole = async () => ({session:admin});
  const value = (sql,args=[]) => scalar(owner,sql,args);
  const insert = (sql,args) => value(sql+" RETURNING id r",args);
  const product = await insert("INSERT INTO products(business_id,sku,name,sell_price,track_inventory) VALUES($1,'S','Jasa',100000,false)",[b]);
  const open = () => value("SELECT id r FROM open_cashier_shift($1,$2,0)",[b,o]);
  const close = async (shift,actual) => {
    const result=await value("SELECT close_shift_blind($1,$2) r",[shift,actual]);
    assert.equal(result.cash_variance,0);
    assert.equal(Number(await value("SELECT expected_cash r FROM cashier_shifts WHERE id=$1",[shift])),actual);
  };
  const pay = (shift,extra={}) => value("SELECT process_pos_checkout($1) r",[{
    business_id:b,outlet_id:o,shift_id:shift,idempotency_key:randomUUID(),
    items:[{product_id:product,qty:1}],payments:[{method:"cash",amount:100000,financial_account_id:drawer}],...extra
  }]);
  const balance = () => value("SELECT current_balance::int r FROM financial_accounts WHERE id=$1",[drawer]);
  const net = () => value("SELECT (get_owner_dashboard_overview($1,$2,current_date,current_date)->'kpis'->>'net_cash_flow')::numeric::int r",[b,o]);
  const expense=()=>postFinance({action:"create_expense",entryKind:"opex",coaCode:"6103",amount:20000,
    description:"Transport",outletId:o,financialAccountId:drawer});
  const first = await open();
  const sale = await pay(first);
  const pending = await requestVoid(sale.order_id);
  await expense();
  assert.equal(await balance(),80000);
  await close(first,80000);
  assert.equal(await balance(),80000);
  assert.equal(await net(),80000);
  check("Laci 100.000 dikurangi biaya 20.000 tetap 80.000 setelah tutup shift");

  await assert.rejects(value("SELECT approve_void_refund($1,'approved') r",[pending.id]),/Shift sudah ditutup/);
  assert.equal(await value("SELECT status r FROM approval_requests WHERE id=$1",[pending.id]),"pending");
  await value("SELECT approve_void_refund($1,'rejected') r",[pending.id]);
  await assert.rejects(requestVoid(sale.order_id),{message:/Shift sudah ditutup/});
  assert.equal(await value("SELECT status r FROM orders WHERE id=$1",[sale.order_id]),"completed");
  assert.equal(await value("SELECT count(*)::int r FROM refunds_voids WHERE order_id=$1",[sale.order_id]),0);
  assert.equal(await balance(),80000);
  check("Void tunai setelah penutupan ditolak saat pengajuan dan keputusan tanpa mutasi");

  const second = await open();
  const customer=await insert("INSERT INTO customers(business_id,name,phone_wa,credit_enabled,credit_limit) VALUES($1,'Test',$2,true,1000000)",[b,randomUUID()]);
  const debt = await pay(second,{customer_id:customer,payments:[{method:"kasbon",amount:100000}]});
  const ledgerId=await value("SELECT id r FROM ap_ar_ledgers WHERE reference_id=$1",[debt.order_id]);
  await postFinance({action:"settle_apar",ledgerId,financialAccountId:drawer,amount:40000});
  assert.equal(await balance(),120000);
  await close(second,40000);
  assert.equal(await balance(),120000);
  assert.equal(await net(),120000);
  check("Cicilan 40.000 via Keuangan hanya masuk sekali ke laci dan arus kas");

  const third = await open();
  const other=await scalar(clerk,"SELECT id r FROM open_cashier_shift($1,$2,0)",[b,o]);
  await assert.rejects(expense(),/beberapa shift/);
  assert.equal(await balance(),120000);
  assert.equal(await net(),120000);
  await scalar(clerk,"SELECT close_shift_blind($1,0) r",[other]);
  await postFinance({action:"create_expense",entryKind:"other_income",coaCode:"4201",amount:30000,
    description:"Lainnya",outletId:o,financialAccountId:drawer});
  await postFinance({action:"create_asset",assetName:"Kursi",usefulLifeMonths:12,acquisitionCost:10000,
    outletId:o,financialAccountId:drawer});
  await close(third,20000);
  assert.equal(await balance(),140000);
  check("Laci ambigu dibatalkan atomik, pendapatan dan pembelian aset tercatat di shift tunggal");
}
