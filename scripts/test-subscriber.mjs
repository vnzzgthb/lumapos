import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import ts from "typescript";

export async function testSubscriber({ cfg, db, request, admin, owner, login, account }) {
  await db.query(readFileSync("db/init/34-subscriber-email.sql", "utf8"));
  const api = "/api/superadmin/email", pref = "/api/owner/email";
  const view = () => request(api, admin);
  const enable = enabled => request(pref, login, { enabled, license_id: randomUUID() });
  const submit = (data, status = 200) => request(api,admin,{ confirmPassword:cfg.PLATFORM_ADMIN_PASSWORD,...data },null,status);
  const draft = { id:randomUUID(), action:"send", subject:"Paket <hemat>", message:"Gunakan kode <b>HEMAT</b>.", audience:"soon", count:1 };
  await request(api,login,null,null,403);
  await request(api,owner,draft,null,403);
  await request(pref,owner,{enabled:true},null,403);
  assert.equal((await request(pref,login)).enabled,false);
  assert.equal((await view()).counts.active,0);
  assert.equal((await enable(true)).enabled,true);
  assert.deepEqual((await view()).counts,{active:1,soon:1});
  await submit({...draft,subject:"Test\r\nBcc: me@example.invalid"},400);
  await submit({...draft,confirmPassword:""},403);
  await submit({...draft,count:2},409);
  assert.equal((await view()).campaigns.length,0);
  await submit({...draft,action:"test",to:"other@example.invalid"});
  const test=JSON.parse(readFileSync(cfg.TEST_MAIL_FILE,"utf8").trim().split("\n").at(-1));
  assert.deepEqual(test.to,["pengelola@example.invalid"]);
  assert(test.subject.startsWith("[Uji]") && !test.text.includes("/unsubscribe"));
  await Promise.all([submit(draft),submit(draft)]);
  await submit({...draft,id:randomUUID()},409);
  assert.equal((await view()).campaigns.length,1);
  assert.equal((await view()).campaigns[0].total,1);

  const client=new pg.Pool({connectionString:cfg.PLATFORM_DATABASE_URL,max:2});
  const sent=[], attempts=[];
  const outbox={};
  const deps={
    "@/lib/db/pool":{platformQuery:(...args)=>client.query(...args)},
    "./billing":{dateWIB:value=>String(value)},
    "./snap":{snapConfig:()=>null},
  };
  const fake=async(url,opts)=>{
    assert.equal(url,"https://api.resend.com/emails");
    const letter=JSON.parse(opts.body);
    const key=opts.headers["Idempotency-Key"];
    attempts.push(key);
    if(attempts.length===1) throw Error("Transient provider failure");
    sent.push(letter);
    return Response.json({id:"fake"});
  };
  new Function("exports","require","process","fetch",ts.transpileModule(
    readFileSync("src/lib/platform/mail.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}
  ).outputText)(outbox,k=>deps[k],{env:cfg},fake);
  const drain=()=>Promise.all([outbox.sendSubscriberJobs(),outbox.sendSubscriberJobs()]);
  try {
    await drain();
    assert.equal(attempts.length,1);
    await db.query("UPDATE platform_email_jobs SET retry_at=now() WHERE campaign_id=$1",[draft.id]);
    await drain();
    assert.equal(attempts.length,2);
    assert(attempts[0] && attempts[0]===attempts[1]);
    assert.equal(sent.length,1);
    assert.deepEqual(sent[0].to,[account.email]);
    assert(sent[0].html.includes("&lt;b&gt;HEMAT") && !sent[0].html.includes("<b>HEMAT"));
    const token=sent[0].text.split("/unsubscribe#")[1].split("\n")[0];
    assert(sent[0].html.includes("/unsubscribe#"+token));
    assert.equal((await view()).campaigns[0].accepted,1);
    await submit({...draft,id:randomUUID(),subject:"Persetujuan dicabut"});
    await request("/api/unsubscribe","",{token});
    assert.equal((await request(pref,login)).enabled,false);
    await enable(true);
    await request("/api/unsubscribe","",{token});
    assert.equal((await request(pref,login)).enabled,true);
    await drain();
    assert.equal((await view()).campaigns[0].skipped,1);
    const cancel=randomUUID();
    await submit({...draft,id:cancel,subject:"Batal kirim"});
    await submit({action:"cancel",id:cancel});
    await submit({...draft,id:randomUUID(),subject:"Lisensi berubah"});
    await db.query("UPDATE platform_owner_whitelist SET status='suspended' WHERE id=$1",[account.id]);
    await drain();
    assert.equal(sent.length,1);
    assert.equal((await view()).counts.active,0);
    await db.query("UPDATE platform_owner_whitelist SET status='active' WHERE id=$1",[account.id]);
    await enable(false);
    console.log("OK Promo opt-in, otorisasi, uji internal, deduplikasi, retry, pembatalan, token lama dan lisensi ditangguhkan");
    const password = randomUUID();
    const manual=await request("/api/superadmin/tenants",admin,{
      username:"manual@example.invalid",fullName:"Uji manual",password,durationDays:15,
    },null,201);
    const {rows:[bill]}=await db.query(`INSERT INTO platform_invoices(license_id,amount,days,due_at,issued_by,plan_name)
      SELECT id,25000,15,expires_at,'fixture',plan_name FROM platform_owner_whitelist WHERE id=$1 RETURNING id`,[account.id]);
    const pay={action:"pay",id:account.id,invoiceId:bill.id,amount:25000,verified:true,reference:"RENEW35C",version:account.version};
    await request("/api/superadmin/billing",admin,pay);
    await request("/api/superadmin/billing",admin,pay);
    await drain();
    assert(manual.id && sent.length===3);
    assert(sent.some(m=>m.to[0]==="manual@example.invalid" && m.subject.includes("sudah dibuat")));
    assert(sent.some(m=>m.to[0]===account.email && m.subject.includes("Perpanjangan")));
    assert(!JSON.stringify(sent).includes(password));
    const sandbox = await db.query(`SELECT id FROM platform_invoices WHERE license_id=$1 AND closed_by='midtrans:sandbox' LIMIT 1`,[account.id]);
    await outbox.queueAccountMail(client,account.id,sandbox.rows[0].id);
    await drain();
    assert(sent[3].subject.includes("Sandbox") && sent[3].text.includes("Tidak ada dana riil"));
    console.log("OK Sandi tidak dikirim, konfirmasi berulang tidak menggandakan email, simulasi ditandai");
  } finally {
    await client.end();
  }
}
