-- Feature flags have existed since 0012 with nothing reading them. 0017 seeds the rows that lib/flags.ts now
-- actually enforces, and backfills descriptions so the admin panel is readable rather than a list of keys.
--
-- Defaults are chosen to match current behaviour: registration, uploads and community creation are on, so this
-- migration changes nothing operationally. Monetisation is off and stays off until the retention gate is passed.
--
-- INSERT OR IGNORE keeps the migration idempotent: re-running it must never reset a flag an operator turned off.

INSERT OR IGNORE INTO feature_flags (key, description, enabled) VALUES
  ('registration_open',       'Allow new members to register. Turn off to close the beta to new signups.', 1),
  ('uploads_enabled',         'Allow media uploads. A coarse switch above the storage ceiling in lib/storage.ts.', 1),
  ('community_creation_open', 'Allow non-admins to create communities. Turn off if moderation cannot keep up.', 1),
  ('monetisation_enabled',    'Master switch for every paid surface. Stays off until retention is proven.', 0);
