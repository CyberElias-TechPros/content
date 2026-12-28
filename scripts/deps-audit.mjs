#!/usr/bin/env node
/**
 * Finds dependencies that a workspace imports but does not declare.
 *
 * This exists because of a real failure: `apps/web` imports `@simplewebauthn/browser`, but the package was declared
 * in the *root* package.json. Locally that works, because npm hoists root dependencies into the shared
 * node_modules and TypeScript finds the module there. On Vercel it did not work, and the deploy failed with
 *
 *     error TS2307: Cannot find module '@simplewebauthn/browser'
 *
 * A dependency that resolves only because of install order is a dependency that is not declared. The fix is to
 * declare what you import, where you import it — and the check has to run before a deploy discovers it for us.
 *
 * Rules:
 *   - every bare import in a workspace's source must appear in that workspace's dependencies, devDependencies or
 *     peerDependencies
 *   - workspace-internal packages (`@createsphere/*`) are allowed, since they are linked by the workspace
 *   - Node built-ins and relative paths are ignored
 *   - type-only imports of `@types/*`-provided modules count as declared if the package is
 *
 * Exit code 1 on any finding, so it can gate CI.
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE_BUILTINS = new Set([
  "assert", "buffer", "child_process", "crypto", "events", "fs", "http", "https", "os", "path", "process",
  "stream", "string_decoder", "timers", "tls", "url", "util", "zlib", "node:test", "node:fs", "node:path",
  "node:crypto", "node:url", "node:child_process", "node:zlib", "node:readline", "node:worker_threads",
]);

/** Every workspace that has source and a package.json. */
function workspaces() {
  const found = [];
  for (const group of ["apps", "packages", "services"]) {
    const dir = path.join(REPO, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const pkgPath = path.join(dir, name, "package.json");
      if (existsSync(pkgPath)) found.push({ dir: path.join(dir, name), pkgPath });
    }
  }
  return found;
}

const IMPORT_PATTERNS = [
  /(?:^|\n)\s*import\s+[^;]*?from\s*["']([^"']+)["']/g, // import x from "y"
  /(?:^|\n)\s*import\s*["']([^"']+)["']/g, // import "y"
  /\brequire\(\s*["']([^"']+)["']\s*\)/g, // require("y")
  /(?:^|\n)\s*export\s+[^;]*?from\s*["']([^"']+)["']/g, // export … from "y"
];

function sourceFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const entry of readdirSync(d)) {
      const full = path.join(d, entry);
      if (entry === "node_modules" || entry === "dist" || entry === ".wrangler") continue;
      const info = statSync(full);
      if (info.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(entry)) out.push(full);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** Maps an import specifier to the package that provides it. */
function packageOf(specifier) {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return null;
  if (specifier.startsWith("@")) return specifier.split("/").slice(0, 2).join("/");
  return specifier.split("/")[0];
}

const findings = [];
const declaredAtRoot = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8"));
const rootDeps = new Set([
  ...Object.keys(declaredAtRoot.dependencies ?? {}),
  ...Object.keys(declaredAtRoot.devDependencies ?? {}),
]);

for (const ws of workspaces()) {
  const pkg = JSON.parse(readFileSync(ws.pkgPath, "utf8"));
  const declared = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ]);
  const name = pkg.name ?? path.basename(ws.dir);

  const used = new Map(); // package -> first file that imported it
  for (const file of sourceFiles(path.join(ws.dir, "src"))) {
    const code = readFileSync(file, "utf8");
    for (const pattern of IMPORT_PATTERNS) {
      for (const match of code.matchAll(pattern)) {
        const specifier = match[1];
        if (specifier.startsWith("@createsphere/")) continue; // linked by the workspace
        if (NODE_BUILTINS.has(specifier) || specifier.startsWith("node:")) continue;
        const pkgName = packageOf(specifier);
        if (!pkgName) continue;
        if (!used.has(pkgName)) used.set(pkgName, path.relative(REPO, file));
      }
    }
  }

  for (const [dep, where] of used) {
    if (declared.has(dep)) continue;
    findings.push({
      workspace: name,
      dep,
      where,
      // Distinguishing these two matters: a root-level declaration is the exact shape that passed CI and broke a
      // deploy, while an entirely undeclared package usually appears the moment someone adds an import.
      note: rootDeps.has(dep)
        ? "declared in the ROOT package.json only — resolves locally by hoisting, may not exist in a production build"
        : "not declared anywhere",
    });
  }

  // Unused declared dependencies are not failures: a package may be used only for its types, or by tooling.
  // They are reported so the list does not silently rot.
  const unused = [...declared].filter((d) => !used.has(d) && !d.startsWith("@types/") && !d.startsWith("@createsphere/"));
  if (unused.length) {
    console.log(`  note: ${name} declares ${unused.length} package(s) its src/ never imports: ${unused.join(", ")}`);
  }
}

if (findings.length) {
  console.log(`\n${findings.length} undeclared dependenc(ies) — a build that works here may not work elsewhere:\n`);
  for (const f of findings) {
    console.log(`  ${f.workspace}: imports "${f.dep}"`);
    console.log(`      ${f.where}`);
    console.log(`      ${f.note}`);
  }
  console.log("\nFix: add the package to that workspace's own package.json dependencies.\n");
  process.exit(1);
}

console.log(`  OK: every workspace declares the packages its source imports.`);
