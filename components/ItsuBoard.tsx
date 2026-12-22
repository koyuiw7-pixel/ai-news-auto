"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ItsuItem } from "@/lib/itsu";

type Cat = { slug: string; label: string };
const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const jstToday = (now: number) => at(new Date(now + 9 * 3_600_000).toISOString().slice(0, 10));
const WEEK = "日月火水木金土";
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const dow = (d: string) => WEEK[new Date(at(d)).getUTCDay()];

/** 「年金支給日」でも「年金の支給日」に当たるよう、「の」と記号の差をならす */
const squash = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[の・（）()、。]/g, "");
/** 「年金はいつ？」「確定申告 いつまで」から、さがす言葉だけを取り出す */
const words = (q: string) => q.normalize("NFKC").replace(/(は|って)?\s*いつ(から|まで|ごろ|頃)?(です)?か?|[?!、。]/g, " ").split(/\s+/).map(squash).filter(Boolean);

/** 「あと何日」。期間の途中なら「開催中」ではなく「今日まで・期間中」 */
function left(item: ItsuItem, today: number): { big: string; small: string } {
  const days = Math.round((at(item.date) - today) / DAY);
  if (days > 0) return { big: String(days), small: "日後" };
  if (days === 0) return { big: "今日", small: "" };
  return { big: "期間中", small: "" };
}

