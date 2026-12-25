import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createScopedStorage } from "@/lib/storage/tenantStorage";

export type RfmSegment = "vip" | "loyal" | "potential" | "new" | "at_risk";
export type StaffRole = "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";

export interface CrmCustomer {
  id: string;
  name: string;
  phoneWa: string;
  pointsBalance: number;
  creditEnabled: boolean;
  creditLimit: number;
  currentDebt: number;
  totalSpent: number;
  visitCount: number;
  lastVisit: string;
  rfmSegment: RfmSegment;
}

export interface PromoVoucher {
  id: string;
  code: string;
  name: string;
  discountType: "percentage" | "fixed_amount";
  discountValue: number;
  minOrder: number;
  usageCount: number;
  usageLimit: number;
  endsAt: string;
  isActive: boolean;
}

export interface OutletConfig {
  id: string;
  code: string;
  name: string;
  address: string;
  taxRate: number;
  taxInclusive: boolean;
  serviceChargeRate: number;
  geofenceEnabled: boolean;
  geofenceRadiusM: number;
  enabledModes: string[];
  isActive: boolean;
}

export interface StaffMember {
  id: string;
  fullName: string;
  username?: string;
  email: string;
  loginPin?: string;
  hasPin?: boolean;
  lastLoginAt?: string;
  activeSessionCount?: number;
  role: StaffRole;
  outletName: string;
  maxDiscountPct: number;
  baseSalary: number;
  accruedCommission: number;
  deductions: number;
  shiftsThisMonth: number;
  lastSelfieCheckin: string;
  isActive: boolean;
}

export interface StaffInvitation {
  id: string;
  email: string;
  role: StaffRole;
  outletName: string;
  maxDiscountPct: number;
  status: "pending" | "accepted" | "revoked";
  invitedAt: string;
}

export interface ApprovalRequestItem {
  id: string;
  requestType: "void_order" | "refund_order" | "high_discount" | "stock_opname" | "price_override"
    | "delete_table" | "clear_table" | "cancel_job" | "delete_held_order" | "shift_cash";
  referenceCode: string;
  outletName: string;
  requestedBy: string;
  amount: number;
  disposition?: "restock" | "write_off";
  reason: string;
  status: "pending" | "approved" | "rejected" | "expired";
  createdAt: string;
}

export interface ActiveDeviceSession {
  id: string;
  userName: string;
  role: StaffRole;
  outletName: string;
  deviceName: string;
  ipAddress: string;
  lastActive: string;
  isTrusted: boolean;
  isRevoked: boolean;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityName: string;
  entityId: string;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  ipAddress: string;
  createdAt: string;
}

export interface CartCancellationEntry {
  id: string;
  cashierName: string;
  outletName: string;
  cancelType: "item_removed" | "qty_decreased" | "cart_cleared";
  productName: string;
  cancelledQty: number;
  cancelledValue: number;
  createdAt: string;
}

export interface KdsTicket {
  id: string;
  invoiceNumber: string;
  tableOrChannel: string;
  station: "Bar" | "Dapur";
  items: { name: string; qty: number; notes?: string }[];
  status: "queued" | "preparing" | "ready" | "served";
  minutesAgo: number;
}

interface AdminState {
  customers: CrmCustomer[];
  vouchers: PromoVoucher[];
  outlets: OutletConfig[];
  staffMembers: StaffMember[];
  invitations: StaffInvitation[];
  approvals: ApprovalRequestItem[];
  activeSessions: ActiveDeviceSession[];
  auditLogs: AuditLogEntry[];
  cartCancellations: CartCancellationEntry[];
  kdsTickets: KdsTicket[];
  ownerPassword: string;

