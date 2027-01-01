import { normalizeForSpeech, planSpeechChunks } from "./speech-text.js";
import type { SpeechSynthesisOptions, TextToSpeechProvider } from "./types.js";

export interface KokoroStatus {
  readonly available: boolean;
  readonly ready: boolean;
  readonly baseUrl: string;
  readonly voices: readonly string[];
  readonly error?: string | undefined;
  readonly latencyMs?: number | undefined;
}

export interface AudioHandle {
  play(): Promise<void>;
  stop(): void;
}

export type AudioPlayer = (blob: Blob) => AudioHandle;

export interface KokoroTextToSpeechOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly audioPlayer?: AudioPlayer;
}

const DEFAULT_BASE_URL = "http://127.0.0.1:8765";
const DEFAULT_TIMEOUT_MS = 120_000;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function defaultAudioPlayer(blob: Blob): AudioHandle {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  let settled = false;
  let resolvePlay: () => void = () => undefined;
  let rejectPlay: (error: unknown) => void = () => undefined;
  const played = new Promise<void>((resolve, reject) => {
    resolvePlay = resolve;
    rejectPlay = reject;
  });
  const finish = (error?: unknown): void => {
    if (settled) return;
    settled = true;
    URL.revokeObjectURL(url);
    if (error) rejectPlay(error);
    else resolvePlay();
  };
  audio.addEventListener("ended", () => finish(), { once: true });
  audio.addEventListener("error", () => finish(new Error("Kokoro audio playback failed.")), { once: true });
  return {
    play: async () => {
      void audio.play().catch((error: unknown) => finish(error));
      return played;
    },
    stop: () => {
      audio.pause();
      finish();
    },
  };
}

export class KokoroTextToSpeechProvider implements TextToSpeechProvider {
  readonly name = "kokoro" as const;
  #baseUrl: string;
  #fetch: typeof fetch;
  #timeoutMs: number;
  #audioPlayer: AudioPlayer;
  #voiceIds: readonly string[] = [];
  #ready = false;
  #error: string | undefined;
  #latencyMs: number | undefined;
  #run = 0;
  #activeFinish: (() => void) | undefined;
  #activeCompleted: Promise<void> | undefined;
  #abort: AbortController | undefined;
  #lastSpeechKey: string | undefined;
  #lastSettledAt = 0;

  constructor(options: KokoroTextToSpeechOptions = {}) {
    const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    const parsed = new URL(baseUrl);
    if (!LOCAL_HOSTS.has(parsed.hostname)) throw new Error("Kokoro sidecar must be bound to localhost.");
    this.#baseUrl = parsed.origin;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#audioPlayer = options.audioPlayer ?? defaultAudioPlayer;
  }

  get voices(): readonly SpeechSynthesisVoice[] {
    return this.#voiceIds.map((id) => ({ voiceURI: id, name: id.replace(/_/g, " "), lang: "en", localService: true, default: false }) as SpeechSynthesisVoice);
  }

