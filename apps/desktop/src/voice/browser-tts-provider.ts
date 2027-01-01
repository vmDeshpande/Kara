import type { TextToSpeechProvider } from "./types";

export class BrowserTextToSpeechProvider implements TextToSpeechProvider {
  readonly name = "browser-synthesis" as const;
  get voices(): readonly SpeechSynthesisVoice[] { return typeof speechSynthesis === "undefined" ? [] : speechSynthesis.getVoices(); }

  async synthesize(text: string, options: { readonly voiceId?: string; readonly speed?: number; readonly signal?: AbortSignal } = {}): Promise<{ readonly stop: () => void; readonly completed: Promise<void> }> {
    if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") throw new Error("Speech playback is unavailable in this browser.");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = options.speed ?? 1;
    if (options.voiceId) utterance.voice = this.voices.find((voice) => voice.voiceURI === options.voiceId) ?? null;
    let settled = false;
    let resolveCompleted: () => void;
    let rejectCompleted: (error: Error) => void;
    const completed = new Promise<void>((resolve, reject) => { resolveCompleted = resolve; rejectCompleted = reject; });
    utterance.onend = () => { if (!settled) { settled = true; resolveCompleted(); } };
    utterance.onerror = (event) => { if (!settled) { settled = true; rejectCompleted(new Error(`Speech playback failed: ${event.error}`)); } };
    const stop = () => speechSynthesis.cancel();
    const abort = () => stop();
    options.signal?.addEventListener("abort", abort, { once: true });
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
    return { stop, completed: completed.finally(() => options.signal?.removeEventListener("abort", abort)) };
  }

  stop(): void { if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel(); }
}
