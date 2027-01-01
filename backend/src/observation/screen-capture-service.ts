import { KaraError } from "../core/errors/index.js";
import type { ScreenCaptureProvider, ScreenCaptureRequest, ScreenCaptureResult, ScreenDisplay } from "./types.js";

export interface ScreenCaptureServiceOptions {
  readonly enabled: boolean;
  readonly maxConcurrent?: number;
}

export class ScreenCaptureService {
  readonly #enabled: boolean;
  readonly #maxConcurrent: number;
  #active = 0;
  readonly #waiters: Array<() => void> = [];

  constructor(private readonly provider: ScreenCaptureProvider, options: ScreenCaptureServiceOptions) {
    this.#enabled = options.enabled;
    this.#maxConcurrent = options.maxConcurrent ?? 2;
  }

  get isEnabled(): boolean { return this.#enabled; }
  get providerName(): string { return this.provider.name; }

  async enumerateDisplays(options: { readonly signal?: AbortSignal } = {}): Promise<readonly ScreenDisplay[]> {
    this.assertAuthorized();
    await this.reserve();
    try { return await this.provider.enumerateDisplays(options); }
    finally { this.release(); }
  }

  async capture(request: ScreenCaptureRequest, options: { readonly signal?: AbortSignal } = {}): Promise<ScreenCaptureResult> {
    this.assertAuthorized();
    await this.reserve();
    try { return await this.provider.capture(request, options); }
    finally { this.release(); }
  }

  private assertAuthorized(): void {
    if (!this.#enabled) throw new KaraError("Screen capture is disabled by backend configuration.", "SCREEN_CAPTURE_PERMISSION_DENIED", { component: "screen-capture", operation: "authorize" });
  }

  private reserve(): Promise<void> {
    if (this.#active < this.#maxConcurrent) { this.#active += 1; return Promise.resolve(); }
    return new Promise((resolve) => this.#waiters.push(() => { this.#active += 1; resolve(); }));
  }

  private release(): void {
    this.#active -= 1;
    const next = this.#waiters.shift();
    if (next) next();
  }
}