  addCustomer: (c: Omit<CrmCustomer, "id" | "pointsBalance" | "currentDebt" | "totalSpent" | "visitCount" | "lastVisit" | "rfmSegment">) => void;
  addVoucher: (v: Omit<PromoVoucher, "id" | "usageCount" | "isActive">) => void;
  toggleVoucher: (id: string) => void;
  addOutlet: (o: Omit<OutletConfig, "id" | "isActive">) => void;
  toggleOutletGeofence: (id: string) => void;
  inviteStaff: (inv: Omit<StaffInvitation, "id" | "status" | "invitedAt">) => void;
  createStaffAccount: (payload: {
    fullName: string;
    username: string;
    loginPin: string;
    role: Exclude<StaffRole, "owner">;
    outletName: string;
    maxDiscountPct: number;
    baseSalary: number;
  }) => void;
  resetStaffPin: (id: string, newPin: string) => void;
  updateOwnerPassword: (newPassword: string) => void;
  recordStaffLogin: (staffId: string, deviceName: string) => string;
  revokeInvitation: (id: string) => void;
  toggleStaffActive: (id: string) => void;
  decideApproval: (id: string, decision: "approved" | "rejected") => void;
  revokeDeviceSession: (id: string) => void;
  advanceKdsTicket: (id: string, nextStatus: KdsTicket["status"]) => void;
}

const INITIAL_CUSTOMERS: CrmCustomer[] = [
  { id: "c-1", name: "Warung Berkah Jaya", phoneWa: "6281270011223", pointsBalance: 1420, creditEnabled: true, creditLimit: 5000000, currentDebt: 1450000, totalSpent: 18650000, visitCount: 28, lastVisit: "Hari ini", rfmSegment: "vip" },
  { id: "c-2", name: "Nadia Putri Larasati", phoneWa: "6281377445566", pointsBalance: 680, creditEnabled: false, creditLimit: 0, currentDebt: 0, totalSpent: 4820000, visitCount: 19, lastVisit: "Kemarin", rfmSegment: "loyal" },
  { id: "c-3", name: "Kafe Kopi Senja (Reseller)", phoneWa: "6281366554433", pointsBalance: 910, creditEnabled: true, creditLimit: 3000000, currentDebt: 1000000, totalSpent: 9400000, visitCount: 14, lastVisit: "3 hari lalu", rfmSegment: "vip" },
  { id: "c-4", name: "Raka Pratama", phoneWa: "6281298765432", pointsBalance: 185, creditEnabled: false, creditLimit: 0, currentDebt: 0, totalSpent: 1250000, visitCount: 5, lastVisit: "5 hari lalu", rfmSegment: "potential" },
  { id: "c-5", name: "Siti Rahma", phoneWa: "6281377889900", pointsBalance: 320, creditEnabled: false, creditLimit: 0, currentDebt: 0, totalSpent: 2150000, visitCount: 8, lastVisit: "34 hari lalu", rfmSegment: "at_risk" },
  { id: "c-6", name: "Dimas Arya", phoneWa: "6285299887766", pointsBalance: 45, creditEnabled: false, creditLimit: 0, currentDebt: 0, totalSpent: 145000, visitCount: 1, lastVisit: "Hari ini", rfmSegment: "new" },
];

const INITIAL_VOUCHERS: PromoVoucher[] = [
  { id: "v-1", code: "GENZ10", name: "Diskon Akhir Tahun 10%", discountType: "percentage", discountValue: 10, minOrder: 50000, usageCount: 48, usageLimit: 200, endsAt: "2026-12-31", isActive: true },
  { id: "v-2", code: "MATCHA15K", name: "Potongan Rp15.000 Member VIP", discountType: "fixed_amount", discountValue: 15000, minOrder: 100000, usageCount: 22, usageLimit: 100, endsAt: "2027-01-15", isActive: true },
  { id: "v-3", code: "COMEBACK20", name: "Promo Retensi Pelanggan At-Risk", discountType: "percentage", discountValue: 20, minOrder: 40000, usageCount: 7, usageLimit: 50, endsAt: "2026-12-28", isActive: false },
];

const INITIAL_OUTLETS: OutletConfig[] = [
  { id: "out-1", code: "CBG1", name: "Cabang Pusat (Talang Babat)", address: "Jl. Lintas Timur No. 18, Tanjung Jabung Timur", taxRate: 10, taxInclusive: false, serviceChargeRate: 0, geofenceEnabled: true, geofenceRadiusM: 100, enabledModes: ["retail", "fnb", "wholesale", "service"], isActive: true },
  { id: "out-2", code: "CBG2", name: "Cabang Timur (Kiosk Express)", address: "Jl. Jenderal Sudirman No. 45", taxRate: 10, taxInclusive: true, serviceChargeRate: 5, geofenceEnabled: true, geofenceRadiusM: 75, enabledModes: ["retail", "fnb"], isActive: true },
];

