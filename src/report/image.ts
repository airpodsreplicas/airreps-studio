/**
 * Prepares a user-picked image for a report: it is redrawn onto a canvas and
 * re-encoded, which strips EXIF (GPS position, device model, timestamps) and
 * keeps the upload small. The original file never leaves the browser.
 */

import { ATTACHMENT_KINDS } from "./schema";

const MAX_EDGE = 1920;

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareScreenshot(file: Blob): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("not-an-image");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("unreadable-image");
  }
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("unreadable-image");
    // JPEG has no alpha: paint the app background first so transparent pixels are not black.
    ctx.fillStyle = "#151515";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.7, 0.5]) {
      const blob = await canvasToBlob(canvas, "image/jpeg", quality);
      if (blob && blob.size > 0 && blob.size <= ATTACHMENT_KINDS.screenshot.maxBytes) return blob;
    }
    throw new Error("image-too-large");
  } finally {
    bitmap.close();
  }
}
