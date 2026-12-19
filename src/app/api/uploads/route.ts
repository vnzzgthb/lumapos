import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, requireRole } from "@/lib/api/routeHelpers";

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

export async function POST(request: Request) {
  const auth = await requireRole(ALL_MEMBER_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const rawCategory = String(formData.get("category") ?? "general").trim().toLowerCase();

    if (!ALLOWED_CATEGORIES.includes(rawCategory as (typeof ALLOWED_CATEGORIES)[number])) {
      return NextResponse.json({ error: "Kategori unggahan tidak valid." }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File unggahan wajib disertakan." }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Ukuran file wajib antara 1 byte hingga 5 MB." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectFileType(buffer);
    if (!detected || (file.type && file.type !== detected.mime && !(file.type === "image/jpg" && detected.mime === "image/jpeg"))) {
      return NextResponse.json(
        { error: "Tipe file harus gambar (JPEG, PNG, WebP) atau PDF yang valid." },
        { status: 400 }
      );
    }

    const filename = `${crypto.randomUUID()}.${detected.ext}`;
    const targetPath = safeResolveUploadPath(session.businessId, rawCategory, filename);
    if (!targetPath) {
      return NextResponse.json({ error: "Lokasi penyimpanan tidak valid." }, { status: 400 });
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer, { flag: "wx" });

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
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/uploads Error:", err);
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
    const isActiveMember = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query(
        "SELECT 1 FROM public.staff_memberships WHERE business_id = $1 AND user_id = $2 AND is_active = TRUE LIMIT 1",
        [businessId, session.userId]
      );
      return (res.rowCount ?? 0) > 0;
    });
    if (!isActiveMember) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const bytes = await fs.readFile(targetPath);
    const ext = path.extname(filename).slice(1).toLowerCase();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": "inline",
      },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return NextResponse.json({ error: "File tidak ditemukan." }, { status: 404 });
    }
    console.error("GET /api/uploads Error:", err);
    return NextResponse.json({ error: "Gagal membaca file." }, { status: 500 });
  }
}
