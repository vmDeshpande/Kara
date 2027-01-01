import { normalizeForSpeech, planSpeechChunks } from "./speech-text.js";
import type { SpeechSynthesisOptions, TextToSpeechProvider } from "./types.js";

const FEMININE_NAME_PATTERNS = [
  /female/i,
  /woman/i,
  /zira/i,
  /hazel/i,
  /susan/i,
  /aria/i,
  /jenny/i,
  /sara/i,
  /samantha/i,
  /victoria/i,
  /karen/i,
  /moira/i,
  /tessa/i,
  /fiona/i,
  /serena/i,
  /google uk english female/i,
];

const MASCULINE_NAME_PATTERNS = [/male/i, /david/i, /mark/i, /james/i, /george/i, /alex/i];

const LANGUAGES: Record<string, string> = { "en-us": "en", "en-gb": "en", "en-au": "en", "en-ca": "en", "en-in": "en" };

function languageBase(lang: string | undefined): string {
  if (!lang) return "";
  const normalized = lang.toLowerCase();
  return LANGUAGES[normalized] ?? normalized.split("-")[0] ?? "";
}

function matchesLanguage(voiceLang: string, requested: string): boolean {
  const base = languageBase(requested);
  const voiceBase = languageBase(voiceLang);
  return Boolean(base) && (voiceLang.toLowerCase() === requested.toLowerCase() || voiceBase === base);
}

function scoreVoice(voice: SpeechSynthesisVoice, requestedLanguage?: string): number {
  let score = 0;
  if (requestedLanguage && matchesLanguage(voice.lang, requestedLanguage)) score += 120;
  else if (/^en/i.test(voice.lang)) score += 80;
  if (FEMININE_NAME_PATTERNS.some((pattern) => pattern.test(voice.name))) score += 50;
  if (MASCULINE_NAME_PATTERNS.some((pattern) => pattern.test(voice.name))) score -= 100;
  if (voice.localService) score += 10;
  if (voice.default) score += 5;
  if (/google|microsoft|apple/i.test(voice.name)) score += 5;
  return score;
}

/**
 * Voice metadata in the Web Speech API does not expose gender or measured quality.
 * These heuristics prefer plausible female-presenting English names and locally
 * installed/default voices, but the caller must verify the result by listening.
 */
export function findPreferredVoice(voices: readonly SpeechSynthesisVoice[], language?: string): SpeechSynthesisVoice | undefined {
  if (voices.length === 0) return undefined;
  const requestedBase = language ? languageBase(language) : "";
  const pool = requestedBase
    ? voices.filter((voice) => matchesLanguage(voice.lang, language!))
    : voices.filter((voice) => /^en/i.test(voice.lang));
  const candidates = pool.length > 0 ? pool : voices;
  return [...candidates].sort((a, b) => scoreVoice(b, language) - scoreVoice(a, language))[0];
}

export function findPreferredFeminineVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  return findPreferredVoice(voices);
}

