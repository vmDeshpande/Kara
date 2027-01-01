import type { VisionImageInput } from "../vision/types.js";

export interface ScreenBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenDisplay {
  readonly id: string;
  readonly name: string;
  readonly primary: boolean;
  readonly bounds: ScreenBounds;
  readonly workArea: ScreenBounds;
  readonly scaleFactor: number;
}

export interface ScreenCaptureRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenCaptureRequest {
  readonly displayId?: string;
  readonly region?: ScreenCaptureRegion;
  readonly format?: "image/png" | "image/jpeg";
  readonly maxDimension?: number;
  readonly quality?: number;
}

export interface ScreenCaptureResult {
  readonly display: ScreenDisplay;
  readonly image: VisionImageInput;
}

export interface ScreenCaptureProvider {
  readonly name: "windows";
  readonly available: boolean;
  enumerateDisplays(options?: { readonly signal?: AbortSignal }): Promise<readonly ScreenDisplay[]>;
  capture(request: ScreenCaptureRequest, options?: { readonly signal?: AbortSignal }): Promise<ScreenCaptureResult>;
}
