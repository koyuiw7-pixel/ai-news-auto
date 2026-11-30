// 計算ツールと特集を「問い＋答え」の形にする（2026-11-30 GEO。検索と AI の回答からの来訪を戻す）。児童手当のページは変えない（チーム決定）。
// 実際に GET() を動かして、中身を確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const root = path.join(__dirname, '..');
const cache = new Map();
function load(rel) {
  const filename = path.join(root, rel);
  if (cache.has(filename)) return cache.get(filename).exports;
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, resolveJsonModule: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = module.paths;
  cache.set(filename, m);
  const origRequire = m.require.bind(m);
  m.require = (spec) => {
    let target = null;
    if (spec.startsWith('@/')) target = spec.slice(2);
    else if (spec.startsWith('./') || spec.startsWith('../')) target = path.relative(root, path.join(path.dirname(filename), spec));
    if (target !== null) {
      for (const ext of ['.ts', '.tsx', '']) {
        const p = path.join(root, target + ext);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) return p.endsWith('.json') ? JSON.parse(fs.readFileSync(p, 'utf8')) : load(path.relative(root, p));
      }
    }
    return origRequire(spec);
  };
  m._compile(compiled, filename);
  return m.exports;
}

let body;
async function llms() {
  if (body === undefined) body = await load('app/llms.txt/route.ts').GET().text();
  return body;
}

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const GEO_TOOLS = ['defense-tax', 'furusato-limit', 'pension-support-benefit', 'denki-gas-discount', 'kogaku-ryoyohi', 'bonus-tedori', 'ikukyu-kyufu'];
const BANNED = /｜|\*\*|→|ざっくり|の人へ/;

test('題名は問い（？）＋答えの数字、最初の文は答え、使わない文字が無い', () => {
  const { TOOL_ANSWERS } = load('lib/tool-answers.ts');
  for (const kind of GEO_TOOLS) {
    const a = TOOL_ANSWERS[kind];
    assert.match(a.title, /？ .+/, kind);
    assert.match(a.heading, /？/, kind);
    assert.match(a.title, /[0-9]/, `${kind}: 題名に答えの数字`);
    assert.match(a.answer, /[0-9]/, `${kind}: 答えに数字`);
    assert.ok(a.description.startsWith(a.answer.split('。')[0]), `${kind}: 説明文は答えから`);
    for (const text of [a.title, a.heading, a.answer, a.description]) assert.doesNotMatch(text, BANNED, kind);
  }
  // 数字は計算機の lib の例の値と同じ
  assert.equal(TOOL_ANSWERS['ikukyu-kyufu'].title, '育休中の給付金はいくら？ 月給30万円なら最初の6か月は月20万1,000円');
  assert.equal(TOOL_ANSWERS['bonus-tedori'].title, '冬のボーナスの手取りはいくら？ 額面50万円なら40万420円');
  assert.equal(TOOL_ANSWERS['furusato-limit'].title, 'ふるさと納税の上限はいくら？ 年収500万円の独身なら6万1,000円');
  assert.match(TOOL_ANSWERS['kogaku-ryoyohi'].answer, /9万2,940円/);
  assert.match(TOOL_ANSWERS['pension-support-benefit'].answer, /月5,620円.*1万1,240円.*6万7,440円/);
  assert.match(TOOL_ANSWERS['denki-gas-discount'].answer, /4,484円/);
  assert.match(TOOL_ANSWERS['defense-tax'].answer, /1%.*2\.1%から1\.1%.*3,150円/);
});

