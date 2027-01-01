import type { StreamImage } from "../websocket/stream-client";

/** Browser mediated capture. getDisplayMedia must only be called from a user gesture. */
export async function captureSelectedDisplay(mediaDevices: Pick<MediaDevices, "getDisplayMedia"> = navigator.mediaDevices, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) throw new DOMException("Screen capture was cancelled.", "AbortError");
  return withDisplayCapture(() => mediaDevices.getDisplayMedia({ video: { displaySurface: "monitor" }, audio: false }), async (stream) => {
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("The selected display did not provide a video track.");
    const bitmap = await createImageBitmap(await new Promise<Blob>((resolve, reject) => {
      const video = document.createElement("video");
      video.srcObject = stream;
      video.onloadedmetadata = () => { void video.play().then(() => { const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight; const context = canvas.getContext("2d"); if (!context) { reject(new Error("Screenshot processing is unavailable.")); return; } context.drawImage(video, 0, 0); canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not capture the selected display.")), "image/png"); }, reject); };
      video.onerror = () => reject(new Error("Could not read the selected display."));
    }));
    try { return await bitmapToBlob(bitmap); } finally { bitmap.close(); }
  }, signal);
}

export async function withDisplayCapture<T>(request: () => Promise<MediaStream>, capture: (stream: MediaStream) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const stream = await request();
  const abort = () => { for (const track of stream.getTracks()) track.stop(); };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try { return await capture(stream); }
  finally { signal?.removeEventListener("abort", abort); for (const track of stream.getTracks()) track.stop(); }
}

export async function processScreenshot(blob: Blob): Promise<StreamImage> {
  if (!blob.type.startsWith("image/")) throw new Error("The captured display did not return an image.");
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 2560 / bitmap.width, 2560 / bitmap.height);
    const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("Screenshot processing is unavailable."); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let quality = 0.82; let output = await canvasBlob(canvas, "image/jpeg", quality);
    while (output.size > 2 * 1024 * 1024 && quality > 0.4) { quality -= 0.1; output = await canvasBlob(canvas, "image/jpeg", quality); }
    if (output.size > 2 * 1024 * 1024) throw new Error("The screenshot is too large to send safely.");
    const data = btoa(String.fromCharCode(...new Uint8Array(await output.arrayBuffer())));
    return { mediaType: "image/jpeg", data, width: canvas.width, height: canvas.height };
  } finally { bitmap.close(); }
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> { return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Screenshot compression failed.")), type, quality)); }
function bitmapToBlob(bitmap: ImageBitmap): Promise<Blob> { const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height; const context = canvas.getContext("2d"); if (!context) return Promise.reject(new Error("Screenshot processing is unavailable.")); context.drawImage(bitmap, 0, 0); return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Screenshot conversion failed.")), "image/png")); }

export function base64ToBlob(data: string, mediaType: "image/png" | "image/jpeg"): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mediaType });
}
