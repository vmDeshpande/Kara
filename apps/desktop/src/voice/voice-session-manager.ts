import type { MicrophoneDevice, SpeechToTextProvider, SpeechSynthesisOptions, TextToSpeechProvider, VoiceCaptureProvider, VoiceCaptureSession } from "./types";
import { normalizeForSpeech } from "./speech-text";

export class DesktopVoiceSessionManager {
  #captureStop: (() => Promise<VoiceCaptureSession | undefined>) | undefined;
  #sttSession: { readonly finish: () => Promise<string>; readonly cancel: () => void } | undefined;
  #ttsStop: (() => void) | undefined;
  #ttsCompleted: Promise<void> | undefined;
  #ttsText: string | undefined;
  #lastSpeechKey: string | undefined;
  #lastSpokenAt = 0;

  constructor(private readonly capture: VoiceCaptureProvider, private readonly stt: SpeechToTextProvider, private readonly tts: TextToSpeechProvider) {}

  async devices(): Promise<readonly MicrophoneDevice[]> { return this.capture.enumerateDevices(); }

  async start(deviceId: string | undefined, language: string, maxRecordingMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new DOMException("Voice capture was cancelled.", "AbortError");
    this.#captureStop = await this.capture.start(deviceId, { maxDurationMs: maxRecordingMs });
    this.#sttSession = await this.stt.start(language, signal ? { signal } : {});
  }

  async finish(): Promise<{ readonly session: VoiceCaptureSession | undefined; readonly transcript: string }> {
    const session = await this.#captureStop?.();
    this.#captureStop = undefined;
    const transcript = await this.#sttSession?.finish();
    this.#sttSession = undefined;
    return { session, transcript: transcript ?? "" };
  }

  cancel(): void {
    this.#sttSession?.cancel();
    this.#sttSession = undefined;
    void this.#captureStop?.();
    this.#captureStop = undefined;
  }

  async speak(text: string, options: SpeechSynthesisOptions = {}): Promise<void> {
    const normalized = normalizeForSpeech(text);
    if (!normalized) return;
    const key = JSON.stringify([normalized, options.voiceId ?? null, options.language ?? null, options.speed ?? null, options.pitch ?? null, options.volume ?? null]);
    const now = Date.now();
    if (this.#ttsText === normalized) return;
    if (key === this.#lastSpeechKey && now - this.#lastSpokenAt < 2_000) return;

    const speech = await this.tts.synthesize(normalized, options);
    this.#lastSpeechKey = key;
    this.#lastSpokenAt = now;
    this.#ttsText = normalized;
    this.#ttsStop = speech.stop;
    this.#ttsCompleted = speech.completed;
    try {
      await speech.completed;
    } finally {
      if (this.#ttsText === normalized) this.#ttsText = undefined;
    }
  }

  stopSpeaking(): void {
    this.#ttsStop?.();
    this.#ttsStop = undefined;
    this.tts.stop();
    this.#ttsText = undefined;
  }

  get speaking(): boolean { return this.#ttsCompleted !== undefined; }
}
