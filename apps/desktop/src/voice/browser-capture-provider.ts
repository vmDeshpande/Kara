import type { MicrophoneDevice, VoiceCaptureProvider, VoiceCaptureSession } from "./types";

export class BrowserMicrophoneCaptureProvider implements VoiceCaptureProvider {
  readonly name = "browser" as const;
  #stream: MediaStream | undefined;
  #recorder: MediaRecorder | undefined;
  #chunks: Blob[] = [];
  #startedAt = 0;
  #timer: number | undefined;

  async enumerateDevices(): Promise<readonly MicrophoneDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) throw new Error("Microphone device enumeration is unavailable.");
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === "audioinput").map((device) => ({
      deviceId: device.deviceId,
      label: device.label || "Microphone",
      kind: "audioinput",
      groupId: device.groupId,
    }));
  }

  async start(deviceId?: string, options: { readonly maxDurationMs?: number } = {}): Promise<() => Promise<VoiceCaptureSession | undefined>> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is unavailable in this browser.");
    if (typeof MediaRecorder === "undefined") throw new Error("Audio recording is unavailable in this browser.");
    if (this.#recorder?.state === "recording") throw new Error("A recording is already active.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true, video: false });
    this.#stream = stream;
    for (const track of stream.getAudioTracks()) track.onended = () => { if (this.#recorder?.state === "recording") void this.stop().catch(() => undefined); };
    this.#chunks = [];
    const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
    this.#recorder = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size > 0) this.#chunks.push(event.data); };
    this.#startedAt = Date.now();
    recorder.start(250);
    const maxDurationMs = options.maxDurationMs ?? 60_000;
    this.#timer = window.setTimeout(() => { void this.stop().catch(() => undefined); }, maxDurationMs);
    return () => this.stop();
  }

  async stop(): Promise<VoiceCaptureSession | undefined> {
    if (this.#timer !== undefined) window.clearTimeout(this.#timer);
    this.#timer = undefined;
    const recorder = this.#recorder;
    if (!recorder || recorder.state === "inactive") { this.releaseStream(); return undefined; }
    const blob = await new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(this.#chunks, { type: recorder.mimeType || "audio/webm" }));
      recorder.onerror = () => reject(new Error("Audio recording failed."));
      recorder.stop();
    });
    const durationMs = Math.max(1, Date.now() - this.#startedAt);
    this.#recorder = undefined;
    this.releaseStream();
    return { blob, mediaType: blob.type || "audio/webm", durationMs };
  }

  private releaseStream(): void {
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = undefined;
  }
}
