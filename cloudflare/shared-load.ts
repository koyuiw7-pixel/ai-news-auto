/**
 * isolate の中で1回だけ読み込むもの（記事の索引 base.json・カバー用フォント・取り下げ一覧など）を、リクエストをまたいで使い回す。
 *
 * Workers（compatibility_date 2026-10-01 で既定の handle_cross_request_promise_resolution）では、
 * Promise は「作ったリクエストの中でしか」終われない。読み込みを始めたリクエストが先に終わると
 * （画面遷移で取り消された先読み RSC など）、その Promise を待つ他のリクエストは
 * 「This promise was created by a request that has since ended, so it can never settle.」で即座に失敗する。
 * 以前は読み込み中の Promise そのものを isolate に置いていたため、その Promise が二度と終わらず、
 * 失敗時に null へ戻す .catch も走らないまま残り、その isolate の描画が全部 503 になっていた
 * （2026-11-29 の wrangler tail で確認。1日 3,000〜4,000 件、UI check の先読みと読者の先読み）。
 *
 * ここでは、
 *   - 読み終わった「値」だけを使い回す（値はどのリクエストからでも読める）
 *   - 読み込み中の Promise は待ってよいが、失敗したら（他のリクエストが終わった場合を含む）置き場から外し、
 *     このリクエストの中で読み直す（他のリクエストの読み込みには二度頼らない）
 * Workers の外（node のテスト tests/test_worker_shared_load.cjs）でも読めるよう、ほかのファイルには触らない。
 */
export type SharedLoad<A, T> = {
  /** 値を返す。読み込み中なら待ち、失敗したらこのリクエストで1回だけ読み直す */
  get(arg: A): Promise<T>;
  /** 読み終わっているか（Server-Timing の base-cold の印に使う） */
  ready(): boolean;
};

export function sharedLoad<A, T>(load: (arg: A) => Promise<T>): SharedLoad<A, T> {
  let done: { value: T } | null = null;
  let inflight: Promise<T> | null = null;
  // await の後に読み直す（TypeScript が「null のまま」と決めつけないよう関数で読む）
  const current = (): { value: T } | null => done;
  const settle = (value: T): T => {
    // 先に読み終わった値を使う（同じものを何度も読んだときも、全員が同じ値を見る）
    done ??= { value };
    return done.value;
  };
  return {
    async get(arg: A): Promise<T> {
      if (done) return done.value;
      const first = inflight ?? (inflight = load(arg));
      try {
        return settle(await first);
      } catch {
        // 読み込みの失敗か、読み込みを始めたリクエストが終わった（もう終われない Promise）。置き場から外す
        if (inflight === first) inflight = null;
        const settled = current();
        if (settled) return settled.value;
        // このリクエストの中で読み直す。これも失敗したら呼んだ側に返す（呼んだ側が 503 などにする）
        return settle(await load(arg));
      } finally {
        if (current() && inflight === first) inflight = null;
      }
    },
    ready: () => done !== null,
  };
}

/**
 * 読み込み中の記事 JSON（cloudflare/worker.ts の pendingContent）を待つ。他のリクエストが始めたものは、
 * そのリクエストが終わると「もう終われない」で失敗するので、失敗したものは一覧から外す（残すと増え続ける）
 */
export async function settlePending(pending: Set<Promise<unknown>>): Promise<void> {
  if (pending.size === 0) return;
  const list = [...pending];
  const results = await Promise.allSettled(list);
  results.forEach((result, i) => {
    if (result.status === "rejected") pending.delete(list[i]);
  });
}
