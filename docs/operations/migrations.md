# Database migrations

Migration execution is owned by `KaraDatabase` in `backend/src/database/database.ts`. The migration list is versioned SQL executed transactionally. The code creates `kara_migrations` metadata and tracks `PRAGMA user_version`; Drizzle table definitions in `schema.ts` provide typed query access. The current migration set includes persistent conversations/persona/memory (v1), workflows/reminders/notifications (v2), and workflow authoring proposals/recovery steps (v3).

On open, Kara applies migrations newer than the current user version. A database version newer than the app's maximum supported migration is rejected. A failed migration rolls back its transaction and prevents the database from being exposed as open. The code does not recreate or destructively reset the database.

When adding a migration:

1. Inspect the existing schema and data invariants.
2. Add a new migration version without editing released historical migration SQL.
3. Update Drizzle schema definitions and repository code in the same change.
4. Test fresh initialization, upgrade from the prior version, rollback/failure behavior, and existing records.
5. Document any compatibility or backup requirements.

Do not use a developer's real database in migration tests. See [database operations](database.md).
