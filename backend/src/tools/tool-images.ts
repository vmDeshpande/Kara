import type { ToolExecutionResult } from "../core/types/tool.js";
import type { VisionImageInput } from "../vision/types.js";

export const MAX_TOOL_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_TOOL_IMAGES_PER_TURN = 4;
export const MAX_TOOL_IMAGE_TOTAL_BYTES = 16 * 1024 * 1024;

export interface StoredImage {
  readonly image: VisionImageInput;
  readonly conversationId: string;
  readonly turnId: string;
  readonly toolCallId: string;
}

function validBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function isValidToolImage(value: unknown): value is VisionImageInput {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<VisionImageInput>;
  if (
    candidate.mediaType !== "image/png" &&
    candidate.mediaType !== "image/jpeg"
  )
    return false;
  if (typeof candidate.data !== "string" || !validBase64(candidate.data))
    return false;
  if (
    !Number.isInteger(candidate.width) ||
    !Number.isInteger(candidate.height) ||
    (candidate.width ?? 0) <= 0 ||
    (candidate.height ?? 0) <= 0
  )
    return false;
  if (candidate.data.length > (MAX_TOOL_IMAGE_BYTES * 4) / 3) return false;
  return true;
}

export function extractToolImages(data: unknown): readonly VisionImageInput[] {
  if (typeof data !== "object" || data === null) return [];
  const images = (data as { images?: unknown }).images;
  if (!Array.isArray(images)) return [];
  return images.filter(isValidToolImage);
}

export function stripToolImages(data: unknown): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return data;
  const clone = { ...(data as Record<string, unknown>) };
  delete clone.images;
  delete clone.image;
  return clone;
}

export function serializeToolResult(
  outcome: ToolExecutionResult<unknown>,
): string {
  if (!outcome.ok) return JSON.stringify(outcome);
  return JSON.stringify({ ok: true, data: stripToolImages(outcome.data) });
}

export function imageSummary(images: readonly VisionImageInput[]): {
  readonly count: number;
  readonly bytes: number;
} {
  return {
    count: images.length,
    bytes: images.reduce(
      (total, image) => total + Math.ceil((image.data.length * 3) / 4),
      0,
    ),
  };
}

export class TransientImageStore {
  readonly #entries = new Map<string, StoredImage>();
  #totalBytes = 0;
  #sequence = 0;

  get size(): number {
    return this.#entries.size;
  }

  add(image: VisionImageInput, metadata: Omit<StoredImage, "image">): boolean {
    if (this.#entries.size >= MAX_TOOL_IMAGES_PER_TURN) return false;
    const bytes = Math.ceil((image.data.length * 3) / 4);
    if (
      bytes > MAX_TOOL_IMAGE_BYTES ||
      this.#totalBytes + bytes > MAX_TOOL_IMAGE_TOTAL_BYTES
    )
      return false;
    const key = `${metadata.conversationId}:${metadata.turnId}:${metadata.toolCallId}:${this.#sequence}`;
    this.#sequence += 1;
    this.#entries.set(key, { image, ...metadata });
    this.#totalBytes += bytes;
    return true;
  }

  forToolCall(toolCallId: string): readonly VisionImageInput[] {
    const images: VisionImageInput[] = [];
    for (const entry of this.#entries.values())
      if (entry.toolCallId === toolCallId) images.push(entry.image);
    return images;
  }

  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
    this.#sequence = 0;
  }
}
