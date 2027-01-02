import puppeteer, {
  type Browser,
  type Page,
  type HTTPRequest as Request,
} from "puppeteer";
import type { VisionImageInput } from "../../vision/types.js";
import { ToolRegistryError } from "../tool-errors.js";
import {
  assertPublicHost,
  parseHttpUrl,
} from "../implementations/milestone19-tools.js";
import type { BrowserScreenshotResult, BrowserService } from "./types.js";
const DEFAULT_NAVIGATION_TIMEOUT_MS = 20_000;
const DEFAULT_ACTION_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_DIMENSION = 4096;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const SUPPORTED_FORMATS = new Set(["image/png", "image/jpeg"]);
export class PuppeteerBrowserService implements BrowserService {
  readonly available = true;
  #browser: Browser | undefined;
  #currentPage: Page | undefined;
  #launching: Promise<void> | undefined;
  #closed = false;
  readonly #allowPrivateHosts: boolean;
  readonly #executablePath: string | undefined;
  readonly #actionTimeoutMs: number;
  readonly #navigationTimeoutMs: number;

  constructor(
    options: {
      readonly allowPrivateHosts?: boolean;
      readonly executablePath?: string;
      readonly actionTimeoutMs?: number;
      readonly navigationTimeoutMs?: number;
    } = {},
  ) {
    this.#allowPrivateHosts = options.allowPrivateHosts ?? false;
    this.#executablePath = options.executablePath;
    this.#actionTimeoutMs =
      options.actionTimeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS;
    this.#navigationTimeoutMs =
      options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  }
  async ensureReady(): Promise<void> {
    if (this.#closed)
      throw new ToolRegistryError(
        "BROWSER_UNAVAILABLE",
        "Browser service is closed.",
      );
    if (this.#browser) return;
    this.#launching ??= this.#launch().finally(() => {
      this.#launching = undefined;
    });
    await this.#launching;
  }
  async open(
    url: string,
  ): Promise<import("./types.js").BrowserNavigationResult> {
    await this.ensureReady();
    const page = await this.#getPage();
    return this.#navigate(page, url);
  }
  async navigate(
    url: string,
  ): Promise<import("./types.js").BrowserNavigationResult> {
    await this.ensureReady();
    const page = await this.#getPage();
    return this.#navigate(page, url);
  }
  async click(selector: string): Promise<{
    readonly clicked: true;
    readonly url: string;
    readonly title: string;
  }> {
    await this.ensureReady();
    const page = await this.#getPage();
    await this.#validateSelector(page, selector);
    await this.#waitVisible(page, selector);
    await page.click(selector);
    await this.#settle(page);
    return { clicked: true, url: page.url(), title: await page.title() };
  }
  async type(
    selector: string,
    text: string,
  ): Promise<{
    readonly typed: true;
    readonly url: string;
    readonly title: string;
  }> {
    await this.ensureReady();
    const page = await this.#getPage();
    await this.#validateSelector(page, selector);
    await this.#waitVisible(page, selector);
    await page.click(selector);
    await page.type(selector, text, { delay: 5 });
    return { typed: true, url: page.url(), title: await page.title() };
  }
  async screenshot(options: {
    readonly fullPage: boolean;
    readonly format?: "image/png" | "image/jpeg";
    readonly maxDimension?: number;
    readonly maxBytes?: number;
  }): Promise<BrowserScreenshotResult> {
    await this.ensureReady();
    const page = await this.#getPage();
    const format = options.format ?? "image/png";
    if (!SUPPORTED_FORMATS.has(format))
      throw new ToolRegistryError(
        "INVALID_FORMAT",
        "Screenshot format must be image/png or image/jpeg.",
      );
    const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    const buffer = Buffer.from(
      await page.screenshot({
        fullPage: options.fullPage,
        type: format === "image/jpeg" ? "jpeg" : "png",
      }),
    );
    if (buffer.byteLength === 0)
      throw new ToolRegistryError(
        "SCREENSHOT_EMPTY",
        "The browser returned an empty screenshot.",
      );
    if (buffer.byteLength > maxBytes)
      throw new ToolRegistryError(
        "SCREENSHOT_TOO_LARGE",
        `Screenshot is ${buffer.byteLength} bytes; the limit is ${maxBytes} bytes.`,
      );
    const { width, height } = readImageDimensions(buffer, format);
    if (width > maxDimension || height > maxDimension)
      throw new ToolRegistryError(
        "SCREENSHOT_TOO_LARGE",
        `Screenshot dimensions ${width}x${height} exceed the limit of ${maxDimension} pixels.`,
      );
    const image: VisionImageInput = {
      mediaType: format,
      data: buffer.toString("base64"),
      width,
      height,
    };
    return {
      image,
      url: page.url(),
      finalUrl: page.url(),
      title: await page.title(),
      fullPage: options.fullPage,
      width,
      height,
      bytes: buffer.byteLength,
    };
  }
  async dispose(): Promise<void> {
    this.#closed = true;
    const browser = this.#browser;
    this.#browser = undefined;
    this.#currentPage = undefined;
    if (browser) await browser.close().catch(() => undefined);
  }
  #launch = async (): Promise<void> => {
    const browser = await puppeteer.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-sync",
        "--disable-background-networking",
      ],
      protocolTimeout: this.#navigationTimeoutMs,
      ...(this.#executablePath === undefined
        ? {}
        : { executablePath: this.#executablePath }),
    });
    browser.on("disconnected", () => {
      this.#browser = undefined;
      this.#currentPage = undefined;
    });
    this.#browser = browser;
    this.#currentPage = await browser.newPage();
    await this.#configurePage(this.#currentPage);
  };
  #getPage = async (): Promise<Page> => {
    await this.ensureReady();
    if (this.#currentPage && !this.#currentPage.isClosed())
      return this.#currentPage;
    if (this.#browser && !this.#browser.connected) this.#browser = undefined;
    if (!this.#browser)
      throw new ToolRegistryError(
        "BROWSER_UNAVAILABLE",
        "Browser session is unavailable.",
      );
    this.#currentPage = await this.#browser.newPage();
    await this.#configurePage(this.#currentPage);
    return this.#currentPage;
  };
  async #configurePage(page: Page): Promise<void> {
    await page.setDefaultNavigationTimeout(DEFAULT_NAVIGATION_TIMEOUT_MS);
    await page.setDefaultTimeout(DEFAULT_ACTION_TIMEOUT_MS);
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      void this.#handleRequest(request);
    });
  }
  async #handleRequest(request: Request): Promise<void> {
    const url = request.url();
    if (url === "about:blank") {
      await this.#continue(request);
      return;
    }
    if (!/^https?:/i.test(url)) {
      await this.#abort(
        request,
        "Only HTTP(S) requests are allowed in the controlled browser.",
      );
      return;
    }
    try {
      const parsed = parseHttpUrl(url);
      if (!this.#allowPrivateHosts)
        await assertPublicHost(new URL(parsed).hostname);
      await this.#continue(request);
    } catch (error) {
      await this.#abort(
        request,
        error instanceof Error
          ? error.message
          : "Blocked by browser security policy.",
      );
    }
  }
  async #continue(request: Request): Promise<void> {
    try {
      await request.continue();
    } catch {
      /* page may have navigated */
    }
  }
  async #abort(request: Request, message: string): Promise<void> {
    try {
      await request.abort("blockedbyclient");
    } catch {
      /* ignore */
    }
    void message;
  }
  async #navigate(
    page: Page,
    url: string,
  ): Promise<import("./types.js").BrowserNavigationResult> {
    const parsed = parseHttpUrl(url);
    if (!this.#allowPrivateHosts)
      await assertPublicHost(new URL(parsed).hostname);
    let response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        response = await page.goto(parsed, {
          waitUntil: "domcontentloaded",
          timeout: this.#navigationTimeoutMs,
        });
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (
          attempt === 1 ||
          !message.includes("Execution context was destroyed")
        )
          throw new ToolRegistryError(
            "NAVIGATION_FAILED",
            message || "Navigation failed.",
          );
      }
    }
    const status = response?.status() ?? 0;
    if (status >= 400)
      throw new ToolRegistryError(
        "NAVIGATION_FAILED",
        `Navigation returned HTTP ${status}.`,
      );
    return {
      url: parsed,
      finalUrl: page.url(),
      title: await page.title(),
      status,
    };
  }
  async #validateSelector(page: Page, selector: string): Promise<void> {
    if (selector.trim().length === 0)
      throw new ToolRegistryError(
        "INVALID_SELECTOR",
        "A CSS selector is required.",
      );
    const valid = await page.evaluate((value: string) => {
      try {
        document.querySelector(value);
        return true;
      } catch {
        return false;
      }
    }, selector);
    if (!valid)
      throw new ToolRegistryError(
        "INVALID_SELECTOR",
        "The CSS selector is invalid.",
      );
  }
  async #waitVisible(page: Page, selector: string): Promise<void> {
    try {
      await page.waitForSelector(selector, {
        visible: true,
        timeout: this.#actionTimeoutMs,
      });
    } catch {
      throw new ToolRegistryError(
        "ELEMENT_NOT_FOUND",
        `Element not found or not visible: ${selector}`,
      );
    }
  }
  async #settle(page: Page): Promise<void> {
    const navigation = page
      .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 5_000 })
      .catch(() => undefined);
    const delay = new Promise<void>((resolve) => setTimeout(resolve, 500));
    await Promise.race([navigation, delay]);
  }
}
function readImageDimensions(
  buffer: Buffer,
  format: "image/png" | "image/jpeg",
): { readonly width: number; readonly height: number } {
  if (format === "image/png") {
    if (
      buffer.length < 24 ||
      buffer.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n"
    )
      throw new ToolRegistryError(
        "INVALID_IMAGE",
        "Screenshot is not a valid PNG.",
      );
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8)
    throw new ToolRegistryError(
      "INVALID_IMAGE",
      "Screenshot is not a valid JPEG.",
    );
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker !== undefined && marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) break;
    if (
      marker !== undefined &&
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + length;
  }
  throw new ToolRegistryError(
    "INVALID_IMAGE",
    "Could not read screenshot dimensions.",
  );
}
