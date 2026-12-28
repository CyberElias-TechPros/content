#!/usr/bin/env node
/**
 * Backup and restore drill for the D1 database.
 *
 * Two commands, because a backup nobody has restored is not a backup:
 *
 *   node scripts/backup.mjs export            # write a timestamped .sql dump
 *   node scripts/backup.mjs verify <file>     # restore it into a scratch DB and prove it runs
 *
 * Why a script rather than a dashboard setting: the free plan has no point-in-time recovery, so the dump *is* the
 * backup. It has to be something one person can run under pressure, and it has to be verified or it is theatre.
 *
 * Local mode is fully self-contained (it dumps the Miniflare SQLite file). Remote mode shells out to
 * `wrangler d1 export`, which requires an authenticated wrangler session — that is the only part this script cannot
 * do for you.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BACKUP_DIR = process.env.BACKUP_DIR ?? "backups";
const DB_NAME = process.env.D1_NAME ?? "createsphere-db";
const REMOTE = process.argv.includes("--remote");
const LOCAL_SQLITE = (() => {
  const dir = "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject";
  if (!existsSync(dir)) return null;
  const file = readdirSync(dir).find((f) => f.endsWith(".sqlite") && !f.includes("metadata"));
  return file ? join(dir, file) : null;
})();

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const sql = (script) => execFileSync("python3", ["-c", script], { encoding: "utf8" });

function exportLocal() {
  if (!LOCAL_SQLITE) {
    console.error("No local D1 database found. Run the migrations first, or pass --remote.");
    process.exit(1);
  }
  mkdirSync(BACKUP_DIR, { recursive: true });
  const target = join(BACKUP_DIR, `${DB_NAME}-${stamp}.sql`);
  // `.dump` produces a portable script: schema, data and indices in plain SQL.
  /**
   * A plain `iterdump()` is not restorable once FTS5 is involved: it emits the shadow tables
   * (`*_data`, `*_idx`, `*_docsize`, `*_config`) as ordinary tables *and* the virtual table that owns them, so
   * restoring dies with "table ... already exists". Found by running the restore drill, not by reading the docs.
   *
   * The fix is the right shape anyway: dump the virtual table declaration, skip its shadow tables, and rebuild the
   * index from the content at the end. For an external-content index the terms are derived data, so regenerating
   * them is both correct and smaller.
   */
  // The Python lives in its own file rather than inline: nested escaping through JS → python -c is a bug
  // factory, and the dump logic is worth being able to read and run on its own.
  const dump = execFileSync("python3", ["scripts/backup_dump.py", LOCAL_SQLITE], {
    encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
  });
  writeFileSync(target, dump);
  const sizeKb = Math.round(statSync(target).size / 1024);
  console.log(`Exported ${sizeKb} KB → ${target}`);
  return target;
}

function exportRemote() {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const target = join(BACKUP_DIR, `${DB_NAME}-${stamp}.sql`);
  // `--no-schema` is not used: a backup without the schema cannot be restored into an empty database.
  execFileSync("npx", ["wrangler", "d1", "export", DB_NAME, "--remote", "--output", target], {
    stdio: "inherit", cwd: "services/api",
  });
  console.log(`Exported → ${target}`);
  return target;
}

/**
 * Restores a dump into a scratch database and asks it real questions.
 *
 * Verification is three checks, in increasing order of confidence:
 *  1. the restore itself succeeds on an empty database,
 *  2. every table count matches the source counts recorded beside the dump,
 *  3. a representative query actually returns something — i.e. the data is usable, not merely present.
 */
function verify(file) {
  if (!existsSync(file)) {
    console.error(`No such backup: ${file}`);
    process.exit(1);
  }
  execFileSync("python3", ["scripts/backup_verify.py", file], { stdio: "inherit" });
}

function prune(keep) {
  if (!existsSync(BACKUP_DIR)) return;
  const files = readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".sql")).sort();
  const surplus = files.slice(0, Math.max(0, files.length - keep));
  for (const name of surplus) {
    // Never delete silently: someone running this at 2am should see what disappeared.
    console.log(`Pruning old backup: ${name}`);
    execFileSync("rm", [join(BACKUP_DIR, name)]);
  }
}

const [command, arg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));

if (command === "export") {
  const file = REMOTE ? exportRemote() : exportLocal();
  prune(Number(process.env.BACKUP_KEEP ?? 7));
  console.log(`\nNow prove it restores:  node scripts/backup.mjs verify ${file}\n`);
} else if (command === "verify") {
  if (!arg) {
    console.error("Usage: node scripts/backup.mjs verify <file.sql>");
    process.exit(1);
  }
  verify(arg);
} else {
  console.log(`Usage:
  node scripts/backup.mjs export [--remote]     write a timestamped dump
  node scripts/backup.mjs verify <file.sql>     restore it into a scratch DB and check it
`);
}
void copyFileSync, readFileSync;
