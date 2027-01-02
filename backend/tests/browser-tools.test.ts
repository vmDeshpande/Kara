import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { PuppeteerBrowserService } from "../src/tools/browser/puppeteer-browser-service.js";
import type {
  BrowserNavigationResult,
  BrowserScreenshotResult,
  BrowserService,
} from "../src/tools/browser/types.js";
import { createBrowserTools } from "../src/tools/implementations/milestone19-tools.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutionRuntime } from "../src/tools/tool-execution-runtime.js";
import { ToolApprovalManager } from "../src/tools/approval.js";
import type {
  ToolApprovalDecision,
  ToolApprovalProvider,
  ToolApprovalRequest,
} from "../src/tools/approval.js";
import type {
  ToolApprovalProvider,
  ToolApprovalRequest,
} from "../src/tools/approval.js";

const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";

function startServer(): Promise<{
  server: ReturnType<typeof createServer>;
  baseUrl: string;
  port: number;
}> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/form") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        '<html><head><title>Form</title></head><body><input id="name"><button id="go" onclick="location.href=\'/result?name=\'+encodeURIComponent(document.getElementById(\'name\').value)">Go</button><div style="height:2000px;background:#eee">tall</div></body></html>',
      );
      return;
    }
    if (url.pathname === "/result") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        `<html><head><title>Result</title></head><body><h1 id="value">${url.searchParams.get("name") ?? ""}</h1></body></html>`,
      );
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        server,
        port: address.port,
        baseUrl: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

class FakeBrowserService implements BrowserService {
  readonly available = true;
  clicks: string[] = [];
  typed: Array<{ selector: string; text: string }> = [];
  disposed = false;

  async ensureReady(): Promise<void> {}
  async open(url: string): Promise<BrowserNavigationResult> {
    return { url, finalUrl: url, title: "Fake", status: 200 };
  }
  async navigate(url: string): Promise<BrowserNavigationResult> {
    return { url, finalUrl: url, title: "Fake", status: 200 };
  }
  async click(selector: string) {
    this.clicks.push(selector);
    return { clicked: true, url: "https://example.com/after", title: "Fake" };
  }
  async type(selector: string, text: string) {
    this.typed.push({ selector, text });
    return { typed: true, url: "https://example.com/after", title: "Fake" };
  }
  async screenshot(options: {
    fullPage: boolean;
    format?: "image/png" | "image/jpeg";
    maxDimension?: number;
    maxBytes?: number;
  }): Promise<BrowserScreenshotResult> {
    const bytes = Buffer.from(PNG_1x1, "base64");
    if ((options.maxBytes ?? Number.MAX_SAFE_INTEGER) < bytes.byteLength)
      throw new Error("too large");
    return {
      image: { mediaType: "image/png", data: PNG_1x1, width: 1, height: 1 },
      url: "https://example.com",
      finalUrl: "https://example.com",
      title: "Fake",
      fullPage: options.fullPage,
      width: 1,
      height: 1,
      bytes: bytes.byteLength,
    };
  }
  async dispose(): Promise<void> {
    this.disposed = true;
  }
}

function codeOf(error: unknown): string | undefined {
  const candidate = error as { toolCode?: string; code?: string };
  return candidate.toolCode ?? candidate.code;
}

class ManualApprovalProvider implements ToolApprovalProvider {
  request: ToolApprovalRequest | undefined;
  private resolveApproval!: (decision: ToolApprovalDecision) => void;
  private decision = new Promise<ToolApprovalDecision>((resolve) => {
    this.resolveApproval = resolve;
  });

  async requestApproval(
    request: ToolApprovalRequest,
  ): Promise<ToolApprovalDecision> {
    this.request = request;
    return this.decision;
  }
  consumeApproval(request: ToolApprovalRequest): boolean {
    return (
      this.request?.toolCallId === request.toolCallId &&
      this.request.inputDigest === request.inputDigest
    );
  }
  approve(): void {
    this.resolveApproval("approved");
  }
}

function approvalRuntime(
  service: BrowserService,
  requireApproval: boolean,
  approvalTimeoutMs = 300,
) {
  const registry = new ToolRegistry();
  for (const tool of createBrowserTools(service)) registry.register(tool);
  const manager = new ToolApprovalManager();
  return new ToolExecutionRuntime(registry, {
    permissionPolicy: { allows: () => true },
    requireApproval: () => requireApproval,
    approvalProvider: manager,
    approvalTimeoutMs,
  });
}

