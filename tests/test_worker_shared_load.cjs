const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const ts = require("typescript");

// isolate の中で1回だけ読むもの（cloudflare/shared-load.ts）。読み込みを始めたリクエストが先に終わると、
// その Promise は「もう終われない」で失敗する（Workers の handle_cross_request_promise_resolution）。
// 以前はその Promise を置きっぱなしにして、isolate の描画が全部 503 になっていた（2026-11-29）
const root = path.resolve(__dirname, "..");
const sourcePath = path.join(root, "cloudflare/shared-load.ts");
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(root);
loaded._compile(compiled, sourcePath);
const { sharedLoad, settlePending } = loaded.exports;

const CROSS = "This promise was created by a request that has since ended, so it can never settle.";
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("読み込みを始めたリクエストが終わっても、待っていたリクエストは自分で読み直して値を得る", async () => {
  let calls = 0;
  const shared = sharedLoad(async (arg) => {
    calls += 1;
    if (calls === 1) {
      await tick();
      throw new Error(CROSS);
    }
    return { arg, n: calls };
  });
  const results = await Promise.all([shared.get("env"), shared.get("env"), shared.get("env")]);
  // 3つとも同じ値（最初に読み終わったもの）
  assert.equal(results[0], results[1]);
  assert.equal(results[1], results[2]);
  assert.equal(results[0].arg, "env");
  assert.equal(shared.ready(), true);
  // 失敗した1回 + それぞれの読み直し（最大3回）。そのあとは読まない
  const before = calls;
  assert.ok(before >= 2 && before <= 4, String(before));
  assert.equal(await shared.get("env"), results[0]);
  assert.equal(calls, before);
});

test("終われない Promise を置きっぱなしにしない（後から来たリクエストも 503 にならない）", async () => {
  let calls = 0;
  const shared = sharedLoad(async () => {
    calls += 1;
    if (calls === 1) throw new Error(CROSS);
    return "ok";
  });
  // 1回目を待つリクエストは読み直しも失敗したことにする（その isolate の状態を見る）
  await assert.doesNotReject(shared.get());
  assert.equal(await shared.get(), "ok");
});

test("同時のリクエストは読み込みを1回にまとめる（成功するとき）", async () => {
  let calls = 0;
  const shared = sharedLoad(async () => {
    calls += 1;
    await tick();
    return { big: true };
  });
  assert.equal(shared.ready(), false);
  const all = await Promise.all(Array.from({ length: 20 }, () => shared.get()));
  assert.equal(calls, 1);
  assert.ok(all.every((v) => v === all[0]));
  assert.equal(shared.ready(), true);
});

test("2回とも失敗したら呼んだ側に返し（503 にできる）、失敗は覚えずに次のリクエストで読み直す", async () => {
  let calls = 0;
  let broken = true;
  const shared = sharedLoad(async () => {
    calls += 1;
    if (broken) throw new Error("content assets missing: 500");
    return "ok";
  });
  await assert.rejects(shared.get(), /content assets missing/);
  assert.equal(calls, 2);
  assert.equal(shared.ready(), false);
  broken = false;
  assert.equal(await shared.get(), "ok");
});

test("読み込み中の記事 JSON: 失敗したもの（終わったリクエストのもの）は一覧から外す", async () => {
  const ok = Promise.resolve(true);
  const dead = Promise.reject(new Error(CROSS));
  dead.catch(() => {});
  const pending = new Set([ok, dead]);
  await settlePending(pending);
  assert.equal(pending.has(dead), false);
  assert.equal(pending.has(ok), true);
  await settlePending(new Set());
});

test("worker.ts は読み込み中の Promise を isolate に置かない（sharedLoad を使う）", () => {
  const worker = fs.readFileSync(path.join(root, "cloudflare/worker.ts"), "utf8");
  assert.doesNotMatch(worker, /Loading \?\?= \(async/);
  for (const name of ["baseShared", "fontsShared", "retiredShared", "recentShared"]) assert.match(worker, new RegExp(`const ${name} = sharedLoad\\(`), name);
  const config = fs.readFileSync(path.join(root, "open-next.config.ts"), "utf8");
  assert.match(config, /settlePending\(pending\)/);
});
