import { KaraError } from "../core/errors/index.js";
import type { VoiceProviderRegistry } from "./voice-provider-registry.js";
import type { SpeechToTextRequest, SpeechToTextResult, TextToSpeechRequest, TextToSpeechResult } from "./types.js";

export interface VoiceSessionConfiguration {
  readonly enabled: boolean;
  readonly sttProviderId?: string;
  readonly ttsProviderId?: string;
  readonly maxRecordingMs: number;
  readonly maxAudioBytes: number;
  readonly maxConcurrentOperations: number;
  readonly language?: string;
  readonly speechSpeed: number;
}

export class VoiceSessionManager {
  readonly #active = new Map<string, AbortController>();
  #operationCount = 0;
  readonly #waiters: Array<() => void> = [];

  constructor(private readonly providers: VoiceProviderRegistry, readonly configuration: VoiceSessionConfiguration) {}

  async transcribe(request: SpeechToTextRequest, options: { readonly signal?: AbortSignal } = {}): Promise<SpeechToTextResult> {
    if (!this.configuration.enabled) throw new KaraError("Voice processing is disabled.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "authorize" });
    if (!this.configuration.sttProviderId) throw new KaraError("No STT provider is configured.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "transcribe" });
    if (request.audio.durationMs > this.configuration.maxRecordingMs) throw new KaraError("Recorded audio exceeds the configured duration limit.", "VOICE_AUDIO_LIMIT", { component: "voice", operation: "transcribe" });
    if (request.audio.data.byteLength > this.configuration.maxAudioBytes) throw new KaraError("Recorded audio exceeds the configured byte limit.", "VOICE_AUDIO_LIMIT", { component: "voice", operation: "transcribe" });
    const provider = this.providers.getSTT(this.configuration.sttProviderId);
    if (!provider) throw new KaraError("The configured STT provider is unavailable.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "transcribe", resourceId: this.configuration.sttProviderId });
    if (!provider.formats.includes(request.audio.mediaType)) throw new KaraError("The STT provider does not support this audio format.", "VOICE_UNSUPPORTED_FORMAT", { component: "voice", operation: "transcribe" });
    await this.reserve(options.signal);
    try {
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      const language = request.language ?? this.configuration.language;
      try { return await provider.transcribe({ ...request, ...(language === undefined ? {} : { language }) }, { signal: controller.signal }); }
      finally { options.signal?.removeEventListener("abort", abort); }
    } finally {
      this.release();
    }
  }

  async synthesize(request: TextToSpeechRequest, options: { readonly signal?: AbortSignal } = {}): Promise<TextToSpeechResult> {
    if (!this.configuration.enabled) throw new KaraError("Voice processing is disabled.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "authorize" });
    if (!this.configuration.ttsProviderId) throw new KaraError("No TTS provider is configured.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "synthesize" });
    if (!request.text.trim()) throw new KaraError("TTS text cannot be empty.", "VOICE_INVALID_REQUEST", { component: "voice", operation: "synthesize" });
    const provider = this.providers.getTTS(this.configuration.ttsProviderId);
    if (!provider) throw new KaraError("The configured TTS provider is unavailable.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "synthesize", resourceId: this.configuration.ttsProviderId });
    await this.reserve(options.signal);
    try {
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      const language = request.language ?? this.configuration.language;
      try { return await provider.synthesize({ ...request, ...(language === undefined ? {} : { language }), speed: request.speed ?? this.configuration.speechSpeed }, { signal: controller.signal }); }
      finally { options.signal?.removeEventListener("abort", abort); }
    } finally {
      this.release();
    }
  }

  get status(): { readonly enabled: boolean; readonly sttProviderId?: string; readonly ttsProviderId?: string; readonly maxRecordingMs: number; readonly maxAudioBytes: number; readonly language?: string; readonly speechSpeed: number } {
    return { enabled: this.configuration.enabled, ...(this.configuration.sttProviderId ? { sttProviderId: this.configuration.sttProviderId } : {}), ...(this.configuration.ttsProviderId ? { ttsProviderId: this.configuration.ttsProviderId } : {}), maxRecordingMs: this.configuration.maxRecordingMs, maxAudioBytes: this.configuration.maxAudioBytes, ...(this.configuration.language ? { language: this.configuration.language } : {}), speechSpeed: this.configuration.speechSpeed };
  }

  private reserve(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new KaraError("Voice operation was cancelled.", "CANCELLED", { component: "voice", operation: "reserve" }));
    if (this.#operationCount < this.configuration.maxConcurrentOperations) { this.#operationCount += 1; return Promise.resolve(); }
    return new Promise((resolve, reject) => {
      const next = () => { this.#operationCount += 1; resolve(); };
      this.#waiters.push(next);
      signal?.addEventListener("abort", () => reject(new KaraError("Voice operation was cancelled.", "CANCELLED", { component: "voice", operation: "reserve" })), { once: true });
    });
  }

  private release(): void {
    this.#operationCount -= 1;
    const next = this.#waiters.shift();
    if (next) next();
  }
}
