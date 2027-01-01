import type { SpeechToTextProvider } from "./types";

interface BrowserRecognitionEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<{ readonly isFinal: boolean; readonly 0: { readonly transcript: string; readonly confidence: number } }>;
}

interface BrowserRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserRecognitionEvent) => void) | null;
  onerror: ((event: { readonly error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => BrowserRecognition;

export class BrowserSpeechToTextProvider implements SpeechToTextProvider {
  readonly name = "browser-speech" as const;
  readonly local = false;
  #recognition: BrowserRecognition | undefined;

  async start(language = "en-US", options: { readonly signal?: AbortSignal } = {}): Promise<{ readonly finish: () => Promise<string>; readonly cancel: () => void }> {
    const browserWindow = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Recognition = browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition;
    if (!Recognition) throw new Error("Speech recognition is unavailable in this browser.");
    const recognition = new Recognition();
    this.#recognition = recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = language;
    let finalText = "";
    let interimText = "";
    let failure: Error | undefined;
    let resolveFinish: ((text: string) => void) | undefined;
    let resolveEnd: (() => void) | undefined;
    const ended = new Promise<void>((resolve) => { resolveEnd = resolve; });
    const result = new Promise<string>((resolve) => { resolveFinish = resolve; });
    recognition.onresult = (event) => {
      let nextFinal = "";
      let nextInterim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const item = event.results[index];
        if (!item) continue;
        if (item.isFinal) nextFinal += item[0].transcript;
        else nextInterim += item[0].transcript;
      }
      finalText += nextFinal;
      interimText = nextInterim;
    };
    recognition.onerror = (event) => { failure = new Error(`Speech recognition failed: ${event.error}`); };
    recognition.onend = () => resolveEnd?.();
    const abort = () => recognition.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    try { recognition.start(); } catch (error) { throw error instanceof Error ? error : new Error("Speech recognition could not start."); }
    return {
      finish: async () => {
        recognition.stop();
        await ended;
        options.signal?.removeEventListener("abort", abort);
        if (failure) throw failure;
        const text = `${finalText}${interimText}`.trim();
        resolveFinish?.(text);
        return text;
      },
      cancel: () => {
        recognition.abort();
        options.signal?.removeEventListener("abort", abort);
      },
    };
  }

  dispose(): void { this.#recognition?.abort(); this.#recognition = undefined; }
}
