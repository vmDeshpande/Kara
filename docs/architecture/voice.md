# Voice interface architecture

Voice is a desktop-first, push-to-talk subsystem that reuses the existing ConversationEngine and WebSocket protocol. A recording never starts during page load or automatically after a response. The user presses Start recording, then Stop & transcribe or Cancel recording.

## Components

- `apps/desktop/src/voice/browser-capture-provider.ts` enumerates microphones and captures `MediaRecorder` audio with a configurable maximum duration.
- `browser-speech-provider.ts` provides browser speech recognition as a provider fallback.
- `browser-tts-provider.ts` provides browser `SpeechSynthesis` playback.
- `voice-session-manager.ts` coordinates capture, transcription, playback, stop, and cancellation.
- `backend/src/voice` defines provider-neutral STT, TTS, provider registry, session limit, and cancellation contracts.
- `OpenAICompatibleVoiceProvider` can add remote-compatible STT `/audio/transcriptions` and TTS `/audio/speech` adapters.

## Conversation flow

1. The user explicitly starts recording.
2. The desktop captures one bounded temporary audio buffer.
3. Browser recognition or a configured backend STT provider produces text.
4. The desktop submits the text once through `ConversationStreamClient`.
5. `ConversationEngine` uses the same persona, history, tools, approvals, and orchestration as text.
6. Browser synthesis or a configured TTS provider speaks the completed assistant response.
7. Stop speaking cancels playback where the provider supports cancellation.

Voice messages do not create separate conversation histories. Audio is not appended to ordinary conversation text or persisted.

## Provider privacy

Browser recognition is not guaranteed to run locally; browser implementations may send audio to a recognition service. Browser SpeechSynthesis is generally local/device-dependent but provider voices vary. The optional OpenAI-compatible backend adapter explicitly sends audio/text to the configured endpoint. Kara never claims remote voice processing is local.

## Limits

Default voice settings allow a 60-second recording and 10 MiB audio buffer, with two concurrent voice operations. Provider and conversation timeouts remain bounded. Audio is released after recording, transcription, synthesis, or playback cancellation.
