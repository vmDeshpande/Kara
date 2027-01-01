import { BrowserTextToSpeechProvider } from "./browser-tts-provider";
import { KokoroTextToSpeechProvider, type KokoroStatus } from "./kokoro-tts-provider";
import type { SpeechSynthesisOptions, TextToSpeechProvider, VoiceEngine } from "./types";

export interface VoiceManagerStatus {
  readonly preferred: VoiceEngine;
  readonly provider: string;
  readonly kokoro: KokoroStatus;
  readonly browser: { readonly name: string };
}

export class VoiceProviderManager implements TextToSpeechProvider {
  get name(): string { return this.#current.name; }
  #kokoro: KokoroTextToSpeechProvider;
  #browser: BrowserTextToSpeechProvider;
  #preferred: VoiceEngine;
  #current: TextToSpeechProvider;
  #listeners = new Set<(voices: readonly SpeechSynthesisVoice[]) => void>();

  constructor(kokoro: KokoroTextToSpeechProvider, browser: BrowserTextToSpeechProvider, preferred: VoiceEngine = "kokoro") {
    this.#kokoro = kokoro;
    this.#browser = browser;
    this.#preferred = preferred;
    this.#current = preferred === "kokoro" ? kokoro : browser;
    this.#subscribe(kokoro);
    this.#subscribe(browser);
  }

  get voices(): readonly SpeechSynthesisVoice[] { return this.#current.voices; }

  getVoices(): readonly SpeechSynthesisVoice[] { return this.#current.voices; }

  async synthesize(text: string, options: SpeechSynthesisOptions = {}): Promise<{ readonly stop: () => void; readonly completed: Promise<void> }> {
    if (this.#current === this.#kokoro) {
      if (!this.#kokoro.isReady()) {
        this.#current = this.#browser;
        this.#notify();
        return this.#browser.synthesize(text, options);
      }
      try {
        return await this.#kokoro.synthesize(text, options);
      } catch (cause) {
        if (this.#kokoro.isReady()) throw cause;
        this.#current = this.#browser;
        this.#notify();
        return this.#browser.synthesize(text, options);
      }
    }
    return this.#current.synthesize(text, options);
  }

  stop(): void { this.#current.stop(); }

  async setPreferred(engine: VoiceEngine): Promise<void> {
    this.#preferred = engine;
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.#preferred === "kokoro") {
      await this.#kokoro.initialize();
      if (this.#kokoro.isReady()) {
        this.#current = this.#kokoro;
        this.#notify();
        return;
      }
    }
    this.#current = this.#browser;
    this.#notify();
  }

  async getStatus(): Promise<VoiceManagerStatus> {
    const kokoro = await this.#kokoro.getStatus();
    return { preferred: this.#preferred, provider: this.#current.name, kokoro, browser: { name: this.#browser.name } };
  }

  onVoicesChanged(callback: (voices: readonly SpeechSynthesisVoice[]) => void): () => void {
    this.#listeners.add(callback);
    callback(this.#current.voices);
    return () => this.#listeners.delete(callback);
  }

  #subscribe(provider: TextToSpeechProvider): void {
    provider.onVoicesChanged?.((voices) => {
      if (provider === this.#current) this.#notify(voices);
    });
  }

  #notify(voices: readonly SpeechSynthesisVoice[] = this.#current.voices): void {
    for (const listener of this.#listeners) listener(voices);
  }
}