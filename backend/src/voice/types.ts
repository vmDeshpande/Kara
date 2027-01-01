export type VoiceAudioMediaType = "audio/webm" | "audio/wav" | "audio/mp4" | "audio/mpeg" | "audio/ogg";

export interface VoiceAudioInput {
  readonly data: Uint8Array;
  readonly mediaType: VoiceAudioMediaType;
  readonly durationMs: number;
  readonly language?: string;
}

export interface SpeechToTextRequest {
  readonly audio: VoiceAudioInput;
  readonly language?: string;
  readonly timeoutMs?: number;
}

export interface SpeechToTextResult {
  readonly text: string;
  readonly language?: string;
  readonly confidence?: number;
}

export interface SpeechToTextProvider {
  readonly id: string;
  readonly name: string;
  readonly local: boolean;
  readonly formats: readonly VoiceAudioMediaType[];
  transcribe(request: SpeechToTextRequest, options?: { readonly signal?: AbortSignal }): Promise<SpeechToTextResult>;
  dispose(): Promise<void>;
}

export interface TextToSpeechRequest {
  readonly text: string;
  readonly language?: string;
  readonly voiceId?: string;
  readonly speed?: number;
  readonly format?: "audio/mpeg" | "audio/wav" | "audio/ogg";
  readonly timeoutMs?: number;
}

export interface TextToSpeechResult {
  readonly data: Uint8Array;
  readonly mediaType: "audio/mpeg" | "audio/wav" | "audio/ogg";
  readonly durationMs?: number;
}

export interface TextToSpeechProvider {
  readonly id: string;
  readonly name: string;
  readonly local: boolean;
  readonly formats: readonly ("audio/mpeg" | "audio/wav" | "audio/ogg")[];
  readonly voices: readonly { readonly id: string; readonly name: string; readonly language?: string }[];
  synthesize(request: TextToSpeechRequest, options?: { readonly signal?: AbortSignal }): Promise<TextToSpeechResult>;
  dispose(): Promise<void>;
}
