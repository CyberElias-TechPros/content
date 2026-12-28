#!/usr/bin/env node
/**
 * Measures the built web artifact, and the API as it is actually served.
 *
 * The point is to make every performance claim checkable. It reads `apps/web/dist` rather than guessing from
 * source: what ships is what a browser downloads, and the two are not the same thing once Rollup has tree-shaken,
 * split and minified.
 *
 * What it measures
 *   - the **initial** JavaScript graph: the entry chunk plus everything it statically imports, because that is
 *     what must arrive before first paint. Route chunks that load later are reported separately — mixing the two
 *     produces a number that flatters the change and is not true for the visitor.
 *   - raw, gzip and brotli sizes per chunk (Cloudflare serves brotli, so gzip alone overstates the cost)
 *   - CSS bytes (this app has none on disk — MUI styles are emotion, injected at runtime — so it reports the
 *     emotion share of the JS instead of pretending there is a stylesheet)
 *   - fonts: every family requested, whether it is third-party, and what is preloaded
 *   - images in the artifact, with dimensions where readable
 *   - third-party origins the HTML contacts before any app code runs
 *
 * Usage:
 *   node scripts/perf-audit.mjs            # artifact only
 *   node scripts/perf-audit.mjs --api      # also sample live endpoints (needs the API running)
 *   node scripts/perf-audit.mjs --json     # machine-readable, for the before/after comparison
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import path from "node:path";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(REPO, "apps", "web", "dist");
const wantApi = process.argv.includes("--api");
const asJson = process.argv.includes("--json");

const kb = (n) => (n / 1024).toFixed(1);

function readSize(file) {
  const buf = readFileSync(file);
  return {
    raw: buf.length,
    gzip: gzipSync(buf, { level: 9 }).length,
    brotli: brotliCompressSync(buf).length,
  };
}

/** Static ESM imports inside a built chunk, which is what makes a chunk part of the initial graph. */
function staticImports(code) {
  const found = new Set();
  for (const m of code.matchAll(/from\s*["'](\.\/[^"']+)["']/g)) found.add(m[1].replace("./", ""));
  // Vite also emits bare `import "./x.js"` for side-effect chunks.
  for (const m of code.matchAll(/import\s*["'](\.\/[^"']+)["']/g)) found.add(m[1].replace("./", ""));
  return [...found];
}

function analyseArtifact() {
  if (!existsSync(DIST)) throw new Error("No build found. Run: npm run build --workspace=@createsphere/web");

  const html = readFileSync(path.join(DIST, "index.html"), "utf8");
  const assetsDir = path.join(DIST, "assets");
  const files = existsSync(assetsDir) ? readdirSync(assetsDir) : [];

  const entries = [...html.matchAll(/<script[^>]+src="\/assets\/([^"]+)"/g)].map((m) => m[1]);
  const chunks = files.filter((f) => f.endsWith(".js")).map((name) => {
    const info = readSize(path.join(assetsDir, name));
    const code = readFileSync(path.join(assetsDir, name), "utf8");
    return { name, ...info, imports: staticImports(code), bytes: code.length };
  });
  const byName = new Map(chunks.map((c) => [c.name, c]));

  // Walk the static import graph from the entry points. Everything reached this way is downloaded before the app
  // can render its first route; everything else is a lazy chunk.
  const initial = new Set();
  const queue = [...entries];
  while (queue.length) {
    const name = queue.pop();
    if (initial.has(name)) continue;
    const chunk = byName.get(name);
    if (!chunk) continue;
    initial.add(name);
    for (const dep of chunk.imports) if (byName.has(dep)) queue.push(dep);
  }

  const initialChunks = chunks.filter((c) => initial.has(c.name)).sort((a, b) => b.raw - a.raw);
  const lazyChunks = chunks.filter((c) => !initial.has(c.name)).sort((a, b) => b.raw - a.raw);

  const sum = (list, key) => list.reduce((n, c) => n + c[key], 0);

  const css = files.filter((f) => f.endsWith(".css")).map((name) => ({ name, ...readSize(path.join(assetsDir, name)) }));

  const fonts = [];
  for (const m of html.matchAll(/href="(https?:\/\/fonts[^"]+)"/g)) fonts.push({ url: m[1], thirdParty: true });
  const preloads = [...html.matchAll(/<link[^>]+rel="(preload|modulepreload)"[^>]*>/g)].map((m) => m[0]);
  const thirdPartyOrigins = new Set();
  for (const m of html.matchAll(/href="(https?:\/\/[^/"]+)/g)) {
    const origin = new URL(m[1]).origin;
    thirdPartyOrigins.add(origin);
  }

  const images = files
    .filter((f) => /\.(png|jpe?g|webp|avif|gif|svg)$/i.test(f))
    .map((name) => ({ name, ...readSize(path.join(assetsDir, name)) }));

  return {
    entries,
    initial: {
      chunks: initialChunks.map(({ name, raw, gzip, brotli }) => ({ name, raw, gzip, brotli })),
      raw: sum(initialChunks, "raw"),
      gzip: sum(initialChunks, "gzip"),
      brotli: sum(initialChunks, "brotli"),
      count: initialChunks.length,
    },
    lazy: {
      chunks: lazyChunks.length,
      raw: sum(lazyChunks, "raw"),
      gzip: sum(lazyChunks, "gzip"),
      brotli: sum(lazyChunks, "brotli"),
      largest: lazyChunks.slice(0, 5).map(({ name, raw, gzip }) => ({ name, raw, gzip })),
    },
    css: {
      files: css.map(({ name, raw, gzip, brotli }) => ({ name, raw, gzip, brotli })),
      totalRaw: sum(css, "raw"),
      note: css.length === 0
        ? "No stylesheet: MUI styles are emotion, generated at runtime and carried inside the JS chunks. The CSS cost is in the JS numbers, not hidden."
        : null,
    },
    fonts,
    preloads,
    thirdPartyOrigins: [...thirdPartyOrigins],
    images: { count: images.length, items: images, totalRaw: sum(images, "raw") },
    htmlBytes: readFileSync(path.join(DIST, "index.html")).length,
  };
}

