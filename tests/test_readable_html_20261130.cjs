// 2026-11-30 オーナー「とにかく文字ばっかで…改行も下手で見づらい…REFERENCE も下に伸びすぎて…細部まで詰めが甘い」（台帳 W51）:
// 本文の見出しは文節でだけ改行・日付と数字は割らない・URL の文字はドメインに・3列以上の表はスマホでカード・足もとの REFERENCE は横に並べる。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const Module = require("node:module");

const root = path.resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

// "@/lib/x" を lib/x.ts(x) に向け、.ts/.tsx をその場で JS にする（テストだけの読み込み）
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith("@/")) {
    const base = path.join(root, request.slice(2));
    for (const ext of [".ts", ".tsx", ""]) if (fs.existsSync(base + ext)) return base + ext;
  }
  return origResolve.call(this, request, parent, ...rest);
};
for (const ext of [".ts", ".tsx"]) {
  require.extensions[ext] = (m, filename) => {
    const out = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    m._compile(out, filename);
  };
}
const { readableHtml, phraseText, keepFigures, tidyBareUrls, labelTableCells } = require(path.join(root, "lib/readable-html.ts"));
const { phraseChunks } = require(path.join(root, "lib/highlight.tsx"));

test("[W51] 本文の見出しは文節の切れ目にだけ <wbr>。「どう｜いう」のような短いひらがなは割らない", () => {
  const out = readableHtml('<h2 data-rv="" id="sec-2">型番が合うだけでは対象と決まらないのは、どういうことですか</h2>');
  assert.match(out, /^<h2 data-rv="" id="sec-2">型番が<wbr>/);
  assert.match(out, /どういう/);
  assert.doesNotMatch(out, /どう<wbr>いう/);
  assert.ok(phraseChunks("どういうこと").join("|").startsWith("どういう"));
  // 文字は変えない（<wbr> を除けば元どおり）
  assert.equal(out.replace(/<wbr>/g, ""), '<h2 data-rv="" id="sec-2">型番が合うだけでは対象と決まらないのは、どういうことですか</h2>');
  // 記号は escape したまま
  assert.equal(phraseText("A&amp;B").replace(/<wbr>/g, ""), "A&amp;B");
});

test("[W51] 段落の日付・数字と単位は1つのかたまり（.nw）にする。リンク先・タグの中は触らない", () => {
  assert.equal(keepFigures("2026年11月11日に発表"), '<span class="nw">2026年11月11日</span>に発表');
  assert.match(keepFigures("低圧は1.00円/kWh引き"), /<span class="nw">1\.00円\/kWh<\/span>/);
  assert.match(keepFigures("計305,660台"), /<span class="nw">305,660台<\/span>/);
  const html = '<p>対象は<a href="https://x.jp/2026年1月">2026年1月分</a>から</p>';
  const out = readableHtml(html);
  assert.match(out, /href="https:\/\/x\.jp\/2026年1月"/);
  assert.match(out, /<a href="[^"]+"><span class="nw">2026年1月<\/span>分<\/a>/);
  assert.equal(out.replace(/<\/?span[^>]*>/g, ""), html);
});

test("[W51] URL そのものが文字のリンクはドメインを文字にする（href はそのまま）", () => {
  const out = tidyBareUrls('<li>ページ：<a href="https://www.yamaha-motor.co.jp/recall/pas/2022-04-05/" target="_blank">https://www.yamaha-motor.co.jp/recall/pas/2022-04-05/</a></li>');
  assert.match(out, /href="https:\/\/www\.yamaha-motor\.co\.jp\/recall\/pas\/2022-04-05\/"/);
  assert.match(out, />yamaha-motor\.co\.jp<\/a>/);
  assert.doesNotMatch(out, />https?:\/\//);
});

test("[W51] 3列以上の表はセルに列の見出し（data-label）を付け、中身を1つの span に包む。2列の表は触らない", () => {
  const three = "<table><thead><tr><th>状況</th><th>おすすめ</th><th>理由</th></tr></thead><tbody><tr><td>型番が一致</td><td><strong>使用を止める</strong>（すぐ）</td><td>発火のおそれ</td></tr></tbody></table>";
  const out = labelTableCells(three);
  assert.match(out, /<table data-cards="">/);
  assert.match(out, /<td data-label="おすすめ"><span class="tdv"><strong>使用を止める<\/strong>（すぐ）<\/span><\/td>/);
  const two = "<table><thead><tr><th>型番</th><th>窓口</th></tr></thead><tbody><tr><td>X0T</td><td>ヤマハ</td></tr></tbody></table>";
  assert.equal(labelTableCells(two), two);
  const css = read("app/globals.css");
  assert.match(css, /@media \(max-width: 639px\)[\s\S]*table\[data-cards\][\s\S]*td::before[\s\S]*content: attr\(data-label\)/);
});

test("[W51] 記事の本文と答えの表はすべて readableHtml を通る", () => {
  assert.equal((read("components/ArticleProse.tsx").match(/readableHtml\(/g) || []).length, 3);
  assert.match(read("components/noir/noirArticlePage.tsx"), /readableHtml\(answer\.html\)/);
  assert.match(read("app/articles/[slug]/page.tsx"), /readableHtml\(answer\.html\)/);
});

test("[W51] 足もとの REFERENCE は用途ごとのまとまりを横に並べる（1列に縦に伸ばさない）", () => {
  const footer = read("components/Footer.tsx");
  assert.match(footer, /REFERENCE_GROUPS/);
  assert.match(footer, /grid-cols-2[^"]*lg:grid-cols-4/);
  assert.doesNotMatch(footer, /REFERENCE_LINKS\.map/);
  // 会社・発信元は折り返して横に詰める
  assert.match(footer, /COMPANIES<\/p>\s*<ul className="mt-4 flex flex-wrap/);
  assert.match(footer, /SOURCES<\/p>\s*<ul className="mt-4 flex flex-wrap/);
});
