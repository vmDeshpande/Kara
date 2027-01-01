import { useEffect, useState } from "react";
import type { TextToSpeechProvider } from "./types";
import type { VoiceSettings } from "./voice-settings";

interface VoiceSettingsPanelProps {
  readonly settings: VoiceSettings;
  readonly onChange: (update: Partial<VoiceSettings>) => void;
  readonly tts: TextToSpeechProvider;
  readonly status?: string;
  readonly onPreview?: () => void;
}

export function VoiceSettingsPanel({ settings, onChange, tts, status, onPreview }: VoiceSettingsPanelProps) {
  const [voices, setVoices] = useState(tts.voices);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!tts.onVoicesChanged) return undefined;
    return tts.onVoicesChanged(setVoices);
  }, [tts]);

  const selected = settings.voiceId ? voices.find((voice) => voice.voiceURI === settings.voiceId) : undefined;

  async function preview(): Promise<void> {
    setPreviewing(true);
    setError(undefined);
    try {
      await tts.synthesize("Hello, I am Kara.", {
        voiceId: settings.voiceId,
        language: settings.language,
        speed: settings.rate,
        pitch: settings.pitch,
        volume: settings.volume,
      });
      onPreview?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Voice preview failed.");
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <>
      <div className="voice-settings-grid">
        <label className="voice-setting">
          <span>Voice engine</span>
          <select value={settings.provider} onChange={(event) => onChange({ provider: event.target.value as "kokoro" | "browser" })}>
            <option value="kokoro">Kokoro local neural</option>
            <option value="browser">Browser SpeechSynthesis</option>
          </select>
        </label>
        <label className="voice-setting">
          <span>Voice</span>
          <select value={selected?.voiceURI ?? ""} onChange={(event) => onChange({ voiceId: event.target.value || undefined })} disabled={voices.length === 0}>
            {!selected && settings.voiceId && <option value={settings.voiceId}>Saved voice unavailable</option>}
            {voices.length === 0 && <option value="">No voices available</option>}
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} ({voice.lang}){voice.localService ? " · local" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="voice-setting">
          <span>Language</span>
          <input value={settings.language} onChange={(event) => onChange({ language: event.target.value })} aria-label="Speech language" />
        </label>
        <label className="voice-setting">
          <span>Speech rate</span>
          <input type="range" min="0.5" max="2" step="0.1" value={settings.rate} onChange={(event) => onChange({ rate: Number(event.target.value) })} aria-label="Speech rate" />
          <output>{settings.rate.toFixed(1)}x</output>
        </label>
        <label className="voice-setting">
          <span>Pitch</span>
          <input type="range" min="0" max="2" step="0.05" value={settings.pitch} onChange={(event) => onChange({ pitch: Number(event.target.value) })} aria-label="Speech pitch" />
          <output>{settings.pitch.toFixed(2)}</output>
        </label>
        <label className="voice-setting">
          <span>Volume</span>
          <input type="range" min="0" max="1" step="0.05" value={settings.volume} onChange={(event) => onChange({ volume: Number(event.target.value) })} aria-label="Speech volume" />
          <output>{Math.round(settings.volume * 100)}%</output>
        </label>
      </div>
      <div className="voice-actions">
        <button className="secondary-button" type="button" disabled={previewing} onClick={() => void preview()}>
          {previewing ? "Previewing…" : "Preview voice"}
        </button>
        <label className="voice-toggle">
          <input type="checkbox" checked={settings.autoSpeak} onChange={(event) => onChange({ autoSpeak: event.target.checked })} /> Speak Kara responses automatically
        </label>
      </div>
      {status && <p className="voice-status">{status}</p>}
      {error && <p className="voice-status error-status" role="alert">{error}</p>}
    </>
  );
}