import assert from "node:assert/strict";
import test from "node:test";
import { ScreenCaptureService } from "../src/observation/screen-capture-service.js";
import type { ScreenCaptureProvider, ScreenCaptureRequest, ScreenCaptureResult, ScreenDisplay } from "../src/observation/types.js";

const display: ScreenDisplay = {
  id: "0",
  name: "\\\\.\\DISPLAY1",
  primary: true,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  scaleFactor: 1,
};

class MockCaptureProvider implements ScreenCaptureProvider {
  readonly name = "windows" as const;
  readonly available = true;
  enumerateCalls = 0;
  captureCalls = 0;
  async enumerateDisplays(): Promise<readonly ScreenDisplay[]> { this.enumerateCalls += 1; return [display]; }
  async capture(request: ScreenCaptureRequest): Promise<ScreenCaptureResult> {
    this.captureCalls += 1;
    return { display, image: { mediaType: request.format ?? "image/jpeg", data: request.format === "image/png" ? "iVBORw0KGgo=" : "/9j/2Q==", width: 2, height: 2 } };
  }
}

test("screen capture permission is enforced in the backend service", async () => {
  const provider = new MockCaptureProvider();
  const denied = new ScreenCaptureService(provider, { enabled: false });
  await assert.rejects(denied.enumerateDisplays(), (error: unknown) => error instanceof Error && error.name === "KaraError" && "code" in error && error.code === "SCREEN_CAPTURE_PERMISSION_DENIED");
  const enabled = new ScreenCaptureService(provider, { enabled: true, maxConcurrent: 1 });
  assert.deepEqual(await enabled.enumerateDisplays(), [display]);
  assert.equal(provider.enumerateCalls, 1);
});

test("mock display selection and region capture preserve provider isolation", async () => {
  const provider = new MockCaptureProvider();
  const service = new ScreenCaptureService(provider, { enabled: true });
  const result = await service.capture({ displayId: "0", region: { x: 10, y: 20, width: 100, height: 50 }, format: "image/png" });
  assert.equal(result.display.id, "0");
  assert.equal(result.image.mediaType, "image/png");
  assert.equal(provider.captureCalls, 1);
});
