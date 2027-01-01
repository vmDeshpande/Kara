import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { normalizeForSpeech, planSpeechChunks } from "../src/voice/speech-text";
import { DEFAULT_VOICE_SETTINGS, loadVoiceSettings, normalizeVoiceSettings, saveVoiceSettings } from "../src/voice/voice-settings";
import { BrowserTextToSpeechProvider } from "../src/voice/browser-tts-provider";
import { BrowserTextToSpeechProvider } from "../src/voice/browser-tts-provider";
import { KokoroTextToSpeechProvider } from "../src/voice/kokoro-tts-provider";
import { VoiceProviderManager } from "../src/voice/voice-provider-manager";
import { DesktopVoiceSessionManager } from "../src/voice/voice-session-manager";

interface FakeUtterance {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  volume: number;
  voice: SpeechSynthesisVoice | undefined;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}

function voice(uri: string, name: string, lang: string): SpeechSynthesisVoice {
  return { voiceURI: uri, name, lang, localService: true, default: false } as SpeechSynthesisVoice;
}

function installSpeech(initial: readonly SpeechSynthesisVoice[]) {
  const state = {
    voices: [...initial],
    utterances: [] as FakeUtterance[],
    cancelled: 0,
    autoEnd: true,
    voiceChanged: () => undefined,
  };
  class FakeUtterance implements FakeUtterance {
    text: string;
    lang = "en-US";
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | undefined;
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = FakeUtterance;
  (globalThis as unknown as { speechSynthesis: unknown }).speechSynthesis = {
    getVoices: () => state.voices,
    speak: (utterance: FakeUtterance) => {
      state.utterances.push(utterance);
      if (state.autoEnd) queueMicrotask(() => utterance.onend?.());
    },
    cancel: () => {
      state.cancelled += 1;
    },
    addEventListener: (_type: string, callback: () => void) => {
      state.voiceChanged = callback;
    },
    removeEventListener: () => {
      state.voiceChanged = () => undefined;
    },
    onvoiceschanged: null as (() => void) | null,
  };
  return state;
}

const storage = (): Storage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    length: values.size,
  } as unknown as Storage;
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  delete (globalThis as { speechSynthesis?: unknown }).speechSynthesis;
  delete (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

test("normalizes emoji, including joined and skin-toned sequences", () => {
  assert.equal(normalizeForSpeech("Heyyy! 🥰 How are you doing today? What's up? 😊"), "Heyyy! How are you doing today? What's up?");
  assert.equal(normalizeForSpeech("Family 👨‍👩‍👧‍👦 done 🇺🇸 1️⃣ 👍🏽"), "Family done");
  assert.equal(normalizeForSpeech("Only 👍🏽"), "Only");
  assert.equal(normalizeForSpeech("👍🏽"), "");
});

test("normalizes markdown while keeping readable text", () => {
  assert.equal(normalizeForSpeech("**That's wonderful!** ✨ I'm really happy for you!"), "That's wonderful! I'm really happy for you!");
  assert.equal(
    normalizeForSpeech("## Heading\n\n- one\n- two\n\n**bold** and *italics* and ~~strike~~\n\nSee [the docs](https://example.com) and `code`."),
    "Heading one two bold and italics and strike See the docs and code.",
  );
  assert.equal(normalizeForSpeech("Intro\n\n```js\nconst x = 1;\n```\n\nOutro"), "Intro const x = 1; Outro");
});

test("preserves numbers, identifiers and technical terminology", () => {
  assert.equal(normalizeForSpeech("Your result is `108315`."), "Your result is 108315.");
  assert.equal(normalizeForSpeech("Use foo_bar and HTTP/2 and version 3.14 and e.g. 108315."), "Use foo_bar and HTTP/2 and version 3.14 and e.g. 108315.");
  assert.equal(normalizeForSpeech("   \u200B "), "");
});

function wavBytes(): Uint8Array {
  const bytes = new Uint8Array(44 + 320);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x2c, 0, 0, 0], 4);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8);
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12);
  bytes.set([16, 0, 0, 0], 16);
  bytes.set([1, 0], 20);
  bytes.set([1, 0], 22);
  bytes.set([0x40, 0x5f], 24);
  bytes.set([0x40, 0x1f], 26);
  bytes.set([2, 0], 28);
  bytes.set([0, 0], 30);
  bytes.set([0x10, 0x00], 32);
  bytes.set([0, 0], 34);
  bytes.set([0x64, 0x61, 0x74, 0x61], 36);
  bytes.set([0x80, 0, 0, 0], 40);
  return bytes;
}

