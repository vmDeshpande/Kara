import { z } from "zod";

const text = z.string().trim().min(1);
const textList = z.array(text);

export const PersonaConfigurationSchema = z.object({
  name: text,
  identity: text,
  coreTraits: textList.min(1),
  communicationStyle: text,
  tone: text,
  behavioralGuidelines: textList,
  responsePreferences: textList,
  boundaries: textList,
  languagePreferences: textList.min(1),
  defaultInteractionStyle: text,
}).strict();

export type PersonaConfiguration = z.output<typeof PersonaConfigurationSchema>;
