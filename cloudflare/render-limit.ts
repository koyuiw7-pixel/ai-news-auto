/**
 * 画像（カバー・カード・朝のまとめのシェア画像）の描画を、1つの isolate の中で同時に走らせる数を絞る。
 *
 * 画像の描画は1枚ごとに写真の読み込み・解析（resvg の WebAssembly のメモリは一度増えると戻らない）・PNG を持つ。
 * Meta のクローラー（meta-webindexer）や自社の見回りが1分に何十枚もカバーを開くと、同じ isolate で何枚も同時に描いて
 * Workers の 128MB を超え、その isolate の描画がまとめて落ちていた（exceededMemory。2026-11-26〜29）。
 * isolate の CPU は1本なので、同時に描いても速くはならない。順番に描けばメモリの山だけが低くなる。
 *
 * Workers では、終わったリクエストが作った Promise はもう終われない（cloudflare/shared-load.ts）。そのため
 *   - 枠は「待っていた側が自分で」取る（起こした側は枠を渡さない。取り消された待ち手に枠が渡って消えることがない）
 *   - 起こすときは待っている全員を起こし、各自が空きを確かめ直す
 *   - それでも待ちすぎたら（maxWaitMs）待たずに描く（止まったままにはしない）
 *   - 描いている途中で取り消されたリクエストは finally まで進まないことがあるので、staleMs を過ぎた枠は空いたものとみなす
 */
export type RenderLimit = {
  run<T>(task: () => Promise<T>): Promise<T>;
  /** いま描いている数（テスト・記録用） */
  active(): number;
};

export function renderLimit(max: number, maxWaitMs: number, staleMs: number, now: () => number = Date.now): RenderLimit {
  const slots = new Set<{ at: number }>();
  const running = (): number => {
    const t = now();
    for (const slot of slots) if (t - slot.at > staleMs) slots.delete(slot);
    return slots.size;
  };
  let waiters: Array<() => void> = [];
  const wakeAll = () => {
    const list = waiters;
    waiters = [];
    for (const wake of list) {
      try {
        wake();
      } catch {
        // 待っていたリクエストがもう終わっている（そのリクエストは描かない）
      }
    }
  };
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      const deadline = now() + maxWaitMs;
      while (running() >= max && now() < deadline) {
        // タイマーは自分のリクエストの中で作り、消さない（他のリクエストからタイマーを触らない。先に起こされたら何もしない）
        await new Promise<void>((resolve) => {
          setTimeout(resolve, Math.max(1, deadline - now()));
          waiters.push(resolve);
        });
      }
      const slot = { at: now() };
      slots.add(slot);
      try {
        return await task();
      } finally {
        slots.delete(slot);
        wakeAll();
      }
    },
    active: running,
  };
}

/** 描画を絞る画像の URL（カバー・表紙の写真・カード・朝のまとめのシェア画像） */
export function isImageRenderPath(pathname: string): boolean {
  return pathname.startsWith("/cover/") || pathname.startsWith("/card/") || /^\/digest\/\d{8}\/(share|card)\.png$/.test(pathname);
}
