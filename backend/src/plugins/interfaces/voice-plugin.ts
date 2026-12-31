import type { Plugin } from "../../core/types/plugin.js";

export interface SpeechToTextResult {
  readonly text: string;
  readonly language?: string;
}

export interface VoicePlugin extends Plugin {
  transcribe(audio: Uint8Array, mediaType: string): Promise<SpeechToTextResult>;
  synthesize(text: string, voiceId?: string): Promise<Uint8Array>;
}
