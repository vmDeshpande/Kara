import { KaraError } from "../core/errors/index.js";
import type { SpeechToTextProvider, SpeechToTextRequest, SpeechToTextResult, TextToSpeechProvider, TextToSpeechRequest, TextToSpeechResult, VoiceAudioMediaType } from "./types.js";

export interface OpenAICompatibleVoiceConfiguration {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly apiKeyEnv?: string;
  readonly apiKey?: string;
  readonly sttModelId?: string;
  readonly ttsModelId?: string;
}

export class OpenAICompatibleVoiceProvider implements SpeechToTextProvider, TextToSpeechProvider {
  readonly id: string;
  readonly name: string;
  readonly local = false;
  readonly formats: readonly ("audio/wav" | "audio/mpeg" | "audio/ogg")[] = ["audio/wav", "audio/mpeg", "audio/ogg"];
  readonly voices: readonly { readonly id: string; readonly name: string; readonly language?: string }[] = [];
  constructor(private readonly configuration: OpenAICompatibleVoiceConfiguration) {
    this.id = configuration.id;
    this.name = configuration.name;
  }

  async transcribe(request: SpeechToTextRequest, options: { readonly signal?: AbortSignal } = {}): Promise<SpeechToTextResult> {
    if (!this.configuration.sttModelId) throw new KaraError("No STT model is configured for the voice provider.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "configure-stt" });
    const form = new FormData();
    form.set("model", this.configuration.sttModelId);
    form.set("file", new Blob([new Uint8Array(request.audio.data)], { type: request.audio.mediaType }), `audio.${extensionFor(request.audio.mediaType)}`);
    if (request.language) form.set("language", request.language);
    const response = await fetch(`${this.configuration.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: this.headers(),
      body: form,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) throw new KaraError("The remote STT provider failed.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "transcribe" });
    const body = await response.json() as { text?: unknown; language?: unknown };
    if (typeof body.text !== "string") throw new KaraError("The remote STT provider returned invalid output.", "VOICE_UNSUPPORTED_FORMAT", { component: "voice", operation: "transcribe" });
    return { text: body.text, ...(typeof body.language === "string" ? { language: body.language } : {}) };
  }

  async synthesize(request: TextToSpeechRequest, options: { readonly signal?: AbortSignal } = {}): Promise<TextToSpeechResult> {
    if (!this.configuration.ttsModelId) throw new KaraError("No TTS model is configured for the voice provider.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "configure-tts" });
    const format = request.format ?? "audio/mpeg";
    const response = await fetch(`${this.configuration.baseUrl.replace(/\/$/, "")}/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...this.headers() },
      body: JSON.stringify({ model: this.configuration.ttsModelId, input: request.text, ...(request.voiceId ? { voice: request.voiceId } : {}), speed: request.speed ?? 1, response_format: format === "audio/wav" ? "wav" : format === "audio/ogg" ? "opus" : "mp3" }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) throw new KaraError("The remote TTS provider failed.", "VOICE_PROVIDER_UNAVAILABLE", { component: "voice", operation: "synthesize" });
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.byteLength) throw new KaraError("The remote TTS provider returned empty audio.", "VOICE_UNSUPPORTED_FORMAT", { component: "voice", operation: "synthesize" });
    return { data, mediaType: format };
  }

  async dispose(): Promise<void> {}

  private headers(): Record<string, string> {
    const key = this.configuration.apiKey ?? (this.configuration.apiKeyEnv ? process.env[this.configuration.apiKeyEnv] : undefined);
    return key ? { Authorization: `Bearer ${key}` } : {};
  }
}

function extensionFor(mediaType: VoiceAudioMediaType): string {
  if (mediaType === "audio/wav") return "wav";
  if (mediaType === "audio/mp4") return "mp4";
  if (mediaType === "audio/mpeg") return "mp3";
  if (mediaType === "audio/ogg") return "ogg";
  return "webm";
}
