import { execFile } from "node:child_process";
import { platform } from "node:os";
import { KaraError } from "../core/errors/index.js";
import type { ScreenCaptureProvider, ScreenCaptureRequest, ScreenCaptureResult, ScreenDisplay } from "./types.js";

export class WindowsScreenCaptureProvider implements ScreenCaptureProvider {
  readonly name = "windows" as const;
  readonly available = platform() === "win32";

  async enumerateDisplays(options: { readonly signal?: AbortSignal } = {}): Promise<readonly ScreenDisplay[]> {
    this.assertAvailable();
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$screens = [System.Windows.Forms.Screen]::AllScreens
$result = @()
for ($i = 0; $i -lt $screens.Count; $i++) {
  $screen = $screens[$i]
  $b = $screen.Bounds
  $w = $screen.WorkingArea
  $result += [ordered]@{
    id = [string]$i
    name = [string]$screen.DeviceName
    primary = [bool]$screen.Primary
    bounds = [ordered]@{ x = [int]$b.X; y = [int]$b.Y; width = [int]$b.Width; height = [int]$b.Height }
    workArea = [ordered]@{ x = [int]$w.X; y = [int]$w.Y; width = [int]$w.Width; height = [int]$w.Height }
    scaleFactor = 1.0
  }
}
$result | ConvertTo-Json -Compress -Depth 5
`;
    const raw = await runPowerShell(script, options.signal);
    const parsed = JSON.parse(raw) as unknown;
    const values = Array.isArray(parsed) ? parsed : parsed === undefined || parsed === null ? [] : [parsed];
    if (values.length === 0) throw new KaraError("No displays were detected.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "enumerate" });
    return values.map(validateDisplay);
  }

  async capture(request: ScreenCaptureRequest = {}, options: { readonly signal?: AbortSignal } = {}): Promise<ScreenCaptureResult> {
    this.assertAvailable();
    const displays = await this.enumerateDisplays(options);
    const displayId = request.displayId ?? "primary";
    const display = displayId === "primary"
      ? displays.find((item) => item.primary) ?? displays[0]
      : displays.find((item) => item.id === displayId);
    if (!display) throw new KaraError("The selected display is unavailable.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "capture", resourceId: displayId });
    if (request.region) {
      const region = request.region;
      if (region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1
        || region.x + region.width > display.bounds.width || region.y + region.height > display.bounds.height) {
        throw new KaraError("The capture region is outside the selected display.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "capture" });
      }
    }
    const format = request.format ?? "image/jpeg";
    const maxDimension = request.maxDimension ?? 2560;
    const quality = request.quality ?? 82;
    const displayIndex = Number(display.id);
    const region = request.region;
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$screens = [System.Windows.Forms.Screen]::AllScreens
$screen = $screens[${displayIndex}]
$sourceX = $screen.Bounds.X
$sourceY = $screen.Bounds.Y
$sourceWidth = $screen.Bounds.Width
$sourceHeight = $screen.Bounds.Height
${region ? `$sourceX += ${Number(region.x)}
$sourceY += ${Number(region.y)}
$sourceWidth = ${Number(region.width)}
$sourceHeight = ${Number(region.height)}` : ""}
$bitmap = New-Object System.Drawing.Bitmap($sourceWidth, $sourceHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($sourceX, $sourceY, 0, 0, $bitmap.Size)
$scale = [Math]::Min(1.0, [Math]::Min(${maxDimension} / $bitmap.Width, ${maxDimension} / $bitmap.Height))
$outputWidth = [Math]::Max(1, [Math]::Round($bitmap.Width * $scale))
$outputHeight = [Math]::Max(1, [Math]::Round($bitmap.Height * $scale))
$output = New-Object System.Drawing.Bitmap($outputWidth, $outputHeight, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$scaled = [System.Drawing.Graphics]::FromImage($output)
$scaled.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$scaled.DrawImage($bitmap, 0, 0, $outputWidth, $outputHeight)
$stream = New-Object System.IO.MemoryStream
${format === "image/jpeg" ? `$encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$parameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
$parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})
$output.Save($stream, $encoder, $parameters)
$parameters.Dispose()` : `$output.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)`}
$bytes = $stream.ToArray()
[ordered]@{ data = [Convert]::ToBase64String($bytes); width = [int]$outputWidth; height = [int]$outputHeight; mediaType = '${format}' } | ConvertTo-Json -Compress
$scaled.Dispose()
$output.Dispose()
$stream.Dispose()
$graphics.Dispose()
$bitmap.Dispose()
`;
    const raw = await runPowerShell(script, options.signal);
    const parsed = JSON.parse(raw) as { data: string; width: number; height: number; mediaType: "image/png" | "image/jpeg" };
    return { display, image: { data: parsed.data, width: parsed.width, height: parsed.height, mediaType: parsed.mediaType } };
  }

  private assertAvailable(): void {
    if (!this.available) throw new KaraError("Native Windows screen capture is unavailable on this platform.", "SCREEN_CAPTURE_UNAVAILABLE", { component: "screen-capture", operation: "capture" });
  }
}

function validateDisplay(value: unknown): ScreenDisplay {
  if (!value || typeof value !== "object") throw new KaraError("Display enumeration returned invalid data.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "enumerate" });
  const row = value as Record<string, unknown>;
  const bounds = validateBounds(row.bounds);
  const workArea = validateBounds(row.workArea);
  if (typeof row.id !== "string" || typeof row.name !== "string" || typeof row.primary !== "boolean" || typeof row.scaleFactor !== "number") {
    throw new KaraError("Display enumeration returned invalid metadata.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "enumerate" });
  }
  return { id: row.id, name: row.name, primary: row.primary, bounds, workArea, scaleFactor: row.scaleFactor };
}

function validateBounds(value: unknown): { x: number; y: number; width: number; height: number } {
  if (!value || typeof value !== "object") throw new KaraError("Display bounds are invalid.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "enumerate" });
  const row = value as Record<string, unknown>;
  if (!["x", "y", "width", "height"].every((key) => typeof row[key] === "number" && Number.isFinite(row[key]))) {
    throw new KaraError("Display bounds are invalid.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "enumerate" });
  }
  return { x: row.x as number, y: row.y as number, width: row.width as number, height: row.height as number };
}

function runPowerShell(script: string, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return Promise.reject(new KaraError("Screen capture was cancelled.", "CANCELLED", { component: "screen-capture", operation: "capture" }));
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (signal?.aborted) { reject(new KaraError("Screen capture was cancelled.", "CANCELLED", { component: "screen-capture", operation: "capture" })); return; }
      if (error) {
        const detail = stderr.trim().slice(0, 500);
        reject(new KaraError(detail ? `Windows screen capture failed: ${detail}` : "Windows screen capture failed.", "SCREEN_CAPTURE_FAILED", { component: "screen-capture", operation: "capture" }));
        return;
      }
      resolve(stdout.trim());
    });
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    child.once("close", () => signal?.removeEventListener("abort", abort));
  });
}