test("Puppeteer service reuses a session, types, clicks, navigates, and captures viewport/full-page images", async () => {
  const { server, baseUrl } = await startServer();
  const service = new PuppeteerBrowserService({
    allowPrivateHosts: true,
    actionTimeoutMs: 3_000,
    navigationTimeoutMs: 5_000,
  });
  try {
    const opened = await service.open(`${baseUrl}/form`);
    assert.equal(opened.status, 200);
    assert.equal(opened.title, "Form");
    assert.equal(opened.finalUrl, `${baseUrl}/form`);

    const viewport = await service.screenshot({ fullPage: false });
    assert.equal(viewport.image.mediaType, "image/png");
    assert.ok(viewport.width > 0 && viewport.height > 0);
    const buffer = Buffer.from(viewport.image.data, "base64");
    assert.equal(buffer.byteLength, viewport.bytes);
    assert.equal(buffer.subarray(0, 8).toString("latin1"), "\x89PNG\r\n\x1a\n");

    const fullPage = await service.screenshot({ fullPage: true });
    assert.equal(fullPage.fullPage, true);
    assert.ok(
      fullPage.height > viewport.height,
      "full-page screenshot should include the tall page",
    );
    await assert.rejects(
      () => service.screenshot({ fullPage: false, maxBytes: 100 }),
      (error) => codeOf(error) === "SCREENSHOT_TOO_LARGE",
    );
    await assert.rejects(
      () => service.click("###"),
      (error) => codeOf(error) === "INVALID_SELECTOR",
    );
    await assert.rejects(
      () => service.click("#missing"),
      (error) => codeOf(error) === "ELEMENT_NOT_FOUND",
    );

    await service.type("#name", "Kara");
    const clicked = await service.click("#go");
    assert.ok(clicked.url.includes("name=Kara"));
    const result = await service.navigate(clicked.url);
    assert.equal(result.title, "Result");
  } finally {
    await service.dispose();
    server.close();
  }
});

test("Puppeteer service blocks private destinations by default and cleans up on dispose", async () => {
  const { server, baseUrl } = await startServer();
  const service = new PuppeteerBrowserService();
  try {
    await assert.rejects(
      () => service.open(`${baseUrl}/form`),
      (error) => codeOf(error) === "SSRF_BLOCKED",
    );
  } finally {
    await service.dispose();
    server.close();
  }
  await assert.rejects(
    () => service.ensureReady(),
    (error) => codeOf(error) === "BROWSER_UNAVAILABLE",
  );
});

test("browser tools require approval for clicks/types and return image data for screenshots", async () => {
  const fake = new FakeBrowserService();
  const approver = new ManualApprovalProvider();
  const registry = new ToolRegistry();
  for (const tool of createBrowserTools(fake)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, {
    permissionPolicy: { allows: () => true },
    requireApproval: () => true,
    approvalProvider: approver,
    approvalTimeoutMs: 1_000,
  });
  const clickPromise = runtime.execute({
    id: "c2",
    name: "browser_click",
    arguments: { selector: "#go" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.clicks.length, 0);
  assert.ok(approver.request !== undefined);
  approver.approve();
  const click = await clickPromise;
  assert.equal(click.ok, true);
  assert.equal(fake.clicks.length, 1);

  const screenshot = await runtime.execute({
    id: "s1",
    name: "browser_screenshot",
    arguments: { fullPage: true },
  });
  assert.equal(screenshot.ok, true);
  assert.ok(
    screenshot.ok &&
      (screenshot.data as { images: unknown[] }).images.length === 1,
  );
  assert.equal(fake.disposed, false);

  const expired = approvalRuntime(fake, true, 50);
  const expiredResult = await expired.execute({
    id: "c3",
    name: "browser_type",
    arguments: { selector: "#name", text: "x" },
  });
  assert.equal(expiredResult.ok, false);
  if (expiredResult.ok) throw new Error("Expected approval to expire");
  assert.equal(expiredResult.error.code, "APPROVAL_EXPIRED");
  assert.equal(fake.typed.length, 0);
});
