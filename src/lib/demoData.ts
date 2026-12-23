export const DEMO_OWNER_OVERVIEW = {
  kpis: {
    total_balance: 24580500,
    total_balance_delta: 12.5,
    net_sales: 8925400,
    net_sales_delta: 8.1,
    total_cost_opex: 4320200,
    opex_delta: -6.4,
    net_profit: 4605200,
    net_profit_delta: 10.2,
    net_cash_flow: 4605200,
    cash_flow_delta: 10.2,
  },
  balance_series: [
    { label: "12 Des", revenue: 11200000, gross_profit: 6400000 },
    { label: "13 Des", revenue: 15800000, gross_profit: 9200000 },
    { label: "14 Des", revenue: 17900000, gross_profit: 10400000 },
    { label: "15 Des", revenue: 14600000, gross_profit: 8500000 },
    { label: "16 Des", revenue: 18320000, gross_profit: 11100000 },
    { label: "17 Des", revenue: 21400000, gross_profit: 13000000 },
    { label: "18 Des", revenue: 24580500, gross_profit: 15200000 },
  ],
  category_breakdown: [
    { name: "Bahan Baku", amount: 1620500, pct: 37.5, color: "#7C5CBF" },
    { name: "Sewa & Utilitas", amount: 1120300, pct: 25.9, color: "#C8A8E9" },
    { name: "Gaji & Komisi", amount: 780400, pct: 18.1, color: "#C3C7F4" },
    { name: "Kemasan & F&B", amount: 560000, pct: 13.0, color: "#E3AADD" },
    { name: "MDR & Lainnya", amount: 239000, pct: 5.5, color: "#F6BCBA" },
  ],
  recent_transactions: [
    { id: "1", title: "INV-CBG1-0482 (Dine-In)", date: "Baru saja • Kasir Rina", amount: 128000, direction: "in" as const, tag: "QRIS" },
    { id: "2", title: "Petty Cash: Beli Es Batu", date: "14 menit lalu • Cabang Pusat", amount: 35000, direction: "out" as const, tag: "OPEX" },
    { id: "3", title: "INV-CBG1-0481 (Grosir)", date: "28 menit lalu • Kasir Rina", amount: 850000, direction: "in" as const, tag: "Transfer" },
    { id: "4", title: "Potongan MDR QRIS 0.7%", date: "42 menit lalu • Otomatis", amount: 14200, direction: "out" as const, tag: "MDR" },
    { id: "5", title: "INV-CBG2-0194 (Jasa Servis)", date: "1 jam lalu • Cabang Timur", amount: 245000, direction: "in" as const, tag: "Tunai" },
  ],
  financial_accounts: [
    { id: "acc-1", name: "BCA Operasional UMKM", type: "Rekening Bank", number: "•••• •••• •••• 4242", balance: 18420500, holder: "Pemilik Usaha", exp: "Aktif" },
    { id: "acc-2", name: "Settlement QRIS & Ojol", type: "Piutang Cair", number: "MDR 0.7% • T+1", balance: 3960000, holder: "Otomatis", exp: "Harian" },
    { id: "acc-3", name: "Kas Laci Cabang Pusat", type: "Kas Tunai", number: "Shift #04 Aktif", balance: 2200000, holder: "Kasir Rina", exp: "Live" },
  ],
  top_products: [
    { id: "p-1", name: "Iced Matcha Oat Latte", sub: "142 Cup terjual", value: 4544000, delta: 12.4, badgeColor: "#C8A8E9" },
    { id: "p-2", name: "Butter Croissant Artisan", sub: "98 Pcs terjual", value: 2352000, delta: 8.2, badgeColor: "#E3AADD" },
    { id: "p-3", name: "Kopi Susu Gula Aren", sub: "116 Cup terjual", value: 2552000, delta: 5.1, badgeColor: "#C3C7F4" },
    { id: "p-4", name: "Paket Servis Berkala", sub: "19 Order jasa", value: 1900000, delta: 3.4, badgeColor: "#F6BCBA" },
  ],
  low_stock: [
    { id: "s-1", name: "Susu Oat Barista 1L", sub: "Sisa 3 L (Min: 10 L)", value: 3, delta: -70, badgeColor: "#F6BCBA" },
    { id: "s-2", name: "Bubuk Matcha Ceremonial", sub: "Sisa 180 gr (Min: 500 gr)", value: 180, delta: -64, badgeColor: "#F2DDDC" },
    { id: "s-3", name: "Cup PET 16oz + Lid", sub: "Sisa 45 Pcs (Min: 100)", value: 45, delta: -55, badgeColor: "#E3AADD" },
    { id: "s-4", name: "Biji Kopi Arabika Gayo", sub: "Exp H-12 • 1.2 Kg", value: 1.2, delta: -30, badgeColor: "#C3C7F4" },
  ],
  cash_flow_bars: [
    { day: "12 Des", inflow: 2400000, outflow: -850000 },
    { day: "13 Des", inflow: 1950000, outflow: -1120000 },
    { day: "14 Des", inflow: 3250000, outflow: -640000 },
    { day: "15 Des", inflow: 2100000, outflow: -1850000 },
    { day: "16 Des", inflow: 3650000, outflow: -920000 },
    { day: "17 Des", inflow: 2880000, outflow: -580000 },
    { day: "18 Des", inflow: 3920000, outflow: -1100000 },
  ],
};

