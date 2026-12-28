// Called only by test-outlet-scope.mjs, using a separate synthetic business.
import Decimal from "decimal.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkCashFlow({query,scalar,withUserDbContext,owner,b,o,drawer,check,postFinance,requestVoid,statements}) {
  const run = (sql,args=[]) => query(owner,sql,args);
  const value = (sql,args=[]) => scalar(owner,sql,args);
  const insert = (sql,args) => value(sql+" RETURNING id AS r",args);
  const product = (track=true) => insert(
    "INSERT INTO products(business_id,sku,name,sell_price,track_inventory) VALUES($1,$2,'Test',100000,$3)",[b,randomUUID(),track]);
  const service=await product(false);
  const shift=await value("SELECT id r FROM open_cashier_shift($1,$2,0)",[b,o]);
  const customer=await insert("INSERT INTO customers(business_id,name,phone_wa,credit_enabled,credit_limit) VALUES($1,'Test',$2,true,1000000)",[b,randomUUID()]);
  const payload = (extra={}) => ({business_id:b,outlet_id:o,shift_id:shift,idempotency_key:randomUUID(),
    items:[{product_id:service,qty:1}],payments:[{method:"cash",amount:100000,financial_account_id:drawer}],...extra});
  const checkout = data => value("SELECT process_pos_checkout($1) r",[data]);
  const request = (order,stock="restock")=>insert(
    "INSERT INTO approval_requests(business_id,outlet_id,reference_id,request_type,reason,requested_by,payload) VALUES($1,$2,$3,'void_order','Test',$4,$5)",
    [b,o,order.order_id,owner,{stock_disposition:stock}]);
  const approve = id=>value("SELECT approve_void_refund($1,'approved') r",[id]);
  const flow = async (incoming,outgoing) => {
    const net=new Decimal(incoming).minus(outgoing).toNumber();
    const dash=await value("SELECT get_owner_dashboard_overview($1,$2,current_date,current_date) r",[b,o]);
    assert.equal(dash.kpis.net_cash_flow,net);
    assert.equal(dash.cash_flow_bars[0].inflow,incoming);
    assert.equal(dash.cash_flow_bars[0].outflow,outgoing);
    const stmt=await value("SELECT get_financial_statements($1,current_date,current_date,$2) r",[b,o]);
    assert.equal(stmt.cash_flow.operating_in,incoming);
    assert.equal(stmt.cash_flow.operating_out,outgoing);
    assert.equal(statements(stmt).cashFlow.netChange,net);
    assert.equal(dash.kpis.total_balance,net);
  };
  await assert.rejects(checkout(payload({payments:[{method:"voucher",amount:100000}]})),{code:"P0001"});
  const debt=await checkout(payload({customer_id:customer,payments:[{method:"kasbon",amount:100000}]}));
  await flow(0,0);
  const ledger=await value("SELECT id r FROM ap_ar_ledgers WHERE reference_id=$1",[debt.order_id]);
  await run("SELECT pay_ar_installment($1,$2,$3,40000,$4)",[b,ledger,drawer,shift]);
  await flow(40000,0);
  await assert.rejects(requestVoid(debt.order_id),{code:"P0001",message:/cicilan/i});
  const req=await request(debt);
  await assert.rejects(approve(req),{code:"P0001",message:/cicilan/i});
  assert.equal(await value("SELECT status r FROM approval_requests WHERE id=$1",[req]),"pending");
  assert.equal(await value("SELECT current_debt r FROM customers WHERE id=$1",[customer]),"60000.00");
  assert.equal(await value("SELECT remaining_amount r FROM ap_ar_ledgers WHERE id=$1",[ledger]),"60000.00");
  const mixed=await checkout(payload({customer_id:customer,payments:[
    {method:"cash",amount:50000,financial_account_id:drawer},{method:"kasbon",amount:50000}]}));
  await flow(90000,0);
  await approve(await request(mixed));
  await flow(90000,50000);
  assert.equal(await value("SELECT current_debt r FROM customers WHERE id=$1",[customer]),"60000.00");
  check("kasbon, cicilan dan pembatalan pembayaran campuran");
  const supplier=await insert("INSERT INTO suppliers(business_id,name) VALUES($1,'Test')",[b]);
  const goods=await product();
  for(const type of ["credit","cash"]) {
    const po=await insert("INSERT INTO purchase_orders(business_id,outlet_id,supplier_id,po_number,payment_type,status) VALUES($1,$2,$3,$4,$5,'ordered')",[b,o,supplier,randomUUID(),type]);
    await run("INSERT INTO po_items(purchase_order_id,product_id,qty_ordered,unit_buy_price,subtotal) VALUES($1,$2,2,10000,20000)",[po,goods]);
    await run("SELECT receive_purchase_order($1,1000,$2)",[po,type==="cash"?drawer:null]);
    await flow(90000,type==="credit"?50000:71000);
  }
  check("PO tunai Rp21.000 sekali, PO kredit belum keluar kas");
  const ap=await value("SELECT id r FROM ap_ar_ledgers WHERE business_id=$1 AND ledger_type='ap_supplier'",[b]);
  await postFinance({action:"settle_apar",ledgerId:ap,financialAccountId:drawer,amount:21000});
  await flow(90000,92000);
  const bank=await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES($1,$2,'Bank','bank','1103')",[b,o]);
  await postFinance({action:"transfer",fromAccountId:drawer,toAccountId:bank,amount:1000});
  await flow(90000,92000);
  assert.equal(await value(`SELECT sum(amount)::int r FROM shift_cash_logs
    WHERE shift_id=$1 AND journal_line_id IS NOT NULL`,[shift]),43000);
  check("Laci mencatat PO tunai, pelunasan AP dan transfer satu kali");
  for (const account of [null,bank]) {
    await assert.rejects(checkout(payload({payments:[{method:"qris",amount:100000,financial_account_id:account}]})),
      /settlement QRIS|Pilih rekening pembayaran/);
  }
  await flow(90000,92000);
  check("QRIS tanpa rekening atau ke bank langsung ditolak atomik");
  const settlement=await insert("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code,mdr_rate_pct) VALUES($1,$2,'QR','qris_settlement','1104',1)",[b,o]);
  const qrLeg = (amount,ratePct,freeThrough=0,manual=true) => ({
    method:"qris",amount,financial_account_id:settlement,qris_mdr:{ratePct,freeThrough,manual},
  });
  const qrSale = leg => checkout(payload({payments:[leg]}));
  const pending = () => value("SELECT current_balance::float8 r FROM financial_accounts WHERE id=$1",[settlement]);
  for (const rate of [-1,51,0.701]) await assert.rejects(qrSale(qrLeg(100000,rate)),/tidak valid/);
  await assert.rejects(qrSale(qrLeg(100000,0.7,0,false)),/rekening berubah/);
  await assert.rejects(qrSale({...qrLeg(100000,1),surcharge_pct:1}),{code:"P0001"});
  await assert.rejects(qrSale({method:"qris",amount:101000,financial_account_id:settlement,surcharge_pct:1}),/tagihan pelanggan/);
  const automatic=await qrSale(qrLeg(100000,1,0,false));
  assert.equal(await pending(),99000);
  await approve(await request(automatic));
  assert.equal(await pending(),0);
  for (const [amount,limit,fee] of [[100000,100000,0],[100000,99999,700]]) {
    const tx=payload({payments:[qrLeg(amount,0.7,limit)]});
    const receipt=await checkout(tx);
    assert.equal((await checkout(tx)).order_id,receipt.order_id);
    assert.equal(await pending(),amount-fee);
    assert.equal(await value("SELECT total_mdr_fee::float8 r FROM order_financial_metrics WHERE order_id=$1",[receipt.order_id]),fee);
    const posted=code=>value(`SELECT coalesce(sum(l.debit),0)::float8 r FROM journal_lines l
      JOIN journal_entries j ON j.id=l.journal_entry_id
      WHERE j.reference_type='pos_order' AND j.reference_id=$1 AND l.account_code=$2`,[receipt.order_id,code]);
    assert.equal(await posted("6105"),fee);
    assert.equal(await posted("1104"),amount-fee);
    await flow(90000,92000);
    await approve(await request(receipt));
    assert.equal(await pending(),0);
    await flow(90000,92000);
  }
  check("MDR QRIS, ambang inklusif, idempotensi dan void");
  await checkout(payload({payments:[{method:"qris",amount:100000,financial_account_id:settlement}]}));
  await flow(90000,92000);
  await postFinance({action:"transfer",fromAccountId:settlement,toAccountId:bank,amount:99000});
  await flow(189000,92000);
  check("pelunasan PO, transfer internal dan pencairan QRIS setelah MDR");

  await run("UPDATE businesses SET costing_method='fifo' WHERE id=$1",[b]);
  const ingredient=await product();
  const variant=await insert("INSERT INTO product_variants(business_id,product_id,sku,variant_name,sell_price) VALUES($1,$2,'TEST','L',100000)",[b,ingredient]);
  await run("INSERT INTO inventory_balances(business_id,outlet_id,product_id,variant_id,qty_on_hand,avg_cost) VALUES($1,$2,$3,$4,3,16666.6667)",[b,o,ingredient,variant]);
  await run(`INSERT INTO inventory_batches(business_id,outlet_id,product_id,variant_id,batch_no,initial_qty,remaining_qty,unit_cost,received_at)
    VALUES($1,$2,$3,$4,'A',1,1,10000,now()-interval '1 day'),($1,$2,$3,$4,'B',2,2,20000,now())`,[b,o,ingredient,variant]);
  const layers=async()=> (await run("SELECT remaining_qty::int AS n FROM inventory_batches WHERE product_id=$1 ORDER BY batch_no",[ingredient])).map(r=>r.n);
  const units=()=>value("SELECT qty_on_hand::int r FROM inventory_balances WHERE product_id=$1 AND variant_id=$2",[ingredient,variant]);
  const cost=order=>value("SELECT total_cogs::int r FROM order_financial_metrics WHERE order_id=$1",[order.order_id]);
  const fifoPayload=()=>payload({items:[{product_id:ingredient,variant_id:variant,qty:2}],
    payments:[{method:"cash",amount:200000,financial_account_id:drawer}]});
  const first=await checkout(fifoPayload());
  assert.deepEqual(await layers(),[0,1]);
  assert.equal(await cost(first),30000);
  await approve(await request(first));
  assert.deepEqual(await layers(),[1,2]);
  assert.equal(await units(),3);

  const recipe=await product();
  await run("UPDATE products SET has_bom_recipe=true WHERE id=$1",[recipe]);
  await run("INSERT INTO recipes_bom(business_id,parent_product_id,component_product_id,component_variant_id,qty_required) VALUES($1,$2,$3,$4,2)",[b,recipe,ingredient,variant]);
  await assert.rejects(checkout(payload({items:[{product_id:recipe,qty:2}],
    payments:[{method:"cash",amount:200000,financial_account_id:drawer}]})),/Stok bahan tidak cukup/);
  assert.equal(await units(),3);
  const meal=await checkout(payload({items:[{product_id:recipe,qty:1}]}));
  assert.equal(await cost(meal),30000);
  await run("UPDATE recipes_bom SET qty_required=3 WHERE parent_product_id=$1",[recipe]);
  await approve(await request(meal));
  assert.deepEqual(await layers(),[1,2]);
  assert.equal(await units(),3);
  check("FIFO dua batch, varian dan resep yang berubah setelah transaksi");

  const same=fifoPayload();
  let waiting;
  await withUserDbContext(owner,async c=>{
    const {rows:[{r}]}=await c.query("SELECT process_pos_checkout($1) r",[same]);
    waiting=checkout({...same,is_offline_synced:true,local_created_at:new Date().toISOString()});
    await c.query("SELECT pg_sleep(0.12)");
    assert.equal(r.status,"completed");
  });
  const replay=await waiting;
  assert.equal(replay.idempotent_replay,true);
  assert.equal(await cost(replay),30000);
  assert.deepEqual(await layers(),[0,1]);
  assert.equal(await units(),1);
  await assert.rejects(checkout({...same,notes:"changed"}),{code:"P0001"});
  for(const sql of ["orders WHERE id=$1","order_payments WHERE order_id=$1",
                   "journal_entries WHERE reference_id=$1 AND reference_type='pos_order'",
                   "stock_movements WHERE reference_id=$1 AND movement_type='sale_out'"]){
    assert.equal(await value("SELECT count(*)::int r FROM "+sql,[replay.order_id]),1);
  }
  await approve(await request(replay,"write_off"));
  assert.deepEqual(await layers(),[0,1]);
  assert.equal(await units(),1);
  await flow(689000,592000);
  assert.equal(await value(`SELECT count(*)::int r FROM (
    SELECT journal_entry_id FROM journal_lines WHERE business_id=$1 GROUP BY journal_entry_id
    HAVING sum(debit)<>sum(credit)) t`,[b]),0);
  check("checkout tumpang tindih, retur barang rusak dan jurnal seimbang");
  await assert.rejects(checkout(fifoPayload()),/Stok produk tidak cukup/);
  const noFunds=fifoPayload();
  noFunds.items[0].qty=1;
  noFunds.payments[0].amount=1;
  await assert.rejects(checkout(noFunds),{code:"P0001",message:/kurang/i});
  assert.deepEqual(await layers(),[0,1]);
  assert.equal(await units(),1);
  assert.equal(await value("SELECT count(*)::int r FROM orders WHERE idempotency_key=$1",[noFunds.idempotency_key]),0);
  check("rollback checkout gagal tidak mengubah stok atau batch");

  const sibling=await insert("INSERT INTO outlets(business_id,name,code) VALUES($1,'Y','Y')",[b]);
  const postJournal=async (day,outlet,dr,cr,amount)=>{
    const journal=await insert("INSERT INTO journal_entries(business_id,outlet_id,entry_date,reference_type,description) VALUES($1,$2,current_date+$3::int,'manual','Test')",[b,outlet,day]);
    await run("INSERT INTO journal_lines(business_id,journal_entry_id,account_code,debit,credit) VALUES($1,$2,$3,$5,0),($1,$2,$4,0,$5)",[b,journal,dr,cr,amount]);
  };
  await postJournal(-1,o,"1101","3101",20000);
  await postJournal(-1,o,"1301","1101",3500);
  await postJournal(-1,sibling,"1103","3101",1000);
  await flow(689000,592000);
  const period=async outlet=>value("SELECT get_owner_dashboard_overview($1,$2,current_date-1,current_date) r",[b,outlet]);
  assert.equal((await period(o)).kpis.net_cash_flow,113500);
  assert.equal((await period(sibling)).kpis.net_cash_flow,1000);
  assert.equal((await period(null)).kpis.net_cash_flow,114500);
  const prior=await value("SELECT get_financial_statements($1,current_date-1,current_date-1,$2) r",[b,o]);
  assert.deepEqual(statements(prior).cashFlow,{operatingIn:0,operatingOut:0,netOperating:0,
    netInvesting:-3500,netFinancing:20000,netChange:16500});
  check("batas periode, investasi, modal dan konsolidasi antar cabang");
  await checkout(payload({payments:[
    {method:"cash",amount:66667,financial_account_id:drawer},qrLeg(33333,0.7,30000),
  ]}));
  assert.equal(await pending(),33099.67);
  await flow(755667,592000);
  const payout={action:"transfer",fromAccountId:settlement,toAccountId:bank,amount:33099.67};
  await postFinance(payout);
  assert.equal(await pending(),0);
  await flow(788766.67,592000);
  await assert.rejects(postFinance(payout),{code:"P0001",message:/melebihi saldo QRIS/});
  await flow(788766.67,592000);
  check("MDR hanya pada bagian QRIS, pencairan bersih sekali ke bank dan penolakan saldo kurang");
  const sale=await checkout(payload({items:[{product_id:ingredient,variant_id:variant,qty:1}]}));
  return sale.order_id;
}
