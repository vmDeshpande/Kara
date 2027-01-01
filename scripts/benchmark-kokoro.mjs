import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const baseUrl = process.env.KOKORO_URL ?? "http://127.0.0.1:8765";
const text = process.env.KOKORO_SAMPLE_TEXT ?? "Kara here. This is a short sample so you can compare these voices.";
const voices = ["af_heart", "af_bella", "af_sarah", "bf_emma", "bf_isabella"];
const outputFile = process.env.KOKORO_BENCHMARK_OUTPUT ?? "benchmark-steady.json";
const repetitions = Number(process.env.KOKORO_BENCHMARK_REPEATS ?? 3);
const warmup = Number(process.env.KOKORO_BENCHMARK_WARMUP ?? 1);
const sampleRate = 24000;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

async function synthesize(voice) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, speed: 1 }),
  });
  const latencyMs = performance.now() - started;
  if (!response.ok) throw new Error(`${voice} failed: ${response.status} ${await response.text()}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const durationSeconds = Math.max(0, (bytes.length - 44) / (sampleRate * 2));
  return { latencyMs, bytes: bytes.length, durationSeconds };
}

async function metrics() {
  const response = await fetch(`${baseUrl}/metrics`);
  if (!response.ok) return null;
  return response.json();
}

async function measureVoice(voice) {
  for (let index = 0; index < warmup; index += 1) await synthesize(voice);

  const attempts = [];
  let peakRssMb = 0;
  let peakCpuPercent = 0;
  let polling = true;
  const poll = setInterval(async () => {
    if (!polling) return;
    const current = await metrics();
    if (!current) return;
    peakRssMb = Math.max(peakRssMb, current.rss_mb ?? 0);
    peakCpuPercent = Math.max(peakCpuPercent, current.cpu_percent ?? 0);
  }, 100);

  for (let index = 0; index < repetitions; index += 1) {
    attempts.push(await synthesize(voice));
  }
  polling = false;
  clearInterval(poll);
  const final = await metrics();
  if (final) {
    peakRssMb = Math.max(peakRssMb, final.rss_mb ?? 0);
    peakCpuPercent = Math.max(peakCpuPercent, final.cpu_percent ?? 0);
  }

  const latencies = attempts.map((attempt) => attempt.latencyMs);
  const rtfs = attempts.map((attempt) => attempt.durationSeconds / (attempt.latencyMs / 1000));
  return {
    voice,
    attempts: attempts.map((attempt) => ({
      latencyMs: Math.round(attempt.latencyMs),
      bytes: attempt.bytes,
      durationSeconds: Number(attempt.durationSeconds.toFixed(2)),
      rtf: Number(attempt.durationSeconds / (attempt.latencyMs / 1000)).toFixed(2),
    })),
    medianLatencyMs: Math.round(median(latencies)),
    minLatencyMs: Math.round(Math.min(...latencies)),
    maxLatencyMs: Math.round(Math.max(...latencies)),
    medianDurationSeconds: Number(median(attempts.map((attempt) => attempt.durationSeconds)).toFixed(2)),
    medianRtf: Number(median(rtfs).toFixed(2)),
    peakRssMb: Number(peakRssMb.toFixed(1)),
    peakCpuPercent: Number(peakCpuPercent.toFixed(1)),
  };
}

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

  const rows = [];
  for (const voice of voices) rows.push(await measureVoice(voice));

  const result = {
    text,
    sampleRate,
    repetitions,
    warmup,
    generatedAt: new Date().toISOString(),
    rows,
    summary: {
      medianRtf: Number(median(rows.map((row) => row.medianRtf)).toFixed(2)),
      peakRssMb: Math.max(...rows.map((row) => row.peakRssMb)),
      peakCpuPercent: Math.max(...rows.map((row) => row.peakCpuPercent)),
    },
  };

  const outputDir = join(root, "samples", "kokoro");
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, outputFile), `${JSON.stringify(result, null, 2)}\n`);

  for (const row of rows) {
    console.log(
      `${row.voice.padEnd(14)} median ${String(row.medianLatencyMs).padStart(5)} ms  ` +
        `RTF ${String(row.medianRtf).padStart(4)}  peak RSS ${String(row.peakRssMb).padStart(6)} MB  ` +
        `peak CPU ${String(row.peakCpuPercent).padStart(5)}%`,
    );
  }
  console.log(`\nBenchmark written to samples/kokoro/${outputFile}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});