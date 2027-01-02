import type { VisionImageInput } from "../../vision/types.js";

export interface BrowserNavigationResult {
  readonly url: string;
  readonly finalUrl: string;
  readonly title: string;
  readonly status: number;
}

export interface BrowserScreenshotResult {
  readonly image: VisionImageInput;
  readonly url: string;
  readonly finalUrl: string;
  readonly title: string;
  readonly fullPage: boolean;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

export interface BrowserService {
  readonly available: boolean;
  ensureReady(): Promise<void>;
  open(url: string): Promise<BrowserNavigationResult>;
  navigate(url: string): Promise<BrowserNavigationResult>;
  click(selector: string): Promise<{
    readonly clicked: true;
    readonly url: string;
    readonly title: string;
  }>;
  type(
    selector: string,
    text: string,
  ): Promise<{
    readonly typed: true;
    readonly url: string;
    readonly title: string;
  }>;
  screenshot(options: {
    readonly fullPage: boolean;
    readonly format?: "image/png" | "image/jpeg";
    readonly maxDimension?: number;
    readonly maxBytes?: number;
  }): Promise<BrowserScreenshotResult>;
  dispose(): Promise<void>;
}