export interface PosCatalogItem {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  productType: "single" | "variant" | "service" | "bundle";
  sellPrice: number;
  ojolPrice: number;
  qtyOnHand: number;
  reorderPoint: number;
  trackInventory: boolean;
  accentBg: string;
  imageUrl?: string;
  tierHint?: string;
  priceTiers?: {
    variantId?: string | null;
    minQty: number;
    maxQty?: number | null;
    tierPrice: number;
  }[];
  variants?: {
    id: string;
    sku: string;
    barcode?: string | null;
    variantName: string;
    sellPrice: number;
    ojolPrice?: number;
    qtyOnHand: number;
  }[];
  uomConversions?: {
    unitId: string;
    unitShort: string;
    conversionFactor: number;
    sellPrice: number;
    explicitSellPrice?: number | null;
  }[];
}

export const DEMO_POS_CATALOG: PosCatalogItem[] = [
  { id: "prod-1", sku: "FNB-001", barcode: "8991001001", name: "Iced Matcha Oat Latte", category: "Minuman", productType: "variant", sellPrice: 32000, ojolPrice: 38000, qtyOnHand: 28, reorderPoint: 8, trackInventory: true, accentBg: "#F4E7F8" },
  { id: "prod-2", sku: "FNB-002", barcode: "8991001002", name: "Kopi Susu Gula Aren", category: "Minuman", productType: "single", sellPrice: 22000, ojolPrice: 26000, qtyOnHand: 42, reorderPoint: 10, trackInventory: true, accentBg: "#C3C7F4" },
  { id: "prod-3", sku: "FNB-003", barcode: "8991001003", name: "Butter Croissant Artisan", category: "Makanan", productType: "single", sellPrice: 24000, ojolPrice: 28000, qtyOnHand: 4, reorderPoint: 6, trackInventory: true, accentBg: "#F2DDDC" },
  { id: "prod-4", sku: "FNB-004", barcode: "8991001004", name: "Strawberry Cloud Frappe", category: "Minuman", productType: "single", sellPrice: 29000, ojolPrice: 34000, qtyOnHand: 19, reorderPoint: 5, trackInventory: true, accentBg: "#F6BCBA" },
  { id: "prod-5", sku: "RTL-005", barcode: "8991001005", name: "Air Mineral 600ml", category: "Grosir", productType: "single", sellPrice: 5000, ojolPrice: 6000, qtyOnHand: 120, reorderPoint: 24, trackInventory: true, accentBg: "#C3C7F4", tierHint: "6+ Rp4.000" },
  { id: "prod-6", sku: "SRV-006", barcode: "8991001006", name: "Jasa Laundry Express 3kg", category: "Jasa", productType: "service", sellPrice: 45000, ojolPrice: 45000, qtyOnHand: 999, reorderPoint: 0, trackInventory: false, accentBg: "#E3AADD" },
  { id: "prod-7", sku: "FNB-007", barcode: "8991001007", name: "Truffle Fries Sharing", category: "Makanan", productType: "single", sellPrice: 28000, ojolPrice: 33000, qtyOnHand: 0, reorderPoint: 5, trackInventory: true, accentBg: "#F2DDDC" },
  { id: "prod-8", sku: "BND-008", barcode: "8991001008", name: "Hampers Pastel Gift Box", category: "Grosir", productType: "bundle", sellPrice: 115000, ojolPrice: 129000, qtyOnHand: 11, reorderPoint: 3, trackInventory: true, accentBg: "#C8A8E9" },
];
