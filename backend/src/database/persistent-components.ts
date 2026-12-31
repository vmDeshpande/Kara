import type { ConversationConfiguration } from "../config/schemas/conversation.schema.js";
import type { PersonaConfiguration } from "../config/schemas/persona.schema.js";
import { ConversationManager } from "../conversations/conversation-manager.js";
import type { PersonaManager } from "../persona/persona-manager.js";
import { PersonaManager as DefaultPersonaManager } from "../persona/persona-manager.js";
import { SQLiteConversationStore } from "./sqlite-conversation-store.js";
import { SQLitePersonaRevisionRepository } from "./sqlite-persona-repository.js";
import type { KaraDatabase } from "./database.js";

export function createPersistentPersonaManager(configuration: PersonaConfiguration, database: KaraDatabase): PersonaManager {
  return new DefaultPersonaManager(configuration, new SQLitePersonaRevisionRepository(database));
}

export function createPersistentConversationManager(persona: PersonaManager, database: KaraDatabase, configuration: Partial<ConversationConfiguration> = {}): ConversationManager {
  return new ConversationManager(persona, new SQLiteConversationStore(database), configuration);
}
