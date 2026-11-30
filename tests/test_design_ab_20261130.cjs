// 2026-11-30 記事ページの見た目の A/B（cur 今の見た目 / ans 答えカード）と、同じ商品の広告の重なりの A/B（ad2 今のまま / ad1 1回だけ）。lib/design-ab.ts
// 決まり: どちらの arm も同じ HTML（文・リンク・見出しの文字・構造化データ・広告の枠）。ロボット・自動ブラウザは今の見た目・今の広告に固定。
// 答えカードの図は記事に書かれた数字・日付だけ（作らない・別の量を取り違えない）。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

function load(file) {
  const out = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", out)(mod, mod.exports, require);
  return mod.exports;
}
const ab = load("lib/design-ab.ts");

test("数字のタイルは「名前は／が＋数字＋単位」だけ。/m3・/kWh のような別の量・日付は拾わない", () => {
  assert.deepEqual(ab.statsFromLines(["対象は計305,660台で、回収率は2026年10月31日時点で71.0%。"]), [
    { value: "305,660", unit: "台", label: "対象" },
    { value: "71.0", unit: "%", label: "回収率" },
  ]);
  assert.deepEqual(ab.statsFromLines(["中部電力ミライズの都市ガスは1月分4.0円/m3、2・3月分18.0円/m3を差し引き"]), []);
  assert.deepEqual(ab.statsFromLines(["2027年1月から値引き"]), []);
});

test("期限は「〜まで／〜から／N日以内」だけ", () => {
  assert.equal(ab.deadlineFromLines(["申し込みは12月10日（水）までに"]), "12月10日（水）まで");
  assert.equal(ab.deadlineFromLines(["対象を確認する"]), null);
});

test("流れは日まである日付が3つ以上のときだけ。期間（2026年12月使用分）は出来事にしない", () => {
  const html = "<p>2022年4月5日から回収と交換を続けています。</p><p>2026年10月29日、大阪府で火災が発生しました。</p><p>2026年11月10日、消費者庁が公表しました。</p><p>2026年12月使用分から値引きです。</p>";
  const t = ab.timelineFromHtml(html);
  assert.deepEqual(t.map((x) => x.date), ["2022年4月5日", "2026年10月29日", "2026年11月10日"]);
  assert.deepEqual(ab.timelineFromHtml("<p>2026年11月10日、公表しました。</p>"), []);
});

test("横棒グラフは単位のそろった数字の列のある表だけ", () => {
  const html = "<table><tr><th>型</th><th>対象台数</th></tr><tr><td>X0T</td><td>230,534台</td></tr><tr><td>X0U</td><td>14,302台</td></tr></table>";
  const bars = ab.barsFromHtml(html);
  assert.equal(bars.title, "対象台数");
  assert.deepEqual(bars.rows.map((r) => r.value), [230534, 14302]);
  assert.equal(ab.barsFromHtml("<table><tr><th>a</th><th>b</th></tr><tr><td>x</td><td>はい</td></tr><tr><td>y</td><td>いいえ</td></tr></table>"), null);
});

test("arm を決める文: ロボット・自動ブラウザは cur / ad2 に固定、?dz= ?adup= は覚えない", () => {
  const dz = ab.designArmScript(/bot|crawl/i);
  assert.match(dz, /navigator\.webdriver/);
  assert.match(dz, /Z="cur"/);
  assert.match(dz, /saisoku:dz/);
  assert.match(dz, /catch\(e\)\{document\.documentElement\.setAttribute\("data-dz","cur"\)\}/);
  const ad = ab.adDupArmScript(/bot|crawl/i);
  assert.match(ad, /Y="ad2"/);
  assert.match(ad, /saisoku:adup/);
  assert.match(ad, /catch\(e\)\{document\.documentElement\.setAttribute\("data-adup","ad2"\)\}/);
  // ?dz= で固定した表示は localStorage に書かない（書くのは自分で決めたときだけ）
  for (const [text, key] of [[dz, "saisoku:dz"], [ad, "saisoku:adup"]]) assert.equal(text.split(`localStorage.setItem("${key}"`).length, 2);
  // 2つの A/B は別の鍵（2×2）
  assert.notEqual(ab.DESIGN_STORAGE_KEY, ab.AD_DUP_STORAGE_KEY);
  const layout = read("app/layout.tsx");
  assert.match(layout, /designArmScript\(ARM_BOT_UA\) \+ adDupArmScript\(ARM_BOT_UA\)/);
  assert.match(layout, /mediapartners\|adsbot/);
});

test("答えカードの見た目は CSS だけで切り替える（同じ HTML）。黄色・ベージュは使わない。UI の文字に「｜」を足さない", () => {
  const css = read("components/noir/design-ab.css");
  assert.match(css, /\.dz-only \{\s*display: none;/);
  assert.match(css, /:root\[data-dz="ans"\] \.noir \.dz-only/);
  assert.match(css, /:root\[data-adup="ad1"\] \.adup-2 \{\s*display: none;/);
  assert.doesNotMatch(css, /yellow|beige|khaki|gold/i);
  for (const f of ["components/noir/design-ab.css", "components/noir/DesignAb.tsx", "components/noir/DesignFold.tsx", "lib/design-ab.ts"]) assert.doesNotMatch(read(f), /｜/, f);
  // 答えカードの図は読み上げで2回聞かせない
  assert.match(read("components/noir/DesignAb.tsx"), /className="dz-only dz-extra" aria-hidden="true"/);
});

test("計測: arm（z・y）と記事の終わり（e）を送り、Worker が arm ごとに集計する", () => {
  const beacon = read("components/ReadingBeacon.tsx");
  assert.match(beacon, /\[data-dz-page\]/);
  assert.match(beacon, /\[data-adup-page\]/);
  assert.match(beacon, /\[data-read-end\]/);
  const worker = read("cloudflare/reading.ts");
  assert.match(worker, /byDesign: \{ cur: shape\(byDesign\.cur\), ans: shape\(byDesign\.ans\) \}/);
  assert.match(worker, /byAdDup: \{ ad2: shape\(byAdDup\.ad2\), ad1: shape\(byAdDup\.ad1\) \}/);
  assert.match(read("lib/ad-seen.ts"), /byDup: list\(tables\.dup/);
  assert.match(read("components/AffClickTracker.tsx"), /dup === "ad1" \|\| dup === "ad2"/);
  assert.ok(fs.existsSync(path.join(root, "scripts/design_ab_report.py")));
  // lib/reading.ts の arm の一覧は lib/design-ab.ts と同じ
  const lib = read("lib/reading.ts");
  assert.match(lib, new RegExp(`const DESIGN_ARMS = \\[${ab.DESIGN_ARMS.map((a) => `"${a}"`).join(", ")}\\] as const`));
  assert.match(lib, new RegExp(`const AD_DUP_ARMS = \\[${ab.AD_DUP_ARMS.map((a) => `"${a}"`).join(", ")}\\] as const`));
});