const INITIAL_STAFF: StaffMember[] = [
  { id: "st-1", fullName: "Rina Kartika", username: "rina.kasir", email: "rina.kasir@gmail.com", loginPin: "123456", hasPin: true, lastLoginAt: "Hari ini 08:58", activeSessionCount: 1, role: "cashier", outletName: "Cabang Pusat", maxDiscountPct: 5, baseSalary: 2400000, accruedCommission: 385000, deductions: 0, shiftsThisMonth: 18, lastSelfieCheckin: "Hari ini 08:58 WIB", isActive: true },
  { id: "st-2", fullName: "Hendra Wijaya", username: "hendra.mgr", email: "hendra.teknisi@gmail.com", loginPin: "333333", hasPin: true, lastLoginAt: "Hari ini 08:45", activeSessionCount: 1, role: "outlet_manager", outletName: "Cabang Pusat", maxDiscountPct: 15, baseSalary: 3200000, accruedCommission: 740000, deductions: 100000, shiftsThisMonth: 19, lastSelfieCheckin: "Hari ini 08:45 WIB", isActive: true },
  { id: "st-3", fullName: "Ayu Lestari", username: "ayu.pos2", email: "ayu.pos2@gmail.com", loginPin: "222222", hasPin: true, lastLoginAt: "Hari ini 09:02", activeSessionCount: 1, role: "cashier", outletName: "Cabang Timur", maxDiscountPct: 5, baseSalary: 2300000, accruedCommission: 290000, deductions: 0, shiftsThisMonth: 16, lastSelfieCheckin: "Hari ini 09:02 WIB", isActive: true },
  { id: "st-4", fullName: "Bambang Gudang", username: "bambang.stok", email: "bambang.stok@gmail.com", loginPin: "444444", hasPin: true, lastLoginAt: "Hari ini 08:30", activeSessionCount: 0, role: "warehouse_staff", outletName: "Cabang Pusat", maxDiscountPct: 0, baseSalary: 2500000, accruedCommission: 0, deductions: 0, shiftsThisMonth: 18, lastSelfieCheckin: "Hari ini 08:30 WIB", isActive: true },
];

const INITIAL_INVITATIONS: StaffInvitation[] = [
  { id: "inv-1", email: "dini.kasirbaru@gmail.com", role: "cashier", outletName: "Cabang Timur", maxDiscountPct: 5, status: "pending", invitedAt: "19 Des 2026, 14:20" },
];

const INITIAL_APPROVALS: ApprovalRequestItem[] = [
  { id: "apr-1", requestType: "void_order", referenceCode: "INV-CBG1-20261219-A479", outletName: "Cabang Pusat", requestedBy: "Rina Kartika (Kasir)", amount: 68000, disposition: "restock", reason: "Pelanggan salah pesan menu dingin, minta tukar menu hangat", status: "pending", createdAt: "6 menit lalu" },
  { id: "apr-2", requestType: "high_discount", referenceCode: "CART-CBG2-089", outletName: "Cabang Timur", requestedBy: "Ayu Lestari (Kasir)", amount: 185000, reason: "Permintaan diskon 15% untuk pesanan rapat kantor kelurahan", status: "pending", createdAt: "18 menit lalu" },
];

const INITIAL_SESSIONS: ActiveDeviceSession[] = [
  { id: "ses-1", userName: "Rina Kartika", role: "cashier", outletName: "Cabang Pusat", deviceName: "iPad Air POS • Safari PWA", ipAddress: "103.144.82.19", lastActive: "Aktif 12 detik lalu", isTrusted: true, isRevoked: false },
  { id: "ses-2", userName: "Ayu Lestari", role: "cashier", outletName: "Cabang Timur", deviceName: "Android Tablet POS • Chrome", ipAddress: "103.144.82.44", lastActive: "Aktif 2 menit lalu", isTrusted: true, isRevoked: false },
  { id: "ses-3", userName: "Hendra Wijaya", role: "outlet_manager", outletName: "Cabang Pusat", deviceName: "Windows Laptop • Edge", ipAddress: "114.122.45.102", lastActive: "Aktif 9 menit lalu", isTrusted: false, isRevoked: false },
];

