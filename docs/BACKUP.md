# Backup and restore

The free plan has **no point-in-time recovery**. The dump is the backup, so it has to be something one person can
run under pressure — and it has to be *verified*, because an untested backup is a feeling, not a safeguard.

## Running it

```bash
npm run backup                              # dump the local Miniflare database → backups/*.sql
node scripts/backup.mjs export --remote     # dump production (needs an authenticated wrangler session)
npm run backup:verify -- backups/<file>.sql # restore into a scratch DB and check it
```

`BACKUP_KEEP` (default 7) prunes old dumps; every prune is logged by name so nothing disappears silently.

## What the drill checks

1. The dump **restores into an empty database**.
2. Row counts are readable across all 84 tables — a truncated file fails here.
3. The full-text index **rebuilds** from the content, which proves the dump is self-consistent.
4. `PRAGMA integrity_check` returns `ok` — the check that actually catches corruption.

## The bug the first drill found

A plain `sqlite3.iterdump()` **cannot be restored once FTS5 exists**. It emits the virtual table *and* the shadow
tables that belong to it (`posts_fts_data`, `_idx`, `_docsize`, `_config`), so the restore dies with
`table 'posts_fts_config' already exists`. Worse, `iterdump` quotes those shadow identifiers with **single** quotes
while everything else uses double quotes, so a naive filter misses them.

That would have been discovered on the worst possible day. The exporter now skips shadow tables and appends a
`'rebuild'` for each virtual table, which is the correct shape anyway: for an external-content index the terms are
derived data.

## Cadence and limits

| Item | Decision |
|---|---|
| Frequency | Daily while in beta; before every deploy that includes a migration |
| Retention | 7 dumps, pruned by name and logged |
| Off-site copy | Only to somewhere that costs nothing — a private repo or a local drive. Never a paid bucket |
| What is **not** backed up | R2 media bytes. They are the expensive part of a restore and the least critical; a future job can copy them to a second free bucket |
| Restore target | Always a scratch database first. Never into a live database as a test |

## Restoring for real

1. Stop writes: flip `registration_open` and `uploads_enabled` off through the admin flags (§16b).
2. Take a fresh dump of the *current* state before touching anything — restoring over a live database with a stale
   dump is how data is lost.
3. Create a new D1 database, restore into it, run the drill.
4. Point `wrangler.toml` at the new `database_id`, deploy, run `npm run smoke`.
5. Only then delete the old database, and only after the new one has served traffic.
