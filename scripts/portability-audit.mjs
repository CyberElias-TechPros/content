#!/usr/bin/env node
/**
 * Portability audit — measures how tightly this codebase is tied to Cloudflare.
 *
 * Not a vibes check. It counts real occurrences of vendor-specific APIs and enforces one hard
 * invariant: **all database access goes through lib/db.ts**. If that invariant holds, swapping D1
 * for any other SQL engine is an edit to one file instead of forty. If it breaks, CI fails.
 *
 * Run: node scripts/portability-audit.mjs [--json]
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const API_SRC = join(ROOT, "services/api/src");
const WEB_SRC = join(ROOT, "apps/web/src");
const DB_SEAM = "services/api/src/lib/db.ts";
const STORAGE_SEAM = "services/api/src/lib/storage.ts";

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(full)) out.push(full);
  }
  return out;
}

const files = [...walk(API_SRC), ...walk(WEB_SRC)].map((f) => ({
  path: relative(ROOT, f),
  text: readFileSync(f, "utf8"),
}));

/** Every probe here is a thing that would need rewriting if the vendor changed. */
const PROBES = [
  {
    id: "db-direct",
    label: "Direct D1 statements outside the adapter",
    pattern: /\.prepare\s*\(|\.batch\s*\(|meta\?\.changes|meta\.changes/g,
    exclude: [DB_SEAM, "services/api/src/lib/response.ts"],
    severity: "fail", // hard invariant
    why: "lib/db.ts is the seam that makes the database swappable",
  },
  {
    id: "d1-type",
    label: "D1Database / D1Result type references",
    pattern: /D1Database|D1Result|D1PreparedStatement/g,
    exclude: [DB_SEAM, "services/api/src/lib/response.ts"],
    severity: "warn",
    why: "binding types live in the Env definition only",
  },
  {
    id: "r2",
    label: "R2 object-storage calls outside the adapter",
    pattern: /R2Bucket|env\.MEDIA/g,
    exclude: [STORAGE_SEAM, "services/api/src/lib/response.ts"],
    severity: "fail", // second enforced seam
    why: "lib/storage.ts is the seam that makes object storage swappable for S3/MinIO",
  },
  {
    id: "kv",
    label: "Workers KV usage",
    pattern: /env\.KV\b|KVNamespace/g,
    severity: "info",
    why: "deliberately unused — KV's 1,000 writes/day is not a store",
  },
  {
    id: "queues",
    label: "Queues bindings",
    pattern: /env\.QUEUE|Queue<|\.sendBatch\s*\(/g,
    severity: "info",
    why: "not adopted yet; any queue is a drop-in",
  },
  {
    id: "ai",
    label: "Workers AI bindings",
    pattern: /env\.AI\b|@cf\//g,
    severity: "info",
    why: "AI calls sit behind one interface (not built yet)",
  },
  {
    id: "durable-objects",
    label: "Durable Objects",
    pattern: /DurableObject|DurableObjectNamespace|state\.acceptWebSocket/g,
    severity: "info",
    why: "the real cost of adopting realtime — an object model, not a query",
  },
  {
    id: "runtime-only",
    label: "Workers-runtime-only APIs",
    pattern: /HTMLRewriter|caches\.default|ctx\.waitUntil|from ["']cloudflare:|nodejs_compat/g,
    severity: "warn",
    why: "these do not exist on Node/Deno — the actual portability tax",
  },
  {
    id: "cf-ip-header",
    label: "CF-Connecting-IP reads",
    pattern: /CF-Connecting-IP/g,
    severity: "info",
    why: "one header; behind a proxy it becomes X-Forwarded-For",
  },
];

const results = [];
let failed = false;

for (const probe of PROBES) {
  const hits = [];
  for (const file of files) {
    if (probe.exclude?.some((e) => file.path === e)) continue;
    const matches = file.text.match(probe.pattern);
    if (!matches) continue;
    hits.push({ file: file.path, count: matches.length });
  }
  const total = hits.reduce((n, h) => n + h.count, 0);
  results.push({ ...probe, total, hits });
  if (probe.severity === "fail" && total > 0) failed = true;
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(results.map(({ pattern, ...r }) => r), null, 2));
  process.exit(failed ? 1 : 0);
}

const pad = (s, n) => String(s).padEnd(n);
console.log("\nPortability audit — Cloudflare coupling by layer\n" + "=".repeat(72));
for (const r of results) {
  const mark = r.total === 0 ? "  " : r.severity === "fail" ? "✗ " : r.severity === "warn" ? "! " : "· ";
  console.log(`${mark}${pad(r.label, 44)} ${String(r.total).padStart(3)}`);
  if (r.total > 0 && r.severity !== "info") {
    for (const h of r.hits.slice(0, 6)) console.log(`     ${h.file} (${h.count})`);
  }
  if (r.total > 0 && r.severity === "info") console.log(`     why it is cheap: ${r.why}`);
}

const seam = files.find((f) => f.path === DB_SEAM);
const storageSeam = files.find((f) => f.path === STORAGE_SEAM);
const seamLines = seam ? seam.text.split("\n").length : 0;
const storageLines = storageSeam ? storageSeam.text.split("\n").length : 0;
console.log("\n" + "-".repeat(72));
console.log(`Database seam: ${DB_SEAM} (${seamLines} lines) — the only file that knows D1 exists.`);
console.log(`Storage seam:  ${STORAGE_SEAM} (${storageLines} lines) — the only file that knows R2 exists.`);
console.log(`Vendor surface that must be reimplemented to leave: ${results.find((r) => r.id === "runtime-only").total} runtime call(s).`);

if (failed) {
  const failedIds = results.filter((r) => r.severity === "fail" && r.total > 0).map((r) => r.id);
  console.error(`\nFAIL: vendor access escaped its seam (${failedIds.join(", ")}).\n` +
    "      Database queries belong behind lib/db.ts helpers (queryAll / queryOne / execute / batch / executeCount).\n" +
    "      Storage calls belong behind lib/storage.ts (putObject / getObject / deleteObject).\n");
  process.exit(1);
}
console.log("OK: every database and storage call goes through its adapter.\n");