function sameVoices(a: readonly SpeechSynthesisVoice[], b: readonly SpeechSynthesisVoice[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((voice, index) => {
    const other = b[index];
    return other && voice.voiceURI === other.voiceURI && voice.name === other.name && voice.lang === other.lang && voice.localService === other.localService && voice.default === other.default;
  });
}

function pauseFor(chunk: string): number {
  return /[.!?…]["')\]]?$/.test(chunk) ? 260 : 140;
}

export class BrowserTextToSpeechProvider implements TextToSpeechProvider {
  readonly name = "browser-synthesis" as const;
  #voices: SpeechSynthesisVoice[] = [];
  #selectedVoiceId: string | undefined;
  #listeners = new Set<(voices: readonly SpeechSynthesisVoice[]) => void>();
  #run = 0;
  #activeFinish: (() => void) | undefined;
  #activeCompleted: Promise<void> | undefined;
  #lastSpeechKey: string | undefined;
  #lastSettledAt = 0;

  constructor() {
    this.#loadVoices();
    if (typeof speechSynthesis !== "undefined") {
      const handleVoicesChanged = () => this.#loadVoices();
      if (typeof speechSynthesis.addEventListener === "function") speechSynthesis.addEventListener("voiceschanged", handleVoicesChanged);
      speechSynthesis.onvoiceschanged = handleVoicesChanged;
    }
    try {
      this.#selectedVoiceId = typeof localStorage !== "undefined" ? localStorage.getItem("kara.tts.voiceId") ?? undefined : undefined;
    } catch {
      this.#selectedVoiceId = undefined;
    }
  }

  get voices(): readonly SpeechSynthesisVoice[] { return this.#voices; }

  refreshVoices(): void { this.#loadVoices(); }

  getVoices(): readonly SpeechSynthesisVoice[] { return this.#voices; }

  #loadVoices(): void {
    if (typeof speechSynthesis === "undefined") return;
    const next = speechSynthesis.getVoices();
    if (sameVoices(next, this.#voices)) return;
    this.#voices = [...next];
    for (const listener of this.#listeners) listener(this.#voices);
  }

  onVoicesChanged(callback: (voices: readonly SpeechSynthesisVoice[]) => void): () => void {
    this.#listeners.add(callback);
    callback(this.#voices);
    return () => this.#listeners.delete(callback);
  }

  get selectedVoiceId(): string | undefined { return this.#selectedVoiceId; }

  get selectedVoice(): SpeechSynthesisVoice | undefined {
    if (this.#selectedVoiceId) {
      const found = this.#voices.find((voice) => voice.voiceURI === this.#selectedVoiceId);
      if (found) return found;
    }
    return findPreferredVoice(this.#voices);
  }

  selectVoice(voiceId: string | undefined): void {
    this.#selectedVoiceId = voiceId;
    try {
      if (typeof localStorage !== "undefined") {
        if (voiceId) localStorage.setItem("kara.tts.voiceId", voiceId);
        else localStorage.removeItem("kara.tts.voiceId");
      }
    } catch {
      // Storage can be unavailable; voice selection still works for this session.
    }
  }

  #resolveVoice(voiceId: string | undefined, language: string | undefined): SpeechSynthesisVoice | undefined {
    if (voiceId) {
      const explicit = this.#voices.find((voice) => voice.voiceURI === voiceId);
      if (explicit) return explicit;
    }
    return findPreferredVoice(this.#voices, language);
  }

  async synthesize(text: string, options: SpeechSynthesisOptions = {}): Promise<{ readonly stop: () => void; readonly completed: Promise<void> }> {
    if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") throw new Error("Speech playback is unavailable in this browser.");
    const chunks = planSpeechChunks(normalizeForSpeech(text));
    if (chunks.length === 0) return { stop: () => undefined, completed: Promise.resolve() };
    const key = JSON.stringify([normalizeForSpeech(text), options.voiceId ?? null, options.language ?? null, options.speed ?? null, options.pitch ?? null, options.volume ?? null]);
    const now = Date.now();
    const duplicateCompleted = this.#activeCompleted ?? (key === this.#lastSpeechKey && now - this.#lastSettledAt < 2_000 ? Promise.resolve() : undefined);
    if (duplicateCompleted) return { stop: () => undefined, completed: duplicateCompleted };

    this.#activeFinish?.();
    this.#lastSpeechKey = key;
    const run = ++this.#run;
    let stopped = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveCompleted: () => void = () => undefined;
    let rejectCompleted: (error: Error) => void = () => undefined;
    const completed = new Promise<void>((resolve, reject) => { resolveCompleted = resolve; rejectCompleted = reject; });
    this.#activeCompleted = completed;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      if (this.#activeFinish === finish) {
        this.#activeFinish = undefined;
        this.#activeCompleted = undefined;
      }
      this.#lastSettledAt = Date.now();
      if (timer) clearTimeout(timer);
      speechSynthesis.cancel();
      if (error) rejectCompleted(error);
      else resolveCompleted();
    };
    this.#activeFinish = finish;

    const stop = (): void => finish();
    const abort = (): void => finish();
    options.signal?.addEventListener("abort", abort, { once: true });

    const voice = this.#resolveVoice(options.voiceId, options.language);
    const rate = options.speed !== undefined && Number.isFinite(options.speed) ? Math.min(4, Math.max(0.1, options.speed)) : 1;
    const pitch = options.pitch !== undefined && Number.isFinite(options.pitch) ? Math.min(2, Math.max(0, options.pitch)) : 1;
    const volume = options.volume !== undefined && Number.isFinite(options.volume) ? Math.min(1, Math.max(0, options.volume)) : 1;
    let index = 0;

    const speakNext = (): void => {
      if (stopped || run !== this.#run) return;
      if (index >= chunks.length) {
        finish();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunks[index]);
      if (options.language) utterance.lang = options.language;
      else if (voice) utterance.lang = voice.lang;
      utterance.rate = rate;
      utterance.pitch = pitch;
      utterance.volume = volume;
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        if (stopped || run !== this.#run) return;
        index += 1;
        if (index >= chunks.length) {
          finish();
          return;
        }
        timer = setTimeout(speakNext, pauseFor(chunks[index - 1] ?? ""));
      };
      utterance.onerror = (event) => {
        if (stopped || run !== this.#run) return;
        finish(new Error(`Speech playback failed: ${event.error}`));
      };
      speechSynthesis.speak(utterance);
    };

    speakNext();
    return { stop, completed: completed.finally(() => options.signal?.removeEventListener("abort", abort)) };
  }

  stop(): void { this.#activeFinish?.(); }

  preview(voiceId: string, text = "Hello, I am Kara."): void {
    void this.synthesize(text, { voiceId });
  }
}