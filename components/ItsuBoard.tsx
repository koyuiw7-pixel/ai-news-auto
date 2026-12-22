"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import type { ItsuItem } from "@/lib/itsu";

type Cat = { slug: string; label: string };
const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const jstToday = (now: number) => at(new Date(now + 9 * 3_600_000).toISOString().slice(0, 10));
/** 検索窓の下に出す、よく調べられる言葉（検索から来た人の言葉から） */
const ASKED = ["年金", "確定申告", "共通テスト", "値上げ", "祝日"];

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
  const [first, ...others] = plain ? shown.slice(0, 4) : [];
  const rest = plain ? shown.slice(4) : shown;
  const months = [...rest.reduce((m, i) => {
    const key = i.date.slice(0, 7);
    return m.set(key, [...(m.get(key) ?? []), i]);
  }, new Map<string, ItsuItem[]>())];
  const feed = `webcal://${host}/calendar/${cat?.slug ?? "all"}.ics`;
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed)}`;

  return (
    <section aria-label="日付をさがす">
      <label className="itsu-search">
        <span className="sr-only">知りたい日付をさがす</span>
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setCat(null); }} placeholder="年金" enterKeyHint="search" />
        <span aria-hidden className="seed">はいつ？</span>
      </label>
      <div className="itsu-asked" role="group" aria-label="よく調べられる日付">
        {ASKED.map((w) => (
          <button key={w} type="button" aria-pressed={q === w} onClick={() => { setQ(q === w ? "" : w); setCat(null); }}>{w}</button>
        ))}
      </div>

      {first && (
        <div className="itsu-next">
          <article className="itsu-hero">
            <Sheet date={first.date} end={first.end} size="l" />
            <div className="min-w-0">
              <p className="itsu-left seed"><Left item={first} today={today} /></p>
              <h2 className="seed itsu-hero-name">{first.name}</h2>
              {first.note && <p className="itsu-note">{first.note}</p>}
              <Acts item={first} />
            </div>
          </article>
          <ul className="itsu-more">
            {others.map((i) => <Row key={i.id} item={i} today={today} />)}
          </ul>
        </div>
      )}

      <div className="itsu-cats" role="group" aria-label="種類でしぼる">
        {[null, ...cats].map((c) => (
          <button key={c?.slug ?? "all"} type="button" aria-pressed={(c?.slug ?? "") === (cat?.slug ?? "")} onClick={() => { setCat(c); setQ(""); }}>
            {c?.label ?? "ぜんぶ"}
          </button>
        ))}
      </div>

      {shown.length === 0 && (
        <p className="mt-6 rounded-xl bg-surface p-5 text-desc leading-relaxed text-ink-soft">
          この言葉の日付はまだ載せていません。
          <Link href={`/search?q=${encodeURIComponent(q)}`} className="ml-1 font-bold text-ink underline underline-offset-4">記事からさがす</Link>
        </p>
      )}

      {months.map(([key, list]) => (
        <section key={key} aria-labelledby={`m-${key}`} className="mt-8">
          <h2 id={`m-${key}`} className="itsu-month seed">{Number(key.slice(5))}月<span>{key.slice(0, 4)}年</span></h2>
          <ul className="itsu-list">
            {list.map((i) => <Row key={i.id} item={i} today={today} />)}
          </ul>
        </section>
      ))}

      <div className="itsu-sub">
        <h2 className="seed">{cat ? `「${cat.label}」の日付` : "この日付"}を、スマホのカレンダーに入れる</h2>
        <p>一度入れると、新しく載せた日付もあとから増えます。会員登録はいりません。</p>
        <div>
          <a href={feed} data-itsu="subscribe" className="is-main">iPhone・Macに入れる</a>
          <a href={google} target="_blank" rel="noopener noreferrer" data-itsu="google">Googleカレンダーに入れる</a>
        </div>
      </div>
    </section>
  );
}

function Left({ item, today }: { item: ItsuItem; today: number }) {
  const l = left(item, today);
  return l.small ? <>あと<b>{l.big}</b>日</> : <b>{l.big}</b>;
}

function Row({ item, today }: { item: ItsuItem; today: number }) {
  return (
    <li className="itsu-row">
      <Sheet date={item.date} end={item.end} />
      <div className="min-w-0">
        <p className="itsu-name">{item.name}</p>
        {item.note && <p className="itsu-note">{item.note}</p>}
      </div>
      <p className="itsu-left"><Left item={item} today={today} /></p>
      <Acts item={item} />
    </li>
  );
}

function Acts({ item }: { item: ItsuItem }) {
  return (
    <p className="itsu-acts">
      {item.href && <Link href={item.href}>くわしく<span className="sr-only">（{item.name}）</span></Link>}
      <a href={`/calendar/${item.id}.ics`}>予定に入れる<span className="sr-only">（{item.name}）</span></a>
      <a href={item.source} target="_blank" rel="noopener noreferrer">公式<span className="sr-only">（{item.name}）</span></a>
    </p>
  );
}
