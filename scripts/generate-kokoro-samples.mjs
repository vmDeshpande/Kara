import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = process.env.KOKORO_URL ?? "http://127.0.0.1:8765";
const text = process.env.KOKORO_SAMPLE_TEXT ?? "Kara here. This is a short sample so you can compare these voices.";
const voices = ["af_heart", "af_bella", "af_sarah", "bf_emma", "bf_isabella"];

async function main() {
  const health = await fetch(`${baseUrl}/health`).catch(() => undefined);
  if (!health?.ok) {
    console.error(`Kokoro sidecar is not reachable at ${baseUrl}. Start it with: npm run dev:kokoro`);
    process.exit(1);
  }
  const healthBody = await health.json();
  if (!healthBody.ready) {
    console.error(`Kokoro is not ready yet: ${healthBody.error ?? "loading"}`);
    process.exit(1);
  }

  const outputDir = join(root, "samples", "kokoro");
  await mkdir(outputDir, { recursive: true });
  const rows = [];
  for (const voice of voices) {
    const started = performance.now();
    const response = await fetch(`${baseUrl}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, speed: 1 }),
    });
    const latencyMs = performance.now() - started;
    if (!response.ok) throw new Error(`${voice} failed: ${response.status} ${await response.text()}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const file = join(outputDir, `${voice}.wav`);
    await writeFile(file, bytes);
    const durationSeconds = Math.max(0, (bytes.length - 44) / (24000 * 2));
    rows.push({ voice, latencyMs: Math.round(latencyMs), bytes: bytes.length, durationSeconds: Number(durationSeconds.toFixed(2)), file: `samples/kokoro/${voice}.wav` });
    console.log(`${voice.padEnd(14)} ${String(Math.round(latencyMs)).padStart(6)} ms  ${String(bytes.length).padStart(8)} bytes  ${durationSeconds.toFixed(2)}s`);
  }
  await writeFile(join(outputDir, "benchmark.json"), `${JSON.stringify({ text, sampleRate: 24000, rows }, null, 2)}\n`);
  console.log(`\nSamples written to samples/kokoro/`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});