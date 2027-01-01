import { KaraError } from "../core/errors/index.js";
import type { SpeechToTextProvider, TextToSpeechProvider } from "./types.js";

export class VoiceProviderRegistry {
  readonly #stt = new Map<string, SpeechToTextProvider>();
  readonly #tts = new Map<string, TextToSpeechProvider>();

  registerSTT(provider: SpeechToTextProvider): void {
    if (this.#stt.has(provider.id)) throw new KaraError("Voice STT provider ID is already registered.", "INVALID_CONFIGURATION", { component: "voice", operation: "register" });
    this.#stt.set(provider.id, provider);
  }

  registerTTS(provider: TextToSpeechProvider): void {
    if (this.#tts.has(provider.id)) throw new KaraError("Voice TTS provider ID is already registered.", "INVALID_CONFIGURATION", { component: "voice", operation: "register" });
    this.#tts.set(provider.id, provider);
  }

  getSTT(id: string): SpeechToTextProvider | undefined { return this.#stt.get(id); }
  getTTS(id: string): TextToSpeechProvider | undefined { return this.#tts.get(id); }
  listSTT(): readonly SpeechToTextProvider[] { return [...this.#stt.values()]; }
  listTTS(): readonly TextToSpeechProvider[] { return [...this.#tts.values()]; }

  async dispose(): Promise<void> {
    await Promise.all([...this.#stt.values()].map((provider) => provider.dispose()));
    await Promise.all([...this.#tts.values()].map((provider) => provider.dispose()));
  }
}
