import { useEffect, useState } from "react";
import type { VoiceEngine } from "./types.js";

export const VOICE_SETTINGS_STORAGE_KEY = "kara.voice.settings.v1";
const LEGACY_VOICE_SETTINGS_STORAGE_KEY = "kara.voice.settings";

export interface VoiceSettings {
  readonly voiceId?: string | undefined;
  readonly provider: VoiceEngine;
  readonly language: string;
  readonly rate: number;
  readonly pitch: number;
  readonly volume: number;
  readonly autoSpeak: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  voiceId: "af_heart",
  provider: "kokoro",
  language: "en-US",
  rate: 1,
  pitch: 1,
  volume: 1,
  autoSpeak: true,
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function normalizeVoiceSettings(input: Partial<VoiceSettings> | null | undefined): VoiceSettings {
  const voiceId = optionalString(input?.voiceId) ?? DEFAULT_VOICE_SETTINGS.voiceId;
  return {
    ...(voiceId ? { voiceId } : {}),
    provider: input?.provider === "browser" ? "browser" : "kokoro",
    language: typeof input?.language === "string" && input.language.trim() ? input.language.trim() : DEFAULT_VOICE_SETTINGS.language,
    rate: clamp(input?.rate ?? DEFAULT_VOICE_SETTINGS.rate, 0.5, 2, DEFAULT_VOICE_SETTINGS.rate),
    pitch: clamp(input?.pitch ?? DEFAULT_VOICE_SETTINGS.pitch, 0, 2, DEFAULT_VOICE_SETTINGS.pitch),
    volume: clamp(input?.volume ?? DEFAULT_VOICE_SETTINGS.volume, 0, 1, DEFAULT_VOICE_SETTINGS.volume),
    autoSpeak: input?.autoSpeak ?? DEFAULT_VOICE_SETTINGS.autoSpeak,
  };
}

function getStorage(): Storage | undefined {
  try {
    return typeof localStorage !== "undefined" ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function loadVoiceSettings(storage: Storage | undefined = getStorage()): VoiceSettings {
  if (!storage) return { ...DEFAULT_VOICE_SETTINGS };
  try {
    const raw = storage.getItem(VOICE_SETTINGS_STORAGE_KEY) ?? storage.getItem(LEGACY_VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS };
    return normalizeVoiceSettings(JSON.parse(raw) as Partial<VoiceSettings>);
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(settings: VoiceSettings, storage: Storage | undefined = getStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(VOICE_SETTINGS_STORAGE_KEY, JSON.stringify(normalizeVoiceSettings(settings)));
  } catch {
    // Persistence is best-effort; speech should still work with the in-memory settings.
  }
}

export type VoiceSettingsUpdater = (update: Partial<VoiceSettings>) => void;

export function useVoiceSettings(selectVoice?: (voiceId: string | undefined) => void): [VoiceSettings, VoiceSettingsUpdater] {
  const [settings, setSettingsState] = useState<VoiceSettings>(() => loadVoiceSettings());

  useEffect(() => {
    saveVoiceSettings(settings);
  }, [settings]);

  useEffect(() => {
    selectVoice?.(settings.voiceId);
  }, [selectVoice, settings.voiceId]);

  const update: VoiceSettingsUpdater = (update) => {
    setSettingsState((current) => normalizeVoiceSettings({ ...current, ...update }));
  };

  return [settings, update];
}