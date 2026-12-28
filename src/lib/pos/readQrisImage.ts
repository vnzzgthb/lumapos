import { inspectQris } from "./nativeQris";

// No image data or merchant identifiers are sent to a third-party decoder.
export async function readQrisImage(file: Blob) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error("Gunakan PNG, JPEG atau WebP hingga 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * ratio);
    canvas.height = Math.round(image.height * ratio);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || Math.min(canvas.width, canvas.height) < 100) throw new Error("Resolusi gambar terlalu kecil.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { default: decode } = await import("jsqr");
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const qr = decode(pixels.data, pixels.width, pixels.height);
    if (!qr) throw new Error("QR tidak terbaca. Potong gambar agar satu QRIS terlihat jelas.");
    return { payload: qr.data, ...inspectQris(qr.data) };
  } finally {
    image.close();
  }
}
