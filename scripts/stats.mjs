#!/usr/bin/env node
/**
 * Regenerates the headline numbers in docs/ROADMAP.md from the repository.
 *
 * The point is not the numbers — it is that the roadmap cannot quietly rot. If someone adds a route, a page
 * or a migration and forgets the doc, this output disagrees with the table and the gap is visible.
 *
 * Counts only things that can be counted honestly. E2E check totals live outside the repo (they need a running
 * Worker), so they are recorded in the doc rather than inferred here.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".wrangler" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

const apiFiles = walk("services/api/src");
const webFiles = walk("apps/web/src");

// Routes: count method registrations in module route files.
let routes = 0;
for (const f of apiFiles) {
  if (!f.includes("/modules/")) continue;
  const src = readFileSync(f, "utf8");
  // Require the first argument to be a path starting with "/" — otherwise
  // headers.get("…") and Map.get("…") inflate the count.
  routes += (src.match(/\.(get|post|patch|put|delete)\(\s*"\//g) ?? []).length;
}

const pages = readdirSync("apps/web/src/pages").filter((f) => f.endsWith(".tsx")).length;

const migrations = readdirSync("services/api/migrations").filter((f) => f.endsWith(".sql")).length;

let tables = 0;
for (const f of readdirSync("services/api/migrations")) {
  if (!f.endsWith(".sql")) continue;
  const src = readFileSync(join("services/api/migrations", f), "utf8");
  tables += (src.match(/CREATE TABLE (IF NOT EXISTS )?[A-Za-z_]+/g) ?? []).length;
}

// Tests: count test declarations, not files, because that is what "coverage" conversations actually mean.
let tests = 0;
for (const f of walk("services/api/tests")) {
  const src = readFileSync(f, "utf8");
  tests += (src.match(/\b(it|test)\(\s*["'`]/g) ?? []).length;
}

const docs = readdirSync("docs").filter((f) => f.endsWith(".md")).length;

// Integrity: the roadmap claims nothing is mocked. Keep that claim falsifiable.
let smells = 0;
for (const f of [...apiFiles, ...webFiles]) {
  if (!/\.(ts|tsx)$/.test(f)) continue;
  const src = readFileSync(f, "utf8");
  smells += (src.match(/\b(TODO|FIXME|XXX)\b|\blorem ipsum\b/gi) ?? []).length;
}

const width = 26;
const row = (label, value) => console.log(label.padEnd(width) + String(value).padStart(6));

console.log("\nRepository stats — feed these into docs/ROADMAP.md\n" + "=".repeat(40));
row("API routes", routes);
row("Web pages", pages);
row("Migrations", migrations);
row("Tables created", tables);
row("Unit tests", tests);
row("Docs", docs);
console.log("-".repeat(40));
row("TODO/FIXME/mock smells", smells);

if (smells > 0) {
  console.log("\n! The roadmap claims nothing is mocked. Investigate the hits above.\n");
  process.exitCode = 1;
} else {
  console.log("\nOK: no placeholder scaffolding in product code.\n");
}
