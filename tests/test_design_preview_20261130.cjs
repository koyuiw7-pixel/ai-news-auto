// 2026-11-30 記事ページの見た目の3つの方向の見比べ（/design-preview/<a|b|c>/<slug>）は、確認用だけ:
// 検索に出さない・本番は自社の確認のときだけ開く・サイトマップやナビに載せない・試作の広告のボタンは本物の広告のリンクにしない。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("見比べのページは noindex・本番は自社の確認のときだけ・決まった記事だけ", () => {
  const page = read("app/design-preview/[variant]/[slug]/page.tsx");
  assert.match(page, /robots: \{ index: false, follow: false/);
  assert.match(page, /x-saisoku-internal/);
  assert.match(page, /env !== "production"/);
  assert.match(page, /\[\.\.\.PREVIEW_SLUGS, "home"\]\.includes\(slug\)/);
});

test("見比べのページはサイトマップ・ナビ・足もとにリンクしない", () => {
  for (const f of ["lib/sitemap.ts", "components/Footer.tsx", "components/Header.tsx", "lib/nav.ts"]) {
    if (fs.existsSync(path.join(root, f))) assert.doesNotMatch(read(f), /design-preview/, f);
  }
});

test("試作の広告のボタンは本物の広告のリンクにしない（見比べのクリックを広告の数字に混ぜない）", () => {
  const src = read("components/design-preview/Variants.tsx");
  assert.match(src, /href="#preview-ad"/);
  assert.doesNotMatch(src, /item\.url|a8\.net/);
  assert.doesNotMatch(read("components/design-preview/design-preview.css"), /yellow|beige|khaki|gold/i);
});
