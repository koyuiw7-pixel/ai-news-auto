const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

// Next.js を起動せず、広告の関連度判定（lib/offers.ts）と「あわせて読みたい」（lib/read-next.ts）を実データで検査する。
const root = path.resolve(__dirname, "..");
process.chdir(root);
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const compiled = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  cache.set(file, mod);
  const original = mod.require.bind(mod);
  mod.require = (name) => {
    if (name === "@/lib/content-fs") return fs;
    if (name === "@/lib/articles") return { getAllArticles: () => [] };
    if (name.startsWith("@/lib/")) return load(path.join(root, "lib", `${name.slice(6)}.ts`));
    if (name.startsWith("./")) return load(path.join(path.dirname(file), `${name}.ts`));
    return original(name);
  };
  mod._compile(compiled, file);
  return mod.exports;
}
// 広告の枠の見出し（eyebrow・headline・lead）に、話題の内部の名前（offers.json の key。「fallback-life」など）を出さない（2026-11-30）。
const { headingFor, offerPlanForArticle } = load(path.join(root, "lib/offers.ts"));
const offers = JSON.parse(fs.readFileSync(path.join(root, "content/offers.json"), "utf8"));
const topicKeys = new Set(offers.topics.map((t) => t.key));
const named = offers.topics.filter((t) => t.name);
const unnamed = offers.topics.filter((t) => !t.name);
const fallbackLife = { key: "fallback-life", match: "", eyebrow: "暮らし", headline: "暮らしの見出し", lead: "暮らしの説明", partners: [] };
const item = (topic, kind = "partner") => ({ key: `${topic}-item`, kind, topic, relevance: 1 });

function assertNoInternalId(heading, label) {
  for (const field of ["eyebrow", "headline", "lead"]) {
    const text = String(heading[field] ?? "");
    assert.doesNotMatch(text, /fallback-[a-z-]+/, `${label} ${field}: ${text}`);
    for (const key of [...topicKeys, "fallback-life", "product-search", "fallback-product"]) {
      if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(key)) assert.ok(!text.includes(key), `${label} ${field}: ${text}`);
    }
  }
}

test("既定の組（fallback-life）と名前のある話題がまじる枠でも、見出しに内部の名前を出さない", () => {
  assert.ok(named.length >= 1);
  const heading = headingFor([item(named[0].key), item("fallback-life")], fallbackLife);
  assertNoInternalId(heading, "mixed");
  assert.match(heading.headline, new RegExp(named[0].name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("名前の無い話題だけがまじる枠は、自然な日本語の見出しにする", () => {
  const keys = ["fallback-life", ...unnamed.map((t) => t.key)].slice(0, 2);
  if (keys.length < 2) keys.push("fallback-life");
  const heading = headingFor([item(keys[0]), item(keys[1] === keys[0] ? "fallback-life" : keys[1], "book")], fallbackLife);
  assertNoInternalId(heading, "unnamed");
  assert.ok(heading.headline.startsWith("この記事に関連する"), heading.headline);
});

test("今ある記事すべての広告の枠の見出しに、内部の名前が出ない", () => {
  let count = 0;
  for (const file of fs.readdirSync(path.join(root, "content/articles"))) {
    if (!file.endsWith(".json")) continue;
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(root, "content/articles", file), "utf8")); } catch { continue; }
    const plan = offerPlanForArticle({ slug: file.replace(/\.json$/, ""), highlights: [], tags: [], keywords: [], ...data });
    for (const box of [plan.offer, plan.rail, plan.inline].filter(Boolean)) assertNoInternalId(box, file);
    count++;
  }
  assert.ok(count > 0);
});
