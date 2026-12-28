import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import Decimal from "decimal.js";

function printer(usb, bluetooth) {
  const source = readFileSync("src/lib/pos/escposBluetooth.ts", "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const api = {};
  new Function("exports","require","navigator",js)(api, id => id === "decimal.js" ? Decimal :
    {formatIDR: n => "Rp " + n.toLocaleString("id-ID")}, {usb,bluetooth});
  return api;
}
const receipt = {
  outletName: "Toko\x1bp\x00\x19\xfa", invoice:"INV-123", cashierName:"A", orderType:"retail",
  payLabel:"Tunai", items:[{name:"Teh",qty:2,unitPrice:5000,itemDiscountPct:0}],
  grossAmount:10000,discountAmount:0,serviceChargeAmount:0,taxAmount:0,roundingAmount:0,
  netAmount:10000,paidAmount:12000,changeAmount:2000,
};

test("58 dan 80 mm menjaga total, tidak membuka laci saat cetak ulang", () => {
  const api=printer();
  for(const [width,columns] of [[58,32],[80,48]]){
    const text=api.buildThermalTextLines(receipt,width);
    assert.equal(text.find(line=>line.startsWith("TOTAL")).length,columns);
    assert.match(text.join("\n"),/TOTAL +Rp 10.000/);
    assert.ok(text.every(line=>line.length<=columns));
    assert.equal(Buffer.from(api.receiptBytes(receipt,width)).includes(Buffer.from([27,112])),false);
  }
  assert.deepEqual([...api.drawerBytes()],[27,112,0,25,250]);
});

test("USB memilih antarmuka printer dan endpoint bulk OUT, menutup koneksi jika gagal", async () => {
  const calls=[];
  const usb={requestDevice:async ({filters})=>{
    assert.deepEqual(filters,[{classCode:7}]);
    return {
      open:async()=>calls.push("open"), selectConfiguration:async n=>calls.push(n),
      configurations:[{configurationValue:2,interfaces:[
        {interfaceNumber:1,alternates:[{interfaceClass:255,endpoints:[{direction:"out",type:"bulk",endpointNumber:1}]}]},
        {interfaceNumber:3,alternates:[{interfaceClass:7,alternateSetting:0,endpoints:[
          {direction:"in",type:"bulk",endpointNumber:4},{direction:"out",type:"bulk",endpointNumber:5}]}]},
      ]}],
      claimInterface:async n=>calls.push(n),releaseInterface:async n=>calls.push("release"+n),
      transferOut:async(n,b)=>{calls.push(n);return {status:"ok",bytesWritten:b.length-1};},
      close:async()=>calls.push("close"),
    };
  }};
  await assert.rejects(printer(usb).sendUsb(new Uint8Array([1,2,3])),/tidak lengkap/);
  assert.deepEqual(calls,["open",2,3,5,"release3","close"]);
  await assert.rejects(printer().sendUsb(new Uint8Array()),/USB/);
});

test("Bluetooth membagi paket dan memutuskan koneksi setelah pengiriman",async()=>{
  const sent=[];
  const char={properties:{write:true},writeValue:async b=>sent.push(b.length)};
  const gatt={connected:true,connect:async()=>({getPrimaryServices:async()=>[{getCharacteristics:async()=>[char]}]}),
    disconnect:()=>{gatt.connected=false;}};
  await printer(null,{requestDevice:async()=>({gatt})}).sendBluetooth(new Uint8Array(42));
  assert.deepEqual(sent,[20,20,2]);
  assert.equal(gatt.connected,false);
});
