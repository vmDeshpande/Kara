# Backups

Kara has no built-in backup or restore command. The database is a local SQLite file and may use WAL mode; copying only the main file while writes are active can omit recent data. Use SQLite's supported online backup mechanism or stop/close the application before making a consistent file copy. Preserve appropriate permissions on backups and include them in a deletion/retention plan.

Backups are not encrypted by Kara. Protect them like the original database because they contain conversation messages, persona revisions, memory records, reminders/workflows/proposals, execution/step history, notifications, and active-model settings. Test restore procedures against a disposable copy before relying on them. Do not commit database files to Git.
