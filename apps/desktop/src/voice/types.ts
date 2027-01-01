export interface MicrophoneDevice {
  readonly deviceId: string;
  readonly label: string;
  readonly kind: "audioinput";
  readonly groupId: string;
}

export interface VoiceCaptureSession {
  readonly blob: Blob;
  readonly mediaType: string;
  readonly durationMs: number;
}

export interface VoiceCaptureProvider {
  readonly name: "browser";
  enumerateDevices(): Promise<readonly MicrophoneDevice[]>;
  start(deviceId?: string, options?: { readonly maxDurationMs?: number }): Promise<() => Promise<VoiceCaptureSession | undefined>>;
  stop(): Promise<VoiceCaptureSession | undefined>;
}

export interface SpeechToTextProvider {
  readonly name: "browser-speech" | "backend";
  readonly local: boolean;
  start(language?: string, options?: { readonly signal?: AbortSignal }): Promise<{ readonly finish: () => Promise<string>; readonly cancel: () => void }>;
  dispose(): void;
}

export interface TextToSpeechProvider {
  readonly name: "browser-synthesis";
  readonly voices: readonly SpeechSynthesisVoice[];
  synthesize(text: string, options?: { readonly voiceId?: string; readonly speed?: number; readonly signal?: AbortSignal }): Promise<{ readonly stop: () => void; readonly completed: Promise<void> }>;
  stop(): void;
}
