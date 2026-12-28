type Detector = {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue?: string }[]>;
};

async function softwareReader() {
  const { MultiFormatReader, HTMLCanvasElementLuminanceSource, HybridBinarizer, BinaryBitmap } =
    await import("@zxing/library");
  const reader = new MultiFormatReader();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  return (video: HTMLVideoElement) => {
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(scale * video.videoWidth);
    const height = Math.round(scale * video.videoHeight);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.drawImage(video, 0, 0, width, height);
    try {
      return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(
        new HTMLCanvasElementLuminanceSource(canvas)
      ))).getText().trim();
    } catch {
      return "";
    } finally {
      reader.reset();
    }
  };
}

// Some browsers expose BarcodeDetector but support QR codes only.
export async function makeBarcodeReader() {
  const Native = (window as unknown as { BarcodeDetector?: {
    new (): Detector;
    getSupportedFormats?: () => Promise<string[]>;
  } }).BarcodeDetector;
  let detector: Detector | undefined;
  try {
    const formats = await Native?.getSupportedFormats?.();
    if (Native && ["ean_13", "ean_8", "code_128", "code_39", "qr_code"].every(f => formats?.includes(f))) {
      detector = new Native();
    }
  } catch { /* Switch to the local decoder. */ }
  let decode = detector ? undefined : await softwareReader();
  return async (video: HTMLVideoElement) => {
    if (detector) {
      try {
        return (await detector.detect(video))[0]?.rawValue?.trim() ?? "";
      } catch {
        detector = undefined;
      }
    }
    decode ??= await softwareReader();
    return decode(video);
  };
}
