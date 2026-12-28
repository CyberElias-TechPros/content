// Search across all four content types.
//
// Separate from e2e-search.mjs on purpose: that suite already issues about twenty searches, and the anonymous
// search limit is per IP per minute. Adding three more checks there passed in isolation and failed when the suite
// ran after others — a flaky test teaches people to ignore red. Own file, own budget.
import { fileURLToPath } from "node:url";
import path from "node:path";

// Paths are resolved from this file, not hardcoded: the suites run on a laptop and in CI, and an absolute
// /home/... path is how the two diverge without anyone noticing.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dbGlob = () => path.join(REPO, "services/api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite");

const BASE = process.env.API ?? "http://127.0.0.1:8787";
let pass = 0, fails = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`PASS  ${name} — ${detail}`); }
  else { fails++; console.log(`FAIL  ${name} — ${detail}`); }
}
async function search(q) {
  const r = await fetch(`${BASE}/api/v1/search?q=${encodeURIComponent(q)}`);
  const j = await r.json();
  return { status: r.status, data: j.data };
}

const { status, data } = await search("spacing");
check("a resource is found by full text", status === 200 && data?.results.resources.length === 1,
  `${data?.results.resources.length} resource(s)`);
check("the sections share one index and report it", data?.engine === "fts5", data?.engine);
check("a resource result carries a snippet", typeof data?.results.resources[0]?.snippet === "string",
  JSON.stringify(data?.results.resources[0]?.snippet).slice(0, 40));

const course = await search("design");
check("a course title match returns a course", course.data?.results.courses.length === 1,
  `${course.data?.results.courses.length} course(s)`);

const community = await search("gaming");
check("a community matches on its own description", community.data?.results.communities.length >= 1,
  `${community.data?.results.communities.length} community(ies)`);

// The same query matching several types at once is the whole point of cross-content search.
const multi = await search("prompt");
const kinds = Object.entries(multi.data?.results ?? {}).filter(([, v]) => v.length > 0).map(([k]) => k);
check("one query can return more than one content type", kinds.length > 1, kinds.join(" + "));

// Unpublished content must not appear, whatever the rank.
const draft = await search("unpublishedprobe");
check("a term nobody published returns zero", draft.data?.total === 0, String(draft.data?.total));

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED" : `${fails} CHECK(S) FAILED`}\n`);
process.exit(fails === 0 ? 0 : 1);
