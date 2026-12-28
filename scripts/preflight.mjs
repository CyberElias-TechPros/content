#!/usr/bin/env node
/**
 * Preflight for a deploy target.
 *
 * `wrangler.toml` carries placeholders for things only the owner can create: the D1 `database_id`, the real domain.
 * Placeholders are safe locally and quietly catastrophic when deployed — Wrangler accepts a plausible-looking
 * `database_id` and the Worker either fails at the first query or, worse, runs against the wrong database.
 *
 * This checks the configuration and prints what is missing, in the order it must be done. It deliberately does not
 * need Cloudflare credentials: it reads the file, which is exactly what a deploy would read.
 *
 * Usage:
 *   node scripts/preflight.mjs production        # exit 1 on anything that would break a real deploy
 *   node scripts/preflight.mjs staging
 *   node scripts/preflight.mjs production --report  # always exit 0; prints findings (used in CI so config rot is visible)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOML = path.join(REPO, "services/api/wrangler.toml");
const envName = process.argv[2] ?? "production";
const reportOnly = process.argv.includes("--report");

if (!["local", "staging", "production"].includes(envName)) {
  console.error(`Unknown environment "${envName}". Use local, staging or production.`);
  process.exit(2);
}

const raw = readFileSync(TOML, "utf8");

/** Minimal TOML reader for the shapes this file uses: sections, key = value, inline tables, arrays of tables. */
function parse(text) {
  const sections = { "": {} };
  let current = "";
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const header = trimmed.match(/^\[\[?([^\]]+)\]\]?$/);
    if (header) {
      current = header[1];
      // Repeated tables ([[d1_databases]]) become arrays.
      if (trimmed.startsWith("[[")) {
        (sections[current] ??= []).push({});
        sections[current].__isArray = true;
      } else {
        sections[current] ??= {};
      }
      continue;
    }
    const kv = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    const target = current === "" ? sections[""] : sections[current];
    const container = Array.isArray(target) && target.__isArray ? target[target.length - 1] : target;
    const inline = value.match(/^\{(.*)\}$/);
    if (inline) {
      // Matched as key/value pairs rather than splitting on commas: a value may legitimately contain one.
      container[key] = {};
      for (const m of inline[1].matchAll(/([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/g)) container[key][m[1]] = m[2];
    } else {
      container[key] = value.replace(/^"|"$/g, "");
    }
  }
  return sections;
}

const config = parse(raw);
const prefix = envName === "local" ? "" : `env.${envName}`;
const scoped = (name) => config[`${prefix ? prefix + "." : ""}${name}`];
// `vars` is a key *inside* the environment table (`[env.production]` … `vars = { … }`), not a sub-table of its own.
// Reading it as a sub-table silently produced an empty object, which then reported "no CORS origin" for a value
// that was right there in the file.
const vars = (prefix ? (config[prefix] ?? {}).vars : config["vars"]) ?? {};
const d1 = scoped("d1_databases")?.[0] ?? {};
const r2 = scoped("r2_buckets")?.[0] ?? {};

const problems = [];
const notes = [];

// 1. Database.
const dbId = d1.database_id ?? "";
if (!dbId) {
  problems.push(`No database_id for ${envName}. Run: npx wrangler d1 create ${d1.database_name ?? "createsphere-db"} --env ${envName}`);
} else if (/placeholder/i.test(dbId)) {
  problems.push(
    `database_id is "${dbId}" — a placeholder. A real deploy needs the UUID Wrangler prints when you create the ` +
    `database: npx wrangler d1 create ${d1.database_name} --env ${envName}`,
  );
} else if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dbId)) {
  problems.push(`database_id "${dbId}" is not a UUID. That is what the placeholder pattern avoids.`);
}

// 2. Storage.
if (!r2.bucket_name) problems.push("No R2 bucket bound. Uploads would fail at the first request.");
else if (/placeholder/i.test(r2.bucket_name)) problems.push(`R2 bucket "${r2.bucket_name}" is a placeholder.`);

// 3. Origins. A production Worker that answers localhost will reject the real site and accept a laptop.
const origin = vars.CORS_ORIGIN ?? "";
if (envName !== "local") {
  if (/localhost|127\.0\.0\.1/.test(origin)) {
    problems.push(`CORS_ORIGIN is "${origin}" — a local address. The deployed site would be blocked by the API.`);
  }
  if (/example(\.com)?/.test(origin)) {
    problems.push(`CORS_ORIGIN is still "${origin}". Replace it with the real origin once the domain exists.`);
  }
  if (!origin.startsWith("https://")) problems.push(`CORS_ORIGIN must be https in ${envName} (got "${origin}").`);

  // Passkeys: a relying party ID that does not match the origin makes every passkey unusable, and the failure is
  // opaque ("SecurityError") rather than explanatory.
  const rpId = vars.WEBAUTHN_RP_ID ?? "";
  const rpOrigin = vars.WEBAUTHN_ORIGIN ?? "";
  if (!rpId) problems.push("WEBAUTHN_RP_ID is unset — passkeys cannot be registered in this environment.");
  if (!rpOrigin) problems.push("WEBAUTHN_ORIGIN is unset — passkey verification needs the exact page origin.");
  if (rpId && rpOrigin) {
    const host = rpOrigin.replace(/^https?:\/\//, "").split("/")[0];
    // The RP ID must be the host or a registrable suffix of it. A mismatch is the most common passkey bug.
    if (host !== rpId && !host.endsWith(`.${rpId}`)) {
      problems.push(`WEBAUTHN_RP_ID "${rpId}" is not the host "${host}" or a parent domain of it. Every passkey would fail.`);
    }
  }
  if (/example(\.com)?/.test(rpId)) problems.push(`WEBAUTHN_RP_ID "${rpId}" is still an example domain.`);
}

// 4. Secrets. These cannot be in the file (that is the point), so they are listed as actions.
notes.push(`Secrets to set before the first deploy (never in wrangler.toml):`);
notes.push(`  npx wrangler secret put SESSION_SECRET${prefix ? ` --env ${envName}` : ""}     # required — sessions fail closed without it`);
notes.push(`  npx wrangler secret put TURNSTILE_SECRET_KEY${prefix ? ` --env ${envName}` : ""} # optional until Turnstile is on`);

// 5. Report.
const heading = `Preflight: ${envName}`;
console.log(`\n${heading}\n${"=".repeat(heading.length)}`);
console.log(`  database   ${d1.database_name ?? "(none)"} → ${dbId || "(unset)"}`);
console.log(`  bucket     ${r2.bucket_name ?? "(none)"}`);
console.log(`  origin     ${origin || "(unset)"}`);
console.log(`  rp id      ${vars.WEBAUTHN_RP_ID ?? "(derived from Origin)"}`);
console.log("");

if (problems.length) {
  console.log(`${problems.length} blocker(s) for ${envName}:`);
  for (const p of problems) console.log(`  ✗ ${p}`);
} else if (envName !== "local") {
  console.log(`  ✓ configuration is deployable for ${envName}`);
} else {
  console.log(`  ✓ local configuration looks right`);
}
console.log("");
for (const n of notes) console.log(`  ${n}`);
console.log("");

process.exit(problems.length && !reportOnly ? 1 : 0);
