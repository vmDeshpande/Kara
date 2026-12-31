import { eq } from "drizzle-orm";
import { DatabaseOperationError, InvalidConfigurationError } from "../core/errors/index.js";
import type { PersonaRevisionRepository, PersonaSnapshot, PersistedPersonaRevision } from "../persona/persona-manager.js";
import { applicationSettings, personaRevisions } from "./schema.js";
import type { KaraDatabase } from "./database.js";

const ACTIVE_REVISION_KEY = "active_persona_revision";

export class SQLitePersonaRevisionRepository implements PersonaRevisionRepository {
  constructor(private readonly database: KaraDatabase) {}

  loadState(): { readonly activeRevision: number; readonly revisions: readonly PersistedPersonaRevision[] } | undefined {
    try {
      const active = this.database.orm.select().from(applicationSettings).where(eq(applicationSettings.key, ACTIVE_REVISION_KEY)).get();
      const rows = this.database.client.prepare("SELECT revision, configuration, updated_at FROM persona_revisions ORDER BY revision").all() as Array<{ revision: number; configuration: string; updated_at: number }>;
      if (!active && rows.length === 0) return undefined;
      const activeRevision = Number(active?.value);
      if (!Number.isInteger(activeRevision) || activeRevision < 1) throw new InvalidConfigurationError("persona-store", "Active persona revision setting is invalid.");
      return {
        activeRevision,
        revisions: rows.map((row) => {
          let configuration: unknown;
          try { configuration = JSON.parse(row.configuration) as unknown; }
          catch { throw new InvalidConfigurationError("persona-store", "Persisted persona JSON is invalid."); }
          return { revision: row.revision, configuration, updatedAt: new Date(row.updated_at) };
        }),
      };
    } catch (error) {
      if (error instanceof InvalidConfigurationError) throw error;
      throw new DatabaseOperationError("load persona revisions");
    }
  }

  saveAndActivate(snapshot: PersonaSnapshot): void {
    try {
      this.database.transaction(() => {
        this.database.orm.insert(personaRevisions).values({ revision: snapshot.revision, configuration: snapshot.configuration, updatedAt: snapshot.updatedAt }).run();
        this.database.orm.insert(applicationSettings).values({ key: ACTIVE_REVISION_KEY, value: String(snapshot.revision) })
          .onConflictDoUpdate({ target: applicationSettings.key, set: { value: String(snapshot.revision) } }).run();
      });
    } catch (error) {
      if (error instanceof DatabaseOperationError) throw error;
      throw new DatabaseOperationError("save persona revision");
    }
  }
}
