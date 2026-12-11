export interface ProcessedFoundImage {
  originalDataUrl: string;
  blurredDataUrl: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode selected image"));
    img.src = src;
  });
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses the full-resolution image for private vault + omni-modal embedding,
 * and creates a tiny downsampled + blurred preview so the public feed never leaks visual details.
 */
export async function prepareFoundImages(file: File): Promise<ProcessedFoundImage> {
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawUrl);

  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const origCanvas = document.createElement("canvas");
  origCanvas.width = targetW;
  origCanvas.height = targetH;
  const origCtx = origCanvas.getContext("2d");
  if (!origCtx) throw new Error("Canvas context unavailable");
  origCtx.drawImage(img, 0, 0, targetW, targetH);
  const originalDataUrl = origCanvas.toDataURL("image/jpeg", 0.86);

  // Downsample drastically (24px wide) then upscale with blur so original pixels cannot be reconstructed
  const tinyW = 24;
  const tinyH = Math.max(18, Math.round((img.height / img.width) * tinyW));
  const tinyCanvas = document.createElement("canvas");
  tinyCanvas.width = tinyW;
  tinyCanvas.height = tinyH;
  const tinyCtx = tinyCanvas.getContext("2d");
  if (!tinyCtx) throw new Error("Canvas context unavailable");
  tinyCtx.drawImage(img, 0, 0, tinyW, tinyH);

  const blurW = 320;
  const blurH = Math.max(240, Math.round((img.height / img.width) * blurW));
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = blurW;
  blurCanvas.height = blurH;
  const blurCtx = blurCanvas.getContext("2d");
  if (!blurCtx) throw new Error("Canvas context unavailable");
  blurCtx.filter = "blur(14px)";
  blurCtx.drawImage(tinyCanvas, 0, 0, blurW, blurH);
  const blurredDataUrl = blurCanvas.toDataURL("image/jpeg", 0.72);

  return { originalDataUrl, blurredDataUrl };
}

export async function prepareReferenceImage(file: File): Promise<string> {
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawUrl);
  const maxDim = 1024;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * Encodes raw mono Float32 PCM audio samples into a standard 16-bit WAV data URL
 * so multimodal cloud APIs decode it reliably across all browsers.
 */
export function encodeWavDataUrl(samples: Float32Array, sampleRate: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(bin)}`;
}
