// トップの「それ、いつ？」の表（content/itsu.json）とカレンダーのファイル（2026-12-22）
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const { items } = JSON.parse(fs.readFileSync(path.join(root, "content/itsu.json"), "utf8"));
const lib = fs.readFileSync(path.join(root, "lib/itsu.ts"), "utf8");
const real = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

test("日付は実在し、早い順。出典は https、確認日あり", () => {
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  assert.deepEqual(items.map((i) => i.date), items.map((i) => i.date).toSorted());
  const cats = [...lib.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  for (const i of items) {
    assert.ok(real(i.date) && real(i.verifiedAt), i.id);
    if (i.end) assert.ok(real(i.end) && i.end > i.date, i.id);
    assert.match(i.id, /^[a-z0-9-]+$/);
    assert.match(i.source, /^https:\/\//, i.id);
    assert.ok(cats.includes(i.cat), i.id);
    assert.doesNotMatch(i.name + i.note, /｜|ざっくり/);
  }
});

test("くわしくのリンク先は実在する", () => {
  const dates = JSON.parse(fs.readFileSync(path.join(root, "content/money-dates.json"), "utf8")).dates.map((d) => `/dates/${d.slug}`);
  for (const { href, id } of items.filter((i) => i.href)) {
    const [, kind, slug] = href.split("/");
    const ok = kind === "dates" ? dates.includes(href) : kind === "articles" ? fs.existsSync(path.join(root, `content/articles/${slug}.json`)) : fs.existsSync(path.join(root, `content/howto/${slug}.json`)) || fs.existsSync(path.join(root, `content/guides/${slug}.json`)) || fs.existsSync(path.join(root, `app/guides/${slug}`));
    assert.ok(ok, `${id}: ${href}`);
  }
});

test("曜日を書いた文は日付と合う", () => {
  for (const i of items) for (const m of i.note.matchAll(/(\d+)月(\d+)日（(.)）/g)) {
    assert.equal("日月火水木金土"[new Date(Date.UTC(Number(i.date.slice(0, 4)), m[1] - 1, m[2])).getUTCDay()], m[3], i.id);
  }
});
