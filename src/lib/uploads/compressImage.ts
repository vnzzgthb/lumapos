const MAX_DIMENSION = 1024;
const SKIP_UNDER_BYTES = 180 * 1024;
const COMPRESSIBLE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

/**
 * Mengompres foto (selfie shift, nota, produk) di sisi browser menjadi maks 1024px WebP/JPEG
 * sebelum diunggah ke VPS sehingga hemat >85% kapasitas disk server.
 * PDF dan gambar yang sudah ringan (<= 180KB) diteruskan apa adanya.
 */
export async function compressImageIfNeeded(file: File): Promise<File> {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    !COMPRESSIBLE_TYPES.has(file.type.toLowerCase()) ||
    file.size <= SKIP_UNDER_BYTES
  ) {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;

      ctx.drawImage(bitmap, 0, 0, targetW, targetH);

      const encode = (mime: string, quality: number) =>
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

      let blob = await encode("image/webp", 0.78);
      let ext = "webp";
      let mime = "image/webp";

      if (!blob || blob.type !== "image/webp") {
        blob = await encode("image/jpeg", 0.8);
        ext = "jpg";
        mime = "image/jpeg";
      }

      if (!blob || blob.size >= file.size) {
        return file;
      }

      const baseName = file.name.replace(/\.[^.]+$/, "") || "upload";
      return new File([blob], `${baseName}.${ext}`, {
        type: mime,
        lastModified: Date.now(),
      });
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
