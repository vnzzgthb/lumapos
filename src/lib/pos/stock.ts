import Decimal from "decimal.js";
import type { PosCatalogItem } from "@/lib/demoData";
import type { CartItem } from "@/stores/usePosCartStore";

export type StockLine = Pick<CartItem, "productId" | "variantId" | "conversionFactor" | "qty">;
type Selection = Omit<StockLine, "qty">;
const key = (line: Selection) => line.productId + ":" + (line.variantId ?? "");

export function stockWindow(catalog: PosCatalogItem[], reserved: StockLine[]) {
  const products = new Map(catalog.map(p => [p.id, p]));
  function remaining(line: Selection, cart: StockLine[]) {
    const p = products.get(line.productId);
    if (!p) return new Decimal(-1);
    if (!p.trackInventory) return new Decimal(Infinity);
    const qty = line.variantId ? p.variants?.find(v => v.id === line.variantId)?.qtyOnHand
      : p.variants?.length ? 0 : p.qtyOnHand;
    let left = new Decimal(qty ?? 0);
    const id = key(line);
    for (const lines of [reserved, cart]) {
      for (const item of lines) {
        if (key(item) === id) {
          left = left.minus(new Decimal(item.qty).times(item.conversionFactor ?? 1).toDecimalPlaces(4));
        }
      }
    }
    return left;
  }
  function fits(line: Selection, cart: StockLine[]) {
    const need = new Decimal(line.conversionFactor ?? 1);
    return need.gt(0) && remaining(line, cart).gte(need);
  }
  function soldOut(p: PosCatalogItem, cart: StockLine[]) {
    if (p.variants?.length) return !p.variants.some(v => fits({ productId: p.id, variantId: v.id }, cart));
    return !fits({ productId: p.id }, cart) &&
      !p.uomConversions?.some(u => fits({ productId: p.id, conversionFactor: u.conversionFactor }, cart));
  }
  return { fits, soldOut, remaining };
}