const INITIAL_AUDIT_LOGS: AuditLogEntry[] = [
  { id: "aud-1", actorName: "Pemilik Usaha", actorRole: "owner", action: "PRODUCT_PRICE_UPDATE", entityName: "products", entityId: "FNB-001", oldData: { sell_price: 30000, ojol_price: 36000 }, newData: { sell_price: 32000, ojol_price: 38000 }, ipAddress: "103.144.82.10", createdAt: "19 Des 2026, 17:40" },
  { id: "aud-2", actorName: "Rina Kartika", actorRole: "cashier", action: "SHIFT_OPENED", entityName: "cashier_shifts", entityId: "SHIFT-04", oldData: null, newData: { opening_cash: 500000, geofence_m: 24 }, ipAddress: "103.144.82.19", createdAt: "19 Des 2026, 09:00" },
  { id: "aud-3", actorName: "Hendra Wijaya", actorRole: "outlet_manager", action: "PO_RECEIVED", entityName: "purchase_orders", entityId: "PO-202612-018", oldData: { status: "ordered" }, newData: { status: "received", landed_cost: 45000 }, ipAddress: "114.122.45.102", createdAt: "15 Des 2026, 15:12" },
];

const INITIAL_CART_CANCELS: CartCancellationEntry[] = [
  { id: "cc-1", cashierName: "Rina Kartika", outletName: "Cabang Pusat", cancelType: "item_removed", productName: "Hampers Pastel Gift Box", cancelledQty: 1, cancelledValue: 115000, createdAt: "19 Des 2026, 18:10" },
  { id: "cc-2", cashierName: "Ayu Lestari", outletName: "Cabang Timur", cancelType: "cart_cleared", productName: "3 Item Keranjang (Total)", cancelledQty: 3, cancelledValue: 86000, createdAt: "19 Des 2026, 16:45" },
];

const INITIAL_KDS: KdsTicket[] = [
  { id: "kds-1", invoiceNumber: "INV-CBG1-A484", tableOrChannel: "Meja A-01 (Dine-In)", station: "Bar", items: [{ name: "Iced Matcha Oat Latte", qty: 2, notes: "Less Sugar, Less Ice" }, { name: "Kopi Susu Gula Aren", qty: 1 }], status: "queued", minutesAgo: 2 },
  { id: "kds-2", invoiceNumber: "INV-CBG1-A483", tableOrChannel: "GoFood #882", station: "Dapur", items: [{ name: "Butter Croissant Artisan", qty: 3, notes: "Hangatkan 2 menit" }], status: "preparing", minutesAgo: 5 },
  { id: "kds-3", invoiceNumber: "INV-CBG1-A482", tableOrChannel: "Meja B-01 (Dine-In)", station: "Bar", items: [{ name: "Strawberry Cloud Frappe", qty: 2 }], status: "ready", minutesAgo: 9 },
];

