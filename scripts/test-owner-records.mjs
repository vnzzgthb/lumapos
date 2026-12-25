import assert from "node:assert/strict";

export async function checkOwnerRecords({admin,clerk,query,scalar,send,records,modules,check,b,a,z,p,draw,transfer,financeRoute}) {
  const owner=admin.userId;
  const run=(sql,args)=>query(owner,sql,args);
  const value=(sql,args)=>scalar(owner,sql,args);
  const session={...admin};
  modules["@/lib/api/routeHelpers"].requireRole=async roles=>{
    assert.ok(roles.includes("owner"));
    return {session};
  };
  const change=(kind,id,restore=false,outletId=a)=>send(records.POST,{kind,id,restore,outletId,reason:"Uji arsip"});
  const archive=async ()=>(await (await records.GET(new Request("http://localhost/?outletId="+a))).json()).data;
  const stock=()=>value("SELECT sum(qty_on_hand) r FROM inventory_balances WHERE product_id=$1",[p]);
  const before=await stock();
  await assert.rejects(scalar(clerk,"SELECT change_owner_record($1,'product',$2,false,'Uji') r",[b,p]),/Admin Utama/);
  await change("product",p);
  assert.equal(await stock(),before);
  assert.equal(await value("SELECT is_active r FROM products WHERE id=$1",[p]),false);
  await change("product",p,true);
  assert.equal(await value("SELECT count(*)::int r FROM audit_logs WHERE entity_id=$1 AND action IN ('ARCHIVE_PRODUCT','RESTORE_PRODUCT')",[p]),2);
  const category=await value("INSERT INTO categories(business_id,name) VALUES($1,'Test') RETURNING id r",[b]);
  await run("UPDATE products SET category_id=$2 WHERE id=$1",[p,category]);
  await assert.rejects(change("category",category),/Pindahkan/);
  await run("UPDATE products SET category_id=NULL WHERE id=$1",[p]);
  await change("category",category);
  await change("category",category,true);
  check("arsip produk tidak mengubah stok, kategori terpakai dilindungi, audit pemulihan");

  const customer=await value("INSERT INTO customers(business_id,name,phone_wa,points_balance) VALUES($1,'Uji','62111',2) RETURNING id r",[b]);
  await assert.rejects(change("customer",customer),/poin/);
  await run("UPDATE customers SET points_balance=0 WHERE id=$1",[customer]);
  await change("customer",customer);
  assert.ok((await archive()).some(r=>r.id===customer));
  await change("customer",customer,true);
  const voucher=await value(`INSERT INTO vouchers(business_id,code,name,discount_type,discount_value,ends_at)
    VALUES($1,'TEST6','Test','fixed_amount',100,now()+interval '1 day') RETURNING id r`,[b]);
  await change("voucher",voucher);
  await change("voucher",voucher,true);
  assert.equal(await value("SELECT is_active r FROM vouchers WHERE id=$1",[voucher]),false);
  check("arsip pelanggan melindungi poin, kupon dipulihkan nonaktif");

  const newSupplier=await value("INSERT INTO suppliers(business_id,name) VALUES($1,'New') RETURNING id r",[b]);
  const po=await value("INSERT INTO purchase_orders(business_id,outlet_id,supplier_id,po_number) VALUES($1,$2,$3,'TEST6') RETURNING id r",[b,a,newSupplier]);
  await assert.rejects(change("supplier",newSupplier),/PO aktif/);
  await assert.rejects(change("purchase_order",po,false,z),/tidak tersedia/);
  await change("purchase_order",po);
  await assert.rejects(change("purchase_order",po),/tidak tersedia/);
  await change("supplier",newSupplier);
  await change("supplier",newSupplier,true);
  const draft=await value("INSERT INTO stock_transfers(business_id,from_outlet_id,to_outlet_id,transfer_number) VALUES($1,$2,$3,'DRAFT') RETURNING id r",[b,a,z]);
  await change("transfer",draft);
  await assert.rejects(change("transfer",transfer.id),/tidak tersedia/);
  assert.equal(await stock(),before);
  check("pembatalan PO dan draf transfer tanpa mutasi, transfer diterima tetap final");

  const bank=await value("INSERT INTO financial_accounts(business_id,outlet_id,name,account_type,coa_code) VALUES($1,$2,'Uji','bank','1103') RETURNING id r",[b,a]);
  await assert.rejects(change("account",bank),{message:/Masuk ulang/});
  session.sessionId=await value("INSERT INTO active_sessions(business_id,user_id,device_fingerprint) VALUES($1,$2,'test') RETURNING id r",[b,owner]);
  await assert.rejects(change("account",draw),/bersaldo/);
  await change("account",bank);
  const data=(await (await financeRoute.GET(new Request("http://localhost/?outletId="+a))).json()).data;
  assert.ok(!data.accounts.some(row=>row.id===bank));
  await change("account",bank,true);
  check("arsip rekening memerlukan sesi baru dan saldo nol, daftar keuangan sesuai");
}