  getVoices(): readonly string[] { return this.#voiceIds; }

  async initialize(): Promise<KokoroStatus> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const response = await this.#fetch(`${this.#baseUrl}/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`Kokoro health check returned HTTP ${response.status}`);
      const body = (await response.json()) as { ready?: boolean; voices?: readonly string[]; error?: string };
      this.#ready = Boolean(body.ready);
      this.#voiceIds = body.voices ?? [];
      this.#error = body.error;
      return this.getStatus();
    } catch (cause) {
      this.#ready = false;
      this.#error = cause instanceof Error ? cause.message : String(cause);
      return this.getStatus();
    }
  }

  async getStatus(): Promise<KokoroStatus> {
    return {
      available: this.#ready,
      ready: this.#ready,
      baseUrl: this.#baseUrl,
      voices: this.#voiceIds,
      error: this.#error,
      latencyMs: this.#latencyMs,
    };
  }

  isReady(): boolean {
    return this.#ready;
  }

  async synthesize(text: string, options: SpeechSynthesisOptions = {}): Promise<{ readonly stop: () => void; readonly completed: Promise<void> }> {
    const normalized = normalizeForSpeech(text);
    if (!normalized) return { stop: () => undefined, completed: Promise.resolve() };
    const voiceId = options.voiceId;
    if (!voiceId) throw new Error("No Kokoro voice selected. Choose a voice in the Voice settings.");
    const speed = clamp(options.speed ?? 1, 0.5, 2, 1);
    const key = JSON.stringify([normalized, voiceId, speed]);
    const now = Date.now();
    const duplicate = this.#activeCompleted ?? (key === this.#lastSpeechKey && now - this.#lastSettledAt < 2_000 ? Promise.resolve() : undefined);
    if (duplicate) return { stop: () => undefined, completed: duplicate };

    this.#activeFinish?.();
    this.#lastSpeechKey = key;
    const run = ++this.#run;
    let stopped = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveCompleted: () => void = () => undefined;
    let rejectCompleted: (error: Error) => void = () => undefined;
    const completed = new Promise<void>((resolve, reject) => {
      resolveCompleted = resolve;
      rejectCompleted = reject;
    });
    this.#activeCompleted = completed;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      if (this.#activeFinish === finish) {
        this.#activeFinish = undefined;
        this.#activeCompleted = undefined;
      }
      this.#lastSettledAt = Date.now();
      this.#abort?.abort();
      this.#abort = undefined;
      if (timer) clearTimeout(timer);
      if (error) rejectCompleted(error);
      else resolveCompleted();
    };
    this.#activeFinish = finish;

    const stop = (): void => finish();
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), this.#timeoutMs);
    const external = options.signal;
    const onExternalAbort = (): void => controller.abort();
    external?.addEventListener("abort", onExternalAbort, { once: true });
    this.#abort = controller;

    const chunks = planSpeechChunks(normalized);
    let index = 0;

    const playNext = async (): Promise<void> => {
      if (stopped || run !== this.#run) return;
      if (index >= chunks.length) {
        finish();
        return;
      }
      const chunk = chunks[index];
      if (!chunk) {
        finish();
        return;
      }
      try {
        const blob = await this.#requestAudio(chunk, voiceId, speed, controller.signal);
        if (stopped || run !== this.#run) return;
        const handle = this.#audioPlayer(blob);
        index += 1;
        await handle.play();
        if (stopped || run !== this.#run) return;
        timer = setTimeout(playNext, 140);
      } catch (cause) {
        if (stopped || run !== this.#run) return;
        finish(cause instanceof Error ? cause : new Error(String(cause)));
      }
    };

    void playNext();
    return {
      stop,
      completed: completed.finally(() => {
        clearTimeout(timeoutTimer);
        external?.removeEventListener("abort", onExternalAbort);
        if (this.#abort === controller) this.#abort = undefined;
      }),
    };
  }

  async #requestAudio(text: string, voiceId: string, speed: number, signal: AbortSignal): Promise<Blob> {
    const started = performance.now();
    const response = await this.#fetch(`${this.#baseUrl}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "audio/wav" },
      body: JSON.stringify({ text, voice: voiceId, speed }),
      signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Kokoro TTS failed (${response.status}): ${detail.slice(0, 300)}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const header = new TextDecoder().decode(bytes.subarray(0, 12));
    if (!header.startsWith("RIFF") || !header.includes("WAVE")) {
      throw new Error("Kokoro returned an unsupported audio format (expected WAV).");
    }
    this.#latencyMs = performance.now() - started;
    return new Blob([bytes], { type: "audio/wav" });
  }

  stop(): void {
    this.#activeFinish?.();
  }

  preview(voiceId: string, text = "Hello, I am Kara."): void {
    void this.synthesize(text, { voiceId });
  }
}