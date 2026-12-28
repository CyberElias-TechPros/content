#!/usr/bin/env node
/**
 * Runs the integration suites against a locally running API.
 *
 * These are not unit tests. They talk to a real Worker on a real D1 database: register, publish, upload, search,
 * restore a deleted post, and check the permission boundaries that unit tests mock away. They lived outside the
 * repository until now, which meant the most valuable tests in the project were the only ones that could be lost.
 *
 * What this runner does that a shell loop does not:
 *   - it waits for the API to answer instead of failing with ECONNREFUSED on a slow start
 *   - it clears `rate_limits` between suites, because the suites register members and the limiter is per IP;
 *     a suite that passes alone and fails in the group is a false alarm, and false alarms get ignored
 *   - it reports per-suite pass/fail and exits non-zero if any suite fails
 *
 * Usage:
 *   node scripts/e2e/run.mjs                 # against http://127.0.0.1:8787
 *   API=http://host:port node scripts/e2e/run.mjs
 *   node scripts/e2e/run.mjs --only search   # one suite, by filename fragment
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../..");
const API = process.env.API ?? "http://127.0.0.1:8787";
const DB_GLOB = path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;

/** Clears the rate-limit table. Passed as argv, never interpolated into a command string. */
function clearRateLimits() {
  const code = [
    "import sqlite3, sys, glob",
    "paths = glob.glob(sys.argv[1])",
    "if not paths: print('no local D1 file found; assuming a clean database'); raise SystemExit(0)",
    "con = sqlite3.connect(paths[0])",
    "con.execute('DELETE FROM rate_limits')",
    "con.commit()",
  ].join("\n");
  execFileSync("python3", ["-c", code, DB_GLOB], { stdio: "pipe" });
}

async function waitForApi(deadlineMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(`${API}/api/v1/health`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const suites = readdirSync(HERE)
  .filter((f) => f.startsWith("e2e-") && f.endsWith(".mjs"))
  .filter((f) => !only || f.includes(only))
  .sort();

if (suites.length === 0) {
  console.error(`No suites matched${only ? ` "${only}"` : ""}.`);
  process.exit(1);
}

console.log(`Waiting for ${API} …`);
if (!(await waitForApi())) {
  console.error(`\nThe API never answered at ${API}. Start it with:\n  npx wrangler dev --port 8787 --local\n(in services/api)`);
  process.exit(1);
}
console.log(`API is up. ${suites.length} suite(s).\n`);

const results = [];
for (const suite of suites) {
  clearRateLimits();
  process.stdout.write(`── ${suite}\n`);
  const run = spawnSync(process.execPath, [path.join(HERE, suite)], {
    env: { ...process.env, API },
    encoding: "utf8",
  });
  const out = (run.stdout ?? "") + (run.stderr ?? "");
  // Print only the useful lines; the suites already print one PASS/FAIL per check.
  for (const line of out.split("\n")) {
    if (/^(PASS|FAIL|ERROR)/.test(line) || /CHECK/.test(line)) console.log("   " + line);
  }
  const passed = /ALL CHECKS PASSED/.test(out);
  results.push({ suite, ok: run.status === 0 && passed });
  if (!passed && run.status === 0) {
    console.log("   (suite exited 0 without its own pass marker — treated as a failure)");
  }
  console.log("");
}

const failed = results.filter((r) => !r.ok);
console.log("─".repeat(60));
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.suite}`);
console.log(`\n${results.length - failed.length}/${results.length} suites passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
