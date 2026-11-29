const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

// カバー画像の描画で Workers の 128MB を超えていた（exceededMemory。2026-11-26〜29）ことへの対策の確かめ。
//   - cloudflare/render-limit.ts: 1つの isolate で同時に描く画像の数を絞る（取り消されたリクエストで止まらない）
//   - lib/og-fonts.ts: フォントを1組だけ持ち、仮想 fs の中身を写さない（satori は配列ごとに解析を覚える）
const root = path.resolve(__dirname, "..");

function load(rel, aliases = {}) {
  const sourcePath = path.join(root, rel);
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = new Module(sourcePath, module);
  mod.filename = sourcePath;
  mod.paths = Module._nodeModulePaths(root);
  const baseRequire = mod.require.bind(mod);
  mod.require = (id) => (id in aliases ? aliases[id] : baseRequire(id));
  mod._compile(compiled, sourcePath);
  return mod.exports;
}

const { renderLimit, isImageRenderPath } = load("cloudflare/render-limit.ts");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("同時に描くのは max 枚まで。全部描き終わる", async () => {
  const limit = renderLimit(2, 5_000, 30_000);
  let now = 0;
  let peak = 0;
  const task = async () => {
    now += 1;
    peak = Math.max(peak, now);
    await sleep(10);
    now -= 1;
    return "ok";
  };
  const results = await Promise.all(Array.from({ length: 12 }, () => limit.run(task)));
  assert.equal(results.length, 12);
  assert.ok(results.every((r) => r === "ok"));
  assert.equal(peak, 2);
  assert.equal(limit.active(), 0);
});

test("描画が失敗しても枠は空く", async () => {
  const limit = renderLimit(1, 5_000, 30_000);
  await assert.rejects(limit.run(async () => Promise.reject(new Error("boom"))), /boom/);
  assert.equal(limit.active(), 0);
  assert.equal(await limit.run(async () => 1), 1);
});

test("取り消されて終わらない描画（finally まで進まない）が枠をふさいでも、待ちすぎずに描く", async () => {
  const limit = renderLimit(1, 50, 30_000);
  // 永遠に終わらない描画（取り消されたリクエスト）
  limit.run(() => new Promise(() => {}));
  const started = Date.now();
  assert.equal(await limit.run(async () => "drawn"), "drawn");
  const waited = Date.now() - started;
  assert.ok(waited >= 40 && waited < 2_000, String(waited));
});

test("staleMs を過ぎた枠は空いたものとみなす（その後は待たない）", async () => {
  let clock = 0;
  const limit = renderLimit(1, 60_000, 1_000, () => clock);
  limit.run(() => new Promise(() => {}));
  assert.equal(limit.active(), 1);
  clock = 2_000;
  assert.equal(limit.active(), 0);
  assert.equal(await limit.run(async () => "ok"), "ok");
});

test("起こした相手がもう終わっていても（resolve が投げても）ほかの待ち手は描ける", async () => {
  const limit = renderLimit(1, 5_000, 30_000);
  let release;
  const first = limit.run(() => new Promise((resolve) => (release = resolve)));
  const second = limit.run(async () => "second");
  await sleep(5);
  release("first");
  assert.equal(await first, "first");
  assert.equal(await second, "second");
});

test("絞る画像の URL", () => {
  for (const p of ["/cover/a-b", "/cover/a-b/photo", "/card/x", "/digest/20261129/share.png", "/digest/20261129/card.png"]) assert.equal(isImageRenderPath(p), true, p);
  for (const p of ["/articles/a", "/img/a.jpg", "/digest/20261129", "/", "/covers"]) assert.equal(isImageRenderPath(p), false, p);
});

test("worker.ts は画像の描画を renderLimit で絞る", () => {
  const worker = fs.readFileSync(path.join(root, "cloudflare/worker.ts"), "utf8");
  assert.match(worker, /const imageRenders = renderLimit\(/);
  assert.match(worker, /isImageRenderPath\(url\.pathname\)\) return imageRenders\.run\(/);
});

test("フォントは1組だけ（同じ配列・同じ中身）で、仮想 fs の中身を写さない", () => {
  const contentFs = load("lib/content-fs.ts");
  const font = (n) => new Uint8Array(1024).fill(n);
  const files = new Map([
    ["assets/fonts/NotoSansJP-Black.otf", font(1)],
    ["assets/fonts/NotoSansJP-Bold.otf", font(2)],
    ["assets/fonts/DelaGothicOne-Regular.ttf", font(3)],
  ]);
  globalThis.__SAISOKU_VFS__ = { files, dirs: new Map(), roots: ["assets/fonts"] };
  try {
    const og = load("lib/og-fonts.ts", { "@/lib/content-fs": contentFs });
    const a = og.ogFonts();
    // satori は配列ごとに解析を覚えるので、何度呼んでも同じ配列
    assert.equal(og.ogFonts(), a);
    assert.deepEqual(
      a.map((f) => [f.name, f.weight]),
      [
        ["Noto", 900],
        ["Noto", 700],
        ["Dela", 400],
      ],
    );
    // 写していない（同じメモリを指す）
    assert.equal(a[0].data.buffer, files.get("assets/fonts/NotoSansJP-Black.otf").buffer);
    assert.equal(a[0].data[0], 1);
    assert.equal(a[2].data[0], 3);
    const bold = og.ogBoldFont();
    assert.equal(og.ogBoldFont(), bold);
    assert.deepEqual(
      bold.map((f) => [f.name, f.weight]),
      [["Noto", 700]],
    );
    assert.equal(bold[0].data, a[1].data);
  } finally {
    delete globalThis.__SAISOKU_VFS__;
  }
});

test("画像の画面は lib/og-fonts.ts のフォントを使う（画面ごとに読み直さない）", () => {
  for (const rel of ["app/cover/[slug]/route.tsx", "app/card/[slug]/route.tsx", "lib/card-designs.tsx", "lib/digest-image.tsx", "app/cover/[slug]/photo/route.tsx"]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.match(src, /from "@\/lib\/og-fonts"/, rel);
    assert.doesNotMatch(src, /NotoSansJP-(Black|Bold)\.otf/, rel);
  }
});
