import { z } from "zod";
import { VISION_IMAGE_MEDIA_TYPES, type VisionImageInput } from "./types.js";

export const MAX_VISION_IMAGES = 4;
export const MAX_VISION_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_VISION_TOTAL_BYTES = 4 * 1024 * 1024;
const imageSchema = z.object({
  mediaType: z.enum(VISION_IMAGE_MEDIA_TYPES),
  data: z.string().min(1),
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
}).strict().superRefine((image, context) => {
  if (image.width * image.height > 16_777_216) context.addIssue({ code: "custom", message: "Image dimensions exceed the pixel limit." });
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data)) context.addIssue({ code: "custom", message: "Image data must be valid base64." });
  const bytes = Buffer.from(image.data, "base64");
  if (bytes.byteLength > MAX_VISION_IMAGE_BYTES) context.addIssue({ code: "custom", message: "Image exceeds the size limit." });
  const dimensions = readImageDimensions(image.mediaType, bytes);
  if (!dimensions) context.addIssue({ code: "custom", message: "Image bytes do not match the declared format." });
  else if (dimensions.width !== image.width || dimensions.height !== image.height) context.addIssue({ code: "custom", message: "Image dimensions do not match the encoded image." });
});

export const VisionImagesSchema = z.array(imageSchema).max(MAX_VISION_IMAGES).optional().superRefine((images, context) => {
  const total = (images ?? []).reduce((sum, image) => sum + Buffer.from(image.data, "base64").byteLength, 0);
  if (total > MAX_VISION_TOTAL_BYTES) context.addIssue({ code: "custom", message: "Combined image size exceeds the request limit." });
});

export function validateVisionImages(images: unknown): readonly VisionImageInput[] | undefined {
  const parsed = VisionImagesSchema.parse(images);
  return parsed;
}

export function readImageDimensions(mediaType: "image/png" | "image/jpeg", bytes: Buffer): { width: number; height: number } | undefined {
  if (mediaType === "image/png") {
    if (bytes.byteLength < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return undefined;
    if (!bytes.subarray(12, 16).equals(Buffer.from("IHDR", "ascii"))) return undefined;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.byteLength < 4 || bytes[0] !== 255 || bytes[1] !== 216) return undefined;
  let offset = 2;
  while (offset + 9 < bytes.byteLength) {
    if (bytes[offset] !== 255) { offset += 1; continue; }
    while (offset < bytes.byteLength && bytes[offset] === 255) offset += 1;
    const marker = bytes[offset];
    if (marker === undefined) return undefined;
    offset += 1;
    if (marker === 217) break;
    if (marker === 0 || marker === 1 || (marker >= 208 && marker <= 215)) continue;
    if (offset + 2 > bytes.byteLength) return undefined;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) return undefined;
    if (marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207) {
      if (segmentLength < 7) return undefined;
      return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
    }
    offset += segmentLength;
  }
  return undefined;
}