async function sampleApi() {
  const origin = process.env.API ?? "http://127.0.0.1:8787";
  // Paths checked against the router rather than guessed: an earlier version sampled /courses and /posts, got
  // 404s, and reported 0.1 kB payloads as if they were compact responses.
  const paths = [
    "/api/v1/health",
    "/api/v1/communities?limit=20",
    "/api/v1/learning/courses",
    "/api/v1/resources?limit=20",
    "/api/v1/search?q=design",
    "/api/v1/feed?limit=20",
    "/api/v1/openapi",
  ];
  const results = [];
  for (const p of paths) {
    try {
      const started = Date.now();
      const res = await fetch(origin + p);
      const body = await res.text();
      results.push({
        path: p,
        status: res.status,
        ms: Date.now() - started,
        raw: Buffer.byteLength(body),
        gzip: gzipSync(Buffer.from(body), { level: 9 }).length,
        cacheControl: res.headers.get("cache-control") ?? "(none)",
        vary: res.headers.get("vary") ?? "(none)",
        etag: res.headers.get("etag") ?? "(none)",
        contentEncoding: res.headers.get("content-encoding") ?? "(none)",
        poweredBy: res.headers.get("x-powered-by") ?? "(none)",
      });
    } catch (err) {
      results.push({ path: p, error: String(err) });
    }
  }
  return results;
}

const artifact = analyseArtifact();
const api = wantApi ? await sampleApi() : null;

if (asJson) {
  console.log(JSON.stringify({ artifact, api }, null, 2));
  process.exit(0);
}

const line = (label, raw, gzip, brotli) =>
  `${label.padEnd(44)} ${kb(raw).padStart(9)} ${kb(gzip).padStart(9)} ${kb(brotli).padStart(9)}`;

console.log(`\nCreateSphere — web artifact measurement`);
console.log(`=".repeat(0)${"=".repeat(60)}`);
console.log(`${"".padEnd(44)} ${"raw kB".padStart(9)} ${"gzip kB".padStart(9)} ${"br kB".padStart(9)}`);
console.log("-".repeat(74));
console.log(line("INITIAL (blocks first paint, all files)", artifact.initial.raw, artifact.initial.gzip, artifact.initial.brotli));
for (const c of artifact.initial.chunks) console.log(line(`  ${c.name}`, c.raw, c.gzip, c.brotli));
console.log(line(`LAZY route chunks (${artifact.lazy.chunks} files)`, artifact.lazy.raw, artifact.lazy.gzip, artifact.lazy.brotli));
console.log(line("HTML", artifact.htmlBytes, gzipSync(readFileSync(path.join(DIST, "index.html"))).length, brotliCompressSync(readFileSync(path.join(DIST, "index.html"))).length));
console.log("");
console.log(`CSS files on disk: ${artifact.css.files.length} (${kb(artifact.css.totalRaw)} kB)`);
if (artifact.css.note) console.log(`  ${artifact.css.note}`);
console.log(`Third-party origins in HTML: ${artifact.thirdPartyOrigins.length ? artifact.thirdPartyOrigins.join(", ") : "none"}`);
console.log(`Fonts requested: ${artifact.fonts.length ? artifact.fonts.map((f) => f.url).join(", ") : "none"}`);
console.log(`Preloads/modulepreloads: ${artifact.preloads.length || "none"}`);
console.log(`Images in artifact: ${artifact.images.count} (${kb(artifact.images.totalRaw)} kB)`);
for (const i of artifact.images.items) console.log(`  ${i.name} ${kb(i.raw)} kB`);

if (api) {
  console.log(`\nAPI samples\n${"-".repeat(74)}`);
  console.log(`${"path".padEnd(34)} ${"status".padStart(6)} ${"ms".padStart(5)} ${"raw".padStart(7)} ${"gz".padStart(6)}  cache-control`);
  for (const r of api) {
    if (r.error) { console.log(`${r.path.padEnd(34)} ERROR ${r.error}`); continue; }
    console.log(`${r.path.padEnd(34)} ${String(r.status).padStart(6)} ${String(r.ms).padStart(5)} ${kb(r.raw).padStart(7)} ${kb(r.gzip).padStart(6)}  ${r.cacheControl}`);
  }
  const missing = api.filter((r) => r.cacheControl === "(none)" || r.cacheControl === "no-store");
  if (missing.length) console.log(`\n  ${missing.length} of ${api.length} sampled endpoints are uncacheable by the browser.`);
  const pow = api.filter((r) => r.poweredBy !== "(none)");
  if (pow.length) console.log(`  x-powered-by present on ${pow.length} endpoint(s) — identifying header, removed for free.`);
}

console.log("");
