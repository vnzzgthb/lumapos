export const KDS_ORDER_TYPES = ["dine_in", "takeaway", "ojol", "delivery"] as const;

export function isKdsOrderType(orderType: string | null | undefined): boolean {
  return (KDS_ORDER_TYPES as readonly string[]).includes(orderType ?? "");
}

export function isKdsItemVisible(
  orderType: string | null | undefined,
  kitchenStation: string | null | undefined
): boolean {
  if (!isKdsOrderType(orderType)) return false;
  return (kitchenStation ?? "").trim().toLowerCase() !== "none";
}