export const useAdminStore = create<AdminState>()(
  persist(
    (set) => ({
      customers: INITIAL_CUSTOMERS,
      vouchers: INITIAL_VOUCHERS,
      outlets: INITIAL_OUTLETS,
      staffMembers: INITIAL_STAFF,
      invitations: INITIAL_INVITATIONS,
      approvals: INITIAL_APPROVALS,
      activeSessions: INITIAL_SESSIONS,
      auditLogs: INITIAL_AUDIT_LOGS,
      cartCancellations: INITIAL_CART_CANCELS,
      kdsTickets: INITIAL_KDS,
      ownerPassword: "Admin123!",

      addCustomer: (c) =>
        set((state) => ({
          customers: [
            {
              ...c,
              id: `c-${Date.now()}`,
              pointsBalance: 0,
              currentDebt: 0,
              totalSpent: 0,
              visitCount: 0,
              lastVisit: "Baru terdaftar",
              rfmSegment: "new",
            },
            ...state.customers,
          ],
        })),

      addVoucher: (v) =>
        set((state) => ({
          vouchers: [
            { ...v, id: `v-${Date.now()}`, usageCount: 0, isActive: true },
            ...state.vouchers,
          ],
        })),

      toggleVoucher: (id) =>
        set((state) => ({
          vouchers: state.vouchers.map((v) => (v.id === id ? { ...v, isActive: !v.isActive } : v)),
        })),

      addOutlet: (o) =>
        set((state) => ({
          outlets: [...state.outlets, { ...o, id: `out-${Date.now()}`, isActive: true }],
        })),

      toggleOutletGeofence: (id) =>
        set((state) => ({
          outlets: state.outlets.map((o) =>
            o.id === id ? { ...o, geofenceEnabled: !o.geofenceEnabled } : o
          ),
        })),

      inviteStaff: (inv) =>
        set((state) => ({
          invitations: [
            {
              ...inv,
              id: `inv-${Date.now()}`,
              status: "pending",
              invitedAt: new Date().toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
            },
            ...state.invitations,
          ],
          auditLogs: [
            {
              id: `aud-${Date.now()}`,
              actorName: "Pemilik Usaha",
              actorRole: "owner",
              action: "STAFF_WHITELIST_INVITED",
              entityName: "staff_invitations",
              entityId: inv.email,
              oldData: null,
              newData: { email: inv.email, role: inv.role, outlet: inv.outletName },
              ipAddress: "103.144.82.10",
              createdAt: new Date().toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
            },
            ...state.auditLogs,
          ],
        })),

      createStaffAccount: (payload) =>
        set((state) => {
          const cleanLogin = payload.username.trim().toLowerCase();
          const email = cleanLogin.includes("@")
            ? cleanLogin
            : `${cleanLogin}@staff.lumapos.local`;
          const username = cleanLogin.includes("@") ? cleanLogin.split("@")[0] : cleanLogin;
          const nowLabel = new Date().toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });
          const newId = `st-${Date.now()}`;
          return {
            staffMembers: [
              {
                id: newId,
                fullName: payload.fullName.trim(),
                username,
                email,
                loginPin: payload.loginPin,
                hasPin: true,
                lastLoginAt: "Belum pernah login",
                activeSessionCount: 0,
                role: payload.role,
                outletName: payload.outletName,
                maxDiscountPct: payload.maxDiscountPct,
                baseSalary: payload.baseSalary,
                accruedCommission: 0,
                deductions: 0,
                shiftsThisMonth: 0,
                lastSelfieCheckin: "Menunggu shift pertama",
                isActive: true,
              },
              ...state.staffMembers,
            ],
            auditLogs: [
              {
                id: `aud-${Date.now()}`,
                actorName: "Admin Utama (Owner)",
                actorRole: "owner",
                action: "STAFF_ACCOUNT_CREATED",
                entityName: "staff_memberships",
                entityId: username,
                oldData: null,
                newData: {
                  fullName: payload.fullName.trim(),
                  username,
                  role: payload.role,
                  outlet: payload.outletName,
                },
                ipAddress: "127.0.0.1",
                createdAt: nowLabel,
              },
              ...state.auditLogs,
            ],
          };
        }),

      resetStaffPin: (id, newPin) =>
        set((state) => {
          const target = state.staffMembers.find((s) => s.id === id);
          const nowLabel = new Date().toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });
          return {
            staffMembers: state.staffMembers.map((s) =>
              s.id === id ? { ...s, loginPin: newPin, hasPin: true } : s
            ),
            auditLogs: target
              ? [
                  {
                    id: `aud-${Date.now()}`,
                    actorName: "Admin Utama (Owner)",
                    actorRole: "owner",
                    action: "STAFF_PIN_RESET",
                    entityName: "staff_memberships",
                    entityId: target.username || target.email,
                    oldData: null,
                    newData: { staff: target.fullName, pin_reset: true },
                    ipAddress: "127.0.0.1",
                    createdAt: nowLabel,
                  },
                  ...state.auditLogs,
                ]
              : state.auditLogs,
          };
        }),

      updateOwnerPassword: (newPassword) =>
        set((state) => ({
          ownerPassword: newPassword,
          auditLogs: [
            {
              id: `aud-${Date.now()}`,
              actorName: "Admin Utama (Owner)",
              actorRole: "owner",
              action: "OWNER_PASSWORD_UPDATED",
              entityName: "staff_memberships",
              entityId: "owner",
              oldData: null,
              newData: { password_updated: true },
              ipAddress: "127.0.0.1",
              createdAt: new Date().toLocaleString("id-ID", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }),
            },
            ...state.auditLogs,
          ],
        })),

      recordStaffLogin: (staffId, deviceName) => {
        const sessionId = `ses-${Date.now()}`;
        const nowLabel = new Date().toLocaleString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        set((state) => {
          const st = state.staffMembers.find((s) => s.id === staffId);
          if (!st) return state;
          return {
            staffMembers: state.staffMembers.map((s) =>
              s.id === staffId
                ? {
                    ...s,
                    lastLoginAt: nowLabel,
                    activeSessionCount: (s.activeSessionCount ?? 0) + 1,
                  }
                : s
            ),
            activeSessions: [
              {
                id: sessionId,
                userName: st.fullName,
                role: st.role,
                outletName: st.outletName,
                deviceName,
                ipAddress: "127.0.0.1",
                lastActive: `Login ${nowLabel}`,
                isTrusted: true,
                isRevoked: false,
              },
              ...state.activeSessions,
            ],
            auditLogs: [
              {
                id: `aud-${Date.now()}`,
                actorName: st.fullName,
                actorRole: st.role,
                action: "STAFF_LOGIN_SUCCESS",
                entityName: "active_sessions",
                entityId: sessionId,
                oldData: null,
                newData: {
                  username: st.username || st.email,
                  role: st.role,
                  outlet: st.outletName,
                  device: deviceName,
                },
                ipAddress: "127.0.0.1",
                createdAt: nowLabel,
              },
              ...state.auditLogs,
            ],
          };
        });
        return sessionId;
      },

      revokeInvitation: (id) =>
        set((state) => ({
          invitations: state.invitations.map((i) => (i.id === id ? { ...i, status: "revoked" } : i)),
        })),

      toggleStaffActive: (id) =>
        set((state) => ({
          staffMembers: state.staffMembers.map((s) =>
            s.id === id ? { ...s, isActive: !s.isActive } : s
          ),
        })),

      decideApproval: (id, decision) =>
        set((state) => {
          const target = state.approvals.find((a) => a.id === id);
          return {
            approvals: state.approvals.map((a) => (a.id === id ? { ...a, status: decision } : a)),
            auditLogs: target
              ? [
                  {
                    id: `aud-${Date.now()}`,
                    actorName: "Pemilik Usaha",
                    actorRole: "owner",
                    action: decision === "approved" ? "REMOTE_APPROVAL_GRANTED" : "REMOTE_APPROVAL_REJECTED",
                    entityName: "approval_requests",
                    entityId: target.referenceCode,
                    oldData: { status: "pending" },
                    newData: { status: decision, type: target.requestType, amount: target.amount },
                    ipAddress: "103.144.82.10",
                    createdAt: new Date().toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
                  },
                  ...state.auditLogs,
                ]
              : state.auditLogs,
          };
        }),

      revokeDeviceSession: (id) =>
        set((state) => {
          const target = state.activeSessions.find((s) => s.id === id);
          return {
            activeSessions: state.activeSessions.map((s) =>
              s.id === id ? { ...s, isRevoked: true, lastActive: "Diputus Paksa (Kill Switch)" } : s
            ),
            auditLogs: target
              ? [
                  {
                    id: `aud-${Date.now()}`,
                    actorName: "Pemilik Usaha",
                    actorRole: "owner",
                    action: "REMOTE_KILL_SWITCH",
                    entityName: "active_sessions",
                    entityId: target.id,
                    oldData: { is_revoked: false, user: target.userName },
                    newData: { is_revoked: true, device: target.deviceName },
                    ipAddress: "103.144.82.10",
                    createdAt: new Date().toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
                  },
                  ...state.auditLogs,
                ]
              : state.auditLogs,
          };
        }),

      advanceKdsTicket: (id, nextStatus) =>
        set((state) => ({
          kdsTickets: state.kdsTickets.map((t) => (t.id === id ? { ...t, status: nextStatus } : t)),
        })),
    }),
    {
      name: "lumapos-admin-storage",
      storage: createScopedStorage("business", { demoOnly: true }),
    }
  )
);
