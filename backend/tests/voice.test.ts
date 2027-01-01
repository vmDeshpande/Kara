import assert from "node:assert/strict";
import test from "node:test";
import { VoiceProviderRegistry } from "../src/voice/voice-provider-registry.js";
import { VoiceSessionManager } from "../src/voice/voice-session-manager.js";
import type { SpeechToTextProvider, TextToSpeechProvider, VoiceAudioMediaType } from "../src/voice/types.js";

class MockSTT implements SpeechToTextProvider {
  readonly id = "mock-stt";
  readonly name = "Mock STT";
  readonly local = true;
  readonly formats: readonly VoiceAudioMediaType[] = ["audio/wav", "audio/webm"];
  async transcribe(request: Parameters<SpeechToTextProvider["transcribe"]>[0], options?: Parameters<SpeechToTextProvider["transcribe"]>[1]) {
    if (options?.signal?.aborted) throw new Error("cancelled");
    return { text: "hello kara", language: request.language ?? "en-US", confidence: 0.99 };
  }
  async dispose() {}
}

class MockTTS implements TextToSpeechProvider {
  readonly id = "mock-tts";
  readonly name = "Mock TTS";
  readonly local = true;
  readonly formats = ["audio/wav"] as const;
  readonly voices = [{ id: "voice-a", name: "Voice A", language: "en-US" }] as const;
  async synthesize(request: Parameters<TextToSpeechProvider["synthesize"]>[0]) {
    if (!request.text.trim()) throw new Error("empty");
    return { data: new Uint8Array([1, 2, 3]), mediaType: "audio/wav" as const, durationMs: 500 };
  }
  async dispose() {}
}

test("voice session validates recording duration and STT audio formats", async () => {
  const providers = new VoiceProviderRegistry();
  providers.registerSTT(new MockSTT());
  providers.registerTTS(new MockTTS());
  const session = new VoiceSessionManager(providers, { enabled: true, sttProviderId: "mock-stt", ttsProviderId: "mock-tts", maxRecordingMs: 60_000, maxAudioBytes: 1024, maxConcurrentOperations: 2, speechSpeed: 1 });
  const result = await session.transcribe({ audio: { data: new Uint8Array([1, 2]), mediaType: "audio/wav", durationMs: 1000 } });
  assert.equal(result.text, "hello kara");
  await assert.rejects(session.transcribe({ audio: { data: new Uint8Array(2048), mediaType: "audio/wav", durationMs: 1000 } }), (error: unknown) => error instanceof Error && "code" in error && error.code === "VOICE_AUDIO_LIMIT");
  await assert.rejects(session.transcribe({ audio: { data: new Uint8Array([1]), mediaType: "audio/mpeg", durationMs: 1000 } }), (error: unknown) => error instanceof Error && "code" in error && error.code === "VOICE_UNSUPPORTED_FORMAT");
});

test("voice session supports TTS generation and cancellation", async () => {
  const providers = new VoiceProviderRegistry();
  providers.registerTTS(new MockTTS());
  const session = new VoiceSessionManager(providers, { enabled: true, ttsProviderId: "mock-tts", maxRecordingMs: 60_000, maxAudioBytes: 1024, maxConcurrentOperations: 1, language: "en-US", speechSpeed: 1.25 });
  const result = await session.synthesize({ text: "Hello", speed: 1.25 });
  assert.deepEqual([...result.data], [1, 2, 3]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(session.synthesize({ text: "Interrupted" }, { signal: controller.signal }), (error: unknown) => error instanceof Error && "code" in error && error.code === "CANCELLED");
});
