export const VISION_IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg"] as const;
export type VisionImageMediaType = (typeof VISION_IMAGE_MEDIA_TYPES)[number];

/** Request-scoped image data. Implementations must not persist this payload. */
export interface VisionImageInput {
  readonly mediaType: VisionImageMediaType;
  readonly data: string;
  readonly width: number;
  readonly height: number;
}