test("Kokoro provider sends normalized text, voice and speed, and plays WAV audio", async () => {
  const requests: { url: string; body: { text: string; voice: string; speed: number } }[] = [];
  const played: Blob[] = [];
  const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return new Response(wavBytes(), { status: 200, headers: { "Content-Type": "audio/wav" } });
  }) as typeof fetch;
  const provider = new KokoroTextToSpeechProvider({
    fetch: fetchMock,
    audioPlayer: (blob) => {
      played.push(blob);
      return { play: async () => undefined, stop: () => undefined };
    },
  });
  const speech = await provider.synthesize("Hello **world** 🥰", { voiceId: "af_heart", speed: 1.2 });
  await speech.completed;
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "http://127.0.0.1:8765/tts");
  assert.equal(requests[0]?.body.text, "Hello world");
  assert.equal(requests[0]?.body.voice, "af_heart");
  assert.equal(requests[0]?.body.speed, 1.2);
  assert.equal(played.length, 1);
  assert.equal(played[0]?.type, "audio/wav");
});

test("Kokoro provider rejects non-WAV responses and service errors", async () => {
  const badFetch = (async () => new Response(JSON.stringify({ error: "nope" }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  const provider = new KokoroTextToSpeechProvider({ fetch: badFetch, audioPlayer: () => ({ play: async () => undefined, stop: () => undefined }) });
  await assert.rejects(provider.synthesize("Hello", { voiceId: "af_heart" }).then((result) => result.completed), /unsupported audio format/);
  const failingFetch = (async () => new Response("unavailable", { status: 503 })) as typeof fetch;
  const failing = new KokoroTextToSpeechProvider({ fetch: failingFetch, audioPlayer: () => ({ play: async () => undefined, stop: () => undefined }) });
  await assert.rejects(failing.synthesize("Hello", { voiceId: "af_heart" }).then((result) => result.completed), /503/);
});

test("Kokoro cancellation aborts the in-flight request", async () => {
  let abortSignal: AbortSignal | undefined;
  const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    abortSignal = init?.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) => {
      abortSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
  }) as typeof fetch;
  const provider = new KokoroTextToSpeechProvider({ fetch: hangingFetch, audioPlayer: () => ({ play: async () => undefined, stop: () => undefined }) });
  let handle: { stop: () => void; completed: Promise<void> } | undefined;
  const done = provider.synthesize("First sentence here. Second sentence here. Third sentence here.", { voiceId: "af_heart" }).then((result) => {
    handle = result;
    return result.completed;
  });
  await tick();
  assert.ok(abortSignal);
  handle?.stop();
  await done;
  assert.equal(abortSignal?.aborted, true);
});

test("voice manager falls back to browser when Kokoro is unavailable", async () => {
  const female = voice("female", "Google US English Female", "en-US");
  const state = installSpeech([female]);
  const browser = new BrowserTextToSpeechProvider();
  const kokoro = new KokoroTextToSpeechProvider({
    fetch: (async () => { throw new Error("offline"); }) as typeof fetch,
    audioPlayer: () => ({ play: async () => undefined, stop: () => undefined }),
  });
  const manager = new VoiceProviderManager(kokoro, browser, "kokoro");
  const speech = await manager.synthesize("Hello there", { voiceId: "af_heart", speed: 1 });
  await speech.completed;
  assert.equal(manager.name, "browser-synthesis");
  assert.equal(state.utterances.at(-1)?.text, "Hello there");
});

test("voice manager switches back to Kokoro when the sidecar becomes ready", async () => {
  let healthy = false;
  const fetchMock = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/health")) {
      if (!healthy) throw new Error("offline");
      return new Response(JSON.stringify({ ready: true, voices: ["af_heart"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(wavBytes(), { status: 200, headers: { "Content-Type": "audio/wav" } });
  }) as typeof fetch;
  const browser = new BrowserTextToSpeechProvider();
  const kokoro = new KokoroTextToSpeechProvider({
    fetch: fetchMock,
    audioPlayer: () => ({ play: async () => undefined, stop: () => undefined }),
  });
  const manager = new VoiceProviderManager(kokoro, browser, "kokoro");
  await manager.refresh();
  assert.equal(manager.name, "browser-synthesis");
  healthy = true;
  await manager.refresh();
  assert.equal(manager.name, "kokoro");
  assert.deepEqual(manager.voices.map((voice) => voice.voiceURI), ["af_heart"]);
  const speech = await manager.synthesize("Hello from Kokoro.", { voiceId: "af_heart", speed: 1 });
  await speech.completed;
  assert.equal(manager.name, "kokoro");
});

test("voice settings persist the selected engine and default to Kokoro", () => {
  const store = storage();
  saveVoiceSettings(normalizeVoiceSettings({ provider: "browser", voiceId: "browser-voice" }), store);
  assert.equal(loadVoiceSettings(store).provider, "browser");
  assert.equal(normalizeVoiceSettings({}).provider, "kokoro");
  assert.equal(normalizeVoiceSettings({}).voiceId, "af_heart");
});

test("plans ordered chunks without over-long or needlessly tiny utterances", () => {
  const text = `${"This is a useful sentence about systems. ".repeat(20)}Final sentence here.`;
  const chunks = planSpeechChunks(text, { maxChars: 200, minChars: 80 });
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 200));
  assert.equal(chunks.join(" ").replace(/\s+/g, " "), normalizeForSpeech(text));
  assert.deepEqual(planSpeechChunks(""), []);
});

test("voice settings persist, clamp, and restore", () => {
  const store = storage();
  const settings = normalizeVoiceSettings({ voiceId: "female", language: "en-GB", rate: 1.5, pitch: 1.25, volume: 0.4, autoSpeak: false });
  saveVoiceSettings(settings, store);
  assert.deepEqual(loadVoiceSettings(store), settings);
  assert.equal(loadVoiceSettings(storage()).language, DEFAULT_VOICE_SETTINGS.language);
  assert.equal(normalizeVoiceSettings({ rate: 99, pitch: -5, volume: 2 }).rate, 2);
  assert.equal(normalizeVoiceSettings({ pitch: -5, volume: 2 }).pitch, 0);
  assert.equal(normalizeVoiceSettings({ pitch: -5, volume: 2 }).volume, 1);
});

test("discovers delayed voices and prefers a female-presenting English voice", () => {
  const male = voice("male", "Google US English Male", "en-US");
  const female = voice("female", "Google US English Female", "en-US");
  const state = installSpeech([male]);
  const provider = new BrowserTextToSpeechProvider();
  assert.deepEqual(provider.voices, [male]);
  const received: readonly SpeechSynthesisVoice[][] = [];
  provider.onVoicesChanged((voices) => received.push([...voices]));
  state.voices = [female, male];
  state.voiceChanged();
  assert.deepEqual(provider.voices, [female, male]);
  assert.deepEqual(received.at(-1), [female, male]);
  assert.equal(provider.selectedVoice?.voiceURI, "female");
});

test("falls back to a preferred voice when the selected voice disappears", async () => {
  const male = voice("male", "Google US English Male", "en-US");
  const female = voice("female", "Google US English Female", "en-US");
  const state = installSpeech([male, female]);
  const provider = new BrowserTextToSpeechProvider();
  provider.selectVoice("missing-voice");
  const speech = await provider.synthesize("Hello from Kara.", { language: "en-US", pitch: 1.4, volume: 0.5, speed: 1.25 });
  await speech.completed;
  assert.equal(state.utterances.at(-1)?.voice?.voiceURI, "female");
  assert.equal(state.utterances.at(-1)?.pitch, 1.4);
  assert.equal(state.utterances.at(-1)?.volume, 0.5);
  assert.equal(state.utterances.at(-1)?.rate, 1.25);
  assert.equal(state.utterances.at(-1)?.lang, "en-US");
});

test("provider suppresses duplicate synthesis of the same speech", async () => {
  const female = voice("female", "Google US English Female", "en-US");
  const state = installSpeech([female]);
  const provider = new BrowserTextToSpeechProvider();
  const first = provider.synthesize("Same text.");
  const second = provider.synthesize("Same text.");
  await Promise.all([first, second]);
  assert.equal(state.utterances.length, 1);
  await first.completed;
  assert.equal(state.utterances.length, 1);
});

test("cancellation stops active and pending speech", async () => {
  const female = voice("female", "Google US English Female", "en-US");
  const state = installSpeech([female]);
  state.autoEnd = false;
  const provider = new BrowserTextToSpeechProvider();
  const text = `${"This sentence is long enough to be part of a spoken chunk. ".repeat(12)}Finish it here.`;
  const completed = provider.synthesize(text).completed;
  await tick();
  assert.equal(state.utterances.length, 1);
  provider.stop();
  await completed;
  assert.ok(state.cancelled > 0);
  assert.equal(state.utterances.length, 1);
});

test("voice session manager prevents duplicate speech and normalizes before synthesis", async () => {
  const calls: string[] = [];
  const tts = {
    name: "fake",
    voices: [],
    async synthesize(text: string): Promise<{ stop: () => void; completed: Promise<void> }> {
      calls.push(text);
      return { stop: () => undefined, completed: Promise.resolve() };
    },
    stop: () => undefined,
  };
  const manager = new DesktopVoiceSessionManager({} as never, {} as never, tts as never);
  await manager.speak("Hello 🥰");
  await manager.speak("Hello 🥰");
  await manager.speak("Hello");
  await manager.speak("Hi");
  assert.deepEqual(calls, ["Hello", "Hi"]);
});