import sharp from "sharp";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { boundedBody, isUuid, requireRole, type AuthedSession } from "@/lib/api/routeHelpers";

export const runtime = "nodejs";

const ALL_MEMBER_ROLES = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
] as const;
const ALLOWED_CATEGORIES = ["receipts", "selfies", "products", "expenses", "voids", "general"] as const;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const UPLOAD_ROOT = path.resolve(process.env.UPLOAD_DIR || "/app/uploads");

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};
const FILE_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/i;

function detectFileType(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { mime: "application/pdf", ext: "pdf" };
  }
  return null;
}

function safeResolveUploadPath(businessId: string, category: string, filename: string): string | null {
  const full = path.resolve(UPLOAD_ROOT, businessId, category, filename);
  return full.startsWith(UPLOAD_ROOT + path.sep) ? full : null;
}

function canUpload(s: AuthedSession, category: string) {
  if (s.role === "owner") return true;
  if (category === "products") return s.role === "outlet_manager";
  if (category === "general" || category === "expenses") return s.role === "co_owner_finance";
  return s.role === "outlet_manager" || s.role === "cashier";
}

// Restricted staff can read only assets linked by the current outlet, never arbitrary paths.
async function canRead(s: AuthedSession, category: string, file: string) {
  if (s.role === "owner" || s.role === "co_owner_finance") return true;
  if (!s.outletId) return false;
  const queries: Record<string, string> = {
    general:
      "SELECT 1 FROM public.outlets WHERE business_id=$1 AND id=$2 AND (receipt_logo_path=$3 OR qris_image_path=$3)",
    products: `SELECT 1 FROM public.products WHERE business_id=$1 AND image_url=$3 AND is_active AND
      (COALESCE(outlet_overrides->'allowed_outlet_ids','[]'::jsonb)='[]'::jsonb OR
       outlet_overrides->'allowed_outlet_ids' @> jsonb_build_array($2::uuid))`,
    selfies:
      "SELECT 1 FROM public.cashier_shifts WHERE business_id=$1 AND outlet_id=$2 AND checkin_selfie_path=$3",
    receipts:
      "SELECT 1 FROM public.shift_cash_logs WHERE business_id=$1 AND outlet_id=$2 AND receipt_photo_path=$3",
  };
  if (category !== "general" && category !== "products" && s.role !== "outlet_manager") return false;
  if (!queries[category]) return false;
  return withUserDbContext(
    s.userId,
    async (client) =>
      !!(await client.query(queries[category] + " LIMIT 1", [s.businessId, s.outletId, file])).rowCount,
  );
}

export async function POST(request: Request) {
  const auth = await requireRole(ALL_MEMBER_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  try {
    const type = request.headers.get("content-type") ?? "";
    if (!/^multipart\/form-data\s*;/i.test(type))
      return NextResponse.json({ error: "Formulir tidak valid." }, { status: 415 });
    const bytes = await boundedBody(request, MAX_UPLOAD_BYTES + 16384);
    if (!bytes) return NextResponse.json({ error: "Batas unggahan 5 MB." }, { status: 413 });
    const formData = await new Response(bytes, { headers: { "Content-Type": type } })
      .formData()
      .catch(() => null);
    if (
      !formData ||
      formData.getAll("file").length !== 1 ||
      formData.getAll("category").length > 1 ||
      Array.from(formData.keys()).some((key) => !["category", "file"].includes(key))
    ) {
      return NextResponse.json({ error: "Unggah satu berkas." }, { status: 400 });
    }
    const file = formData.get("file");
    const rawCategory = String(formData.get("category") ?? "general")
      .trim()
      .toLowerCase();

    if (!ALLOWED_CATEGORIES.includes(rawCategory as (typeof ALLOWED_CATEGORIES)[number])) {
      return NextResponse.json({ error: "Kategori unggahan tidak valid." }, { status: 400 });
    }
    if (!isUuid(session.businessId) || !canUpload(session, rawCategory)) {
      return NextResponse.json({ error: "Kategori tidak diizinkan." }, { status: 403 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File unggahan wajib disertakan." }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Ukuran file wajib antara 1 byte hingga 5 MB." }, { status: 400 });
    }

    let buffer: Buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectFileType(buffer);
    if (
      !detected ||
      (file.type &&
        file.type !== detected.mime &&
        !(file.type === "image/jpg" && detected.mime === "image/jpeg"))
    ) {
      return NextResponse.json(
        { error: "Tipe file harus gambar (JPEG, PNG, WebP) atau PDF yang valid." },
        { status: 400 },
      );
    }

    if (detected.ext === "pdf") {
      if (
        !["expenses", "receipts", "voids"].includes(rawCategory) ||
        !/%%EOF\s*$/.test(buffer.subarray(-1024).toString("latin1"))
      ) {
        return NextResponse.json({ error: "PDF hanya untuk dokumen bukti yang valid." }, { status: 400 });
      }
    } else {
      try {
        // Decode fully, normalize orientation and strip EXIF (including location).
        const image = sharp(buffer, { limitInputPixels: 16_000_000, failOn: "warning" });
        const meta = await image.metadata();
        if ((meta.pages ?? 1) !== 1 || meta.format !== (detected.ext === "jpg" ? "jpeg" : detected.ext)) {
          throw new Error("format");
        }
        buffer = await image.rotate().toBuffer();
        if (buffer.length > MAX_UPLOAD_BYTES) throw new Error("size");
      } catch {
        return NextResponse.json(
          { error: "Gunakan gambar utuh, maksimal 16 megapiksel dan 5 MB." },
          { status: 400 },
        );
      }
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    const targetPath = safeResolveUploadPath(session.businessId, rawCategory, filename);
    if (!targetPath) {
      return NextResponse.json({ error: "Lokasi penyimpanan tidak valid." }, { status: 400 });
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer, { flag: "wx", mode: 0o600 });

    const relPath = `${session.businessId}/${rawCategory}/${filename}`;
    return NextResponse.json(
      {
        data: {
          path: relPath,
          url: `/api/uploads?path=${encodeURIComponent(relPath)}`,
          size: buffer.length,
          mimeType: detected.mime,
        },
      },
      { status: 201 },
    );
  } catch {
    console.error("POST /api/uploads Error");
    return NextResponse.json({ error: "Gagal menyimpan file unggahan." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const auth = await requireRole(ALL_MEMBER_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const relPath = new URL(request.url).searchParams.get("path") ?? "";
  const parts = relPath.split("/");
  if (parts.length !== 3) {
    return NextResponse.json({ error: "Path file tidak valid." }, { status: 400 });
  }
  const [businessId, category, filename] = parts;

  if (
    !isUuid(businessId) ||
    businessId !== session.businessId ||
    !ALLOWED_CATEGORIES.includes(category as (typeof ALLOWED_CATEGORIES)[number]) ||
    !FILE_NAME_RE.test(filename)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const targetPath = safeResolveUploadPath(businessId, category, filename);
  if (!targetPath) {
    return NextResponse.json({ error: "Path file tidak valid." }, { status: 400 });
  }

  try {
    if (!(await canRead(session, category, relPath))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const bytes = await fs.readFile(targetPath);
    const ext = path.extname(filename).slice(1).toLowerCase();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Disposition": ext === "pdf" ? 'attachment; filename="bukti.pdf"' : "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return NextResponse.json({ error: "File tidak ditemukan." }, { status: 404 });
    }
    console.error("GET /api/uploads Error");
    return NextResponse.json({ error: "Gagal membaca file." }, { status: 500 });
  }
}
