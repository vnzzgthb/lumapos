export const channels = ["menu", "shopee", "tokopedia", "gofood", "grabfood", "shopeefood"] as const;
export type Channel = (typeof channels)[number];
export type Product = { id: string; name: string; price: number; available: boolean };
export type Menu = { shop: string; label: string; products: Product[] };
export type Ticket = {
  id: string;
  channel: Channel;
  label: string;
  external_id: string;
  state: string;
  created_at: string;
  items: { product_id: string; variant_id: string | null; name: string; price: number; qty: number }[];
  invoice_number?: string;
  total: number;
};
export type Inbox = {
  tickets: Ticket[];
  accounts: { id: string; name: string; account_type: string }[];
  links: { id: string; channel: Channel; label: string }[];
  shift: string | null;
};
export const channelNames: Record<Channel, string> = {
  menu: "Menu QR",
  shopee: "Shopee",
  tokopedia: "Tokopedia",
  gofood: "GoFood",
  grabfood: "GrabFood",
  shopeefood: "ShopeeFood",
};
export const fail = (message: string): never => {
  throw { code: "P0001", message };
};
