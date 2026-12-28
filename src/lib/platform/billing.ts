export interface Statement {
  number: number;
  status: "paid" | "open" | "void";
  days: number;
  amount: number;
  due_at: string;
  plan_name: string | null;
  closed_at: string | null;
  renewed_until: string | null;
}
export function invoiceNumber(number: string | number) {
  return "LP-" + String(number).padStart(6, "0");
}
const formatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short",
});
export function dateWIB(value: string | number) {
  return formatter.format(new Date(value)) + " WIB";
}
