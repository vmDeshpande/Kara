import type { MicrophoneDevice, SpeechToTextProvider, TextToSpeechProvider, VoiceCaptureProvider, VoiceCaptureSession } from "./types";

export class DesktopVoiceSessionManager {
  #captureStop: (() => Promise<VoiceCaptureSession | undefined>) | undefined;
  #sttSession: { readonly finish: () => Promise<string>; readonly cancel: () => void } | undefined;
  #ttsStop: (() => void) | undefined;
  #ttsCompleted: Promise<void> | undefined;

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

  async speak(text: string, options: { readonly voiceId?: string; readonly speed?: number; readonly signal?: AbortSignal } = {}): Promise<void> {
    const speech = await this.tts.synthesize(text, options);
    this.#ttsStop = speech.stop;
    this.#ttsCompleted = speech.completed;
    await speech.completed;
  }

  stopSpeaking(): void {
    this.#ttsStop?.();
    this.#ttsStop = undefined;
    this.tts.stop();
  }

  get speaking(): boolean { return this.#ttsCompleted !== undefined; }
}
