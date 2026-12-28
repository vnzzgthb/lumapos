// QRIS MPM, printable ASCII subset. Lengths must refer to fields, never substrings
// of merchant identifiers. The CRC checks transmission integrity, not ownership.
type Field = { tag: string; value: string };
export type NativeQris = { payload: string; accountId: string; revision: string };
export type QrisDisplay = { code: string; merchant: string; city: string; amount: number };
export const MAX_QRIS = 10_000_000;

function reject(message: string): never {
  throw new Error(message);
}

function parse(input: string): Field[] {
  const fields: Field[] = [];
  const tags = new Set<string>();
  for (let at = 0; at < input.length; ) {
    const header = input.slice(at, at + 4);
    if (!/^\d{4}$/.test(header)) reject("Struktur QRIS tidak lengkap.");
    const tag = header.slice(0, 2),
      length = Number(header.slice(2));
    at += 4;
    if (!length || at + length > input.length || tags.has(tag))
      reject("Panjang data atau tag QRIS tidak valid.");
    tags.add(tag);
    fields.push({ tag, value: input.slice(at, at + length) });
    at += length;
  }
  return fields;
}

function field(fields: Field[], tag: string) {
  return fields.find((f) => f.tag === tag)?.value ?? "";
}

function checksum(text: string) {
  let crc = 0xffff;
  for (const char of text) {
    crc ^= char.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function readStatic(payload: string) {
  if (typeof payload !== "string" || !/^[ -~]{40,512}$/.test(payload)) reject("Format QRIS tidak didukung.");
  const fields = parse(payload);
  const end = fields.at(-1);
  if (
    fields[0]?.tag !== "00" ||
    field(fields, "00") !== "01" ||
    end?.tag !== "63" ||
    end.value !== checksum(payload.slice(0, -4))
  )
    reject("QRIS rusak atau checksum tidak cocok. Gunakan gambar asli.");
  if (field(fields, "01") !== "11" || fields.some((f) => ["54", "55", "56", "57"].includes(f.tag)))
    reject("Gunakan QRIS statis tanpa nominal, tip atau biaya tambahan.");
  const merchant = field(fields, "59").trim(),
    city = field(fields, "60").trim();
  if (
    field(fields, "53") !== "360" ||
    field(fields, "58") !== "ID" ||
    !/^\d{4}$/.test(field(fields, "52")) ||
    !merchant ||
    merchant.length > 25 ||
    !city ||
    city.length > 15
  )
    reject("Identitas merchant atau mata uang QRIS tidak valid.");
  const identity = parse(field(fields, "51"));
  const nmid = field(identity, "02");
  if (field(identity, "00") !== "ID.CO.QRIS.WWW" || !/^ID\d{13}$/.test(nmid))
    reject("Identitas nasional QRIS tidak dikenali.");
  const issuers = fields.filter((f) => f.tag >= "26" && f.tag < "51");
  if (
    !issuers.length ||
    issuers.some((f) => {
      const info = parse(f.value);
      return !field(info, "00") || !field(info, "01");
    })
  )
    reject("Identitas penyedia QRIS tidak lengkap.");
  return { fields, merchant, city, nmid };
}

export function inspectQris(payload: string) {
  const { merchant, city, nmid } = readStatic(payload);
  return { merchant, city, nmid };
}

export function convertQris(payload: string, amount: number): QrisDisplay {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_QRIS)
    reject("Nominal harus berupa rupiah bulat dari Rp1 sampai Rp10.000.000.");
  const { fields, merchant, city } = readStatic(payload);
  const encode = (tag: string, value: string) => tag + String(value.length).padStart(2, "0") + value;
  const body =
    fields
      .slice(0, -1)
      .map(
        ({ tag, value }) =>
          encode(tag, tag === "01" ? "12" : value) + (tag === "53" ? encode("54", String(amount)) : ""),
      )
      .join("") + "6304";
  if (body.length + 4 > 512) reject("Data QRIS terlalu panjang untuk nominal ini.");
  return { code: body + checksum(body), merchant, city, amount };
}