/** トップの「それ、いつ？」。探す・種類で絞る・カレンダーに入れる。静的なページなので、開いた日で数え直す */
export default function ItsuBoard({ items, cats, builtAt, host }: { items: ItsuItem[]; cats: readonly Cat[]; builtAt: number; host: string }) {
  const [now, setNow] = useState(builtAt);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Cat | null>(null);
  useEffect(() => setNow(Date.now()), []);
  const today = jstToday(now);

  const shown = useMemo(() => {
    const keys = words(q);
    return items.filter((i) => {
      if (at(i.end ?? i.date) < today) return false;
      if (cat && i.cat !== cat.label) return false;
      const text = squash(`${i.name} ${i.note} ${i.cat}`);
      return keys.every((w) => text.includes(w));
    });
  }, [items, q, cat, today]);

  const plain = !q.trim() && !cat;
  const next = plain ? shown.slice(0, 3) : [];
  const rest = plain ? shown.slice(3) : shown;
  const months = [...rest.reduce((m, i) => {
    const key = i.date.slice(0, 7);
    return m.set(key, [...(m.get(key) ?? []), i]);
  }, new Map<string, ItsuItem[]>())];
  const feed = `webcal://${host}/calendar/${cat?.slug ?? "all"}.ics`;
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed)}`;

  return (
    <section aria-label="日付をさがす">
      <label className="mt-6 flex h-14 items-center gap-3 rounded-xl border-2 border-ink bg-paper px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-live">
        <span className="sr-only">知りたい日付をさがす</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="年金、確定申告…"
          enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent text-[18px] font-bold text-ink outline-none placeholder:font-normal placeholder:text-muted"
        />
        <span aria-hidden className="shrink-0 text-[17px] font-bold text-ink">はいつ？</span>
      </label>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="種類でしぼる">
        {[null, ...cats].map((c) => {
          const on = (c?.slug ?? "") === (cat?.slug ?? "");
          return (
            <button key={c?.slug ?? "all"} type="button" aria-pressed={on} onClick={() => setCat(c)}
              className={`min-h-11 rounded-full border px-4 text-note font-bold ${on ? "border-ink bg-ink text-paper" : "border-line-strong text-ink hover:border-ink"}`}>
              {c?.label ?? "ぜんぶ"}
            </button>
          );
        })}
      </div>

      {next.length > 0 && (
        <>
          <h2 className="mt-9 text-[17px] font-bold text-ink">もうすぐ</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-3">
            {next.map((i) => {
              const l = left(i, today);
              return (
                <li key={i.id} className="flex flex-col rounded-xl border border-line-strong p-4">
                  <p className="font-bold leading-none text-live">
                    <span className={`tabular-nums ${l.small ? "text-[44px]" : "text-[30px]"}`}>{l.big}</span>
                    <span className="ml-1 text-[16px]">{l.small}</span>
                  </p>
                  <p className="mt-2 text-note font-bold tabular-nums text-ink-soft">{md(i.date)}（{dow(i.date)}）{i.end && `〜${md(i.end)}（${dow(i.end)}）`}</p>
                  <p className="mt-1 text-[16.5px] font-bold leading-snug text-ink">{i.name}</p>
                  {i.note && <p className="mt-1 text-note leading-relaxed text-ink-soft">{i.note}</p>}
                  <Acts item={i} />
                </li>
              );
            })}
          </ul>
        </>
      )}

      {shown.length === 0 && (
        <p className="mt-8 rounded-xl bg-surface p-5 text-desc leading-relaxed text-ink-soft">
          この言葉の日付はまだ載せていません。
          <Link href={`/search?q=${encodeURIComponent(q)}`} className="ml-1 font-bold text-ink underline underline-offset-4">記事からさがす</Link>
        </p>
      )}

      {months.map(([key, list]) => (
        <section key={key} aria-labelledby={`m-${key}`} className="mt-9">
          <h2 id={`m-${key}`} className="border-b-2 border-ink pb-1.5 text-[17px] font-bold text-ink">{Number(key.slice(0, 4))}年{Number(key.slice(5))}月</h2>
          <ul className="divide-y divide-line">
            {list.map((i) => {
              const l = left(i, today);
              return (
                <li key={i.id} className="grid grid-cols-[4.2rem_minmax(0,1fr)_auto] gap-x-3 py-3.5">
                  <p className="font-bold tabular-nums leading-tight text-ink">
                    <span className="text-[20px]">{md(i.date)}</span>
                    <span className="block text-meta text-muted">{dow(i.date)}{i.end && `〜${md(i.end)}`}</span>
                  </p>
                  <div className="min-w-0">
                    <p className="text-[16px] font-bold leading-snug text-ink">{i.name}</p>
                    {i.note && <p className="mt-0.5 text-note leading-relaxed text-ink-soft">{i.note}</p>}
                    <Acts item={i} />
                  </div>
                  <p className="whitespace-nowrap text-note font-bold tabular-nums text-ink-soft">{l.small ? `あと${l.big}日` : l.big}</p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <div className="mt-10 rounded-xl bg-surface p-5">
        <h2 className="text-[18px] font-bold leading-snug text-ink">{cat ? `「${cat.label}」の日付` : "この日付"}を、スマホのカレンダーに入れる</h2>
        <p className="mt-1.5 text-note leading-relaxed text-ink-soft">一度入れると、新しく載せた日付もあとから増えます。登録やメールアドレスはいりません。</p>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <a href={feed} data-itsu="subscribe" className="inline-flex min-h-12 items-center rounded-lg bg-ink px-5 text-note font-bold text-paper">iPhone・Macに入れる</a>
          <a href={google} target="_blank" rel="noopener noreferrer" data-itsu="google" className="inline-flex min-h-12 items-center rounded-lg border border-ink px-5 text-note font-bold text-ink">Googleカレンダーに入れる</a>
        </div>
      </div>
    </section>
  );
}

function Acts({ item }: { item: ItsuItem }) {
  const cls = "inline-flex min-h-9 items-center underline underline-offset-4 hover:text-ink";
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 text-note font-semibold text-ink-soft">
      {item.href && <Link href={item.href} className={cls}>くわしく</Link>}
      <a href={`/calendar/${item.id}.ics`} className={cls}>予定に入れる</a>
      <a href={item.source} target="_blank" rel="noopener noreferrer" className={cls}>公式</a>
    </p>
  );
}