test('7つのページ: 題名・H1・最初の文・出典と更新日・よくある質問（FAQPage は1つ、問いは4〜6個）', () => {
  for (const kind of GEO_TOOLS) {
    const src = read(`app/tools/${kind}/page.tsx`);
    assert.match(src, new RegExp(`TOOL_ANSWERS\\["${kind}"\\]`), kind);
    assert.match(src, /title: answer\.title/, kind);
    assert.match(src, /description: answer\.description/, kind);
    assert.match(src, /heading=\{answer\.heading\}/, kind);
    assert.match(src, /answerSources=\{\[/, kind);
    assert.match(src, /lead=\{`(\$\{answer\.answer\}|育休前の月給が|冬のボーナスが額面)/, `${kind}: 最初の文は答え`);
    assert.equal((src.match(/<ToolFaq/g) ?? []).length, 1, kind);
    assert.doesNotMatch(src, /"@type": "FAQPage"/, `${kind}: FAQPage は ToolFaq だけが出す`);
    const faqBlock = kind === 'ikukyu-kyufu' ? src.slice(src.indexOf('const FAQ'), src.indexOf('export default')) : src.slice(src.indexOf('<ToolFaq'));
    const asked = (faqBlock.match(/\bq: /g) ?? []).length;
    assert.ok(asked >= 4 && asked <= 6, `${kind}: 問いが${asked}個`);
    // コメント（/** … */）の「**」は読者の文ではないので除いて確かめる
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, ''), BANNED, kind);
  }
  const page = read('components/calc/ToolPage.tsx');
  assert.match(page, /faqPageJsonLd\(items\)/);
  assert.match(page, /heading \?\? meta\.title/);
  assert.match(page, /更新日：<time dateTime=\{meta\.checked\}>/);
});

test('児童手当のページは変えない（来訪のある唯一のページ。2026-11-30 チーム決定）', () => {
  const src = read('app/tools/child-allowance/page.tsx');
  assert.match(src, /title: "児童手当はいくら？ 子どもの年齢と人数で12月の支給額を計算"/);
  assert.match(src, /description: meta\.description/);
  assert.doesNotMatch(src, /TOOL_ANSWERS|heading=|answerSources=|<ToolFaq/);
  assert.match(src, /<ToolSection id="faq" title="よくある疑問"/);
  // 特集の案内に出る題名（story.title）も変えない
  const story = load('lib/flagship.ts').getFlagship('third-child-1000man');
  assert.equal(story.title, '第3子に1000万円は決まった？ うちの子どものお金を今の制度で計算');
});

test('特集: 検索向けの題名（seoTitle）は答えつき、FAQ に「いつから」、更新日は公開日より後', () => {
  const fl = load('lib/flagship.ts');
  const story = fl.getFlagship('third-child-1000man');
  const h = fl.flagshipHeadline(story);
  assert.match(h, /？ .*未決定.*月3万円/);
  assert.doesNotMatch(h, BANNED);
  assert.ok(story.faq.some((f) => /いつから/.test(f.q)));
  assert.ok(story.faq.length >= 4 && story.faq.length <= 6);
  assert.ok(new Date(story.updatedAt) > new Date(story.publishedAt));
  assert.match(read('app/stories/[slug]/page.tsx'), /title: flagshipHeadline\(story\)/);
  assert.match(read('components/flagship/FlagshipStoryView.tsx'), /<h1 className="fs-h1">\{flagshipHeadline\(story\)\}<\/h1>/);
});

test('llms.txt に問いと答えの章（計算ツール8つと特集）、サイトマップの日付は直した日', async () => {
  const text = await llms();
  const at = text.indexOf('## よくある問いの答え');
  assert.ok(at > 0);
  const sectionText = text.slice(at, text.indexOf('\n## ', at + 5));
  const { CALCULATORS } = load('lib/calculators.ts');
  for (const c of Object.values(CALCULATORS)) assert.ok(sectionText.includes(`${c.href})`), c.href);
  assert.ok(sectionText.includes('/stories/third-child-1000man)'));
  assert.doesNotMatch(sectionText, /｜|\*\*|→/);
  const { STATIC_LASTMOD } = load('lib/sitemap.ts');
  for (const kind of GEO_TOOLS) assert.equal(STATIC_LASTMOD[`/tools/${kind}`], '2026-11-30', kind);
  assert.equal(STATIC_LASTMOD['/tools/child-allowance'], '2026-11-25');
});
