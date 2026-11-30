import type { ReactNode } from "react";
import Thumb from "@/components/Thumb";
import { Phrases } from "@/lib/highlight";
import type { PreviewAd, PreviewView, Section, SourceLink, Stat } from "@/lib/design-preview";
import { formatDate } from "@/lib/articles";
import "./design-preview.css";

/**
 * 記事ページの見た目の3つの方向（試作。/design-preview/a|b|c/<slug>。2026-11-30）。
 * 決まり（docs/owner_rules.md・メモ saisoku-design-taste）: 黄色・ベージュは使わない／色は強い色1つ＋意味の色（期限＝赤・金額＝緑・注意＝橙）／
 * 広告は1記事1枚・1枚に1ボタン・小さな「PR」の札／大きな数字と写真、文字は少なく。
 * 試作の広告のボタンは本物の広告のリンクにしない（見比べのクリックを広告の数字に混ぜない）。
 */

const yen = (s: Stat) => /円/.test(s.unit);
const tone = (s: Stat) => (yen(s) ? "money" : /%/.test(s.unit) ? "warn" : "count");

function Icon({ name }: { name: "check" | "clock" | "yen" | "alert" | "bulb" | "link" | "q" }) {
  const d: Record<string, string> = {
    check: "M5 12.5l4.2 4.2L19 7",
    clock: "M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z",
    yen: "M7 4l5 7 5-7M12 11v9M8 13h8M8 16.5h8",
    alert: "M12 8v5M12 16.5v.5M10.3 4.2L2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z",
    bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z",
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    q: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4.5M12 17.5v.5M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z",
  };
  return (
    <svg className="dp-ic" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d[name]} />
    </svg>
  );
}

/** 広告（1記事に1枚・ボタンは1つ）。見た目は方向ごとに class で変える */
function AdCard({ ad, variant }: { ad: PreviewAd; variant: "a" | "b" | "c" }) {
  return (
    <aside className={`dp-ad dp-ad-${variant}`} aria-label="広告">
      <div className="dp-ad-top">
        <span className="dp-ad-who">{ad.who}</span>
        <span className="dp-pr" data-allow-small="">PR</span>
      </div>
      <div className="dp-ad-body">
        {variant === "c" && ad.image && (
          <span className="dp-ad-img">
            {/* 広告主の素材の画像（試作でも作り替えない） */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={ad.image} alt="" loading="lazy" />
          </span>
        )}
        <div className="dp-ad-main">
          <p className="dp-ad-h">
            <Phrases inline text={ad.headline} />
          </p>
          {ad.chips.length > 0 && (
            <dl className="dp-ad-chips">
              {ad.chips.map((c) => (
                <div key={c.label}>
                  <dt>{c.label}</dt>
                  <dd>{c.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      <a className="dp-ad-btn" href="#preview-ad" data-preview-ad="">
        {ad.cta}
      </a>
      <p className="dp-ad-name">{ad.name}</p>
    </aside>
  );
}

/** 出典（URL を並べない。名前＋ドメインの短い行。長くても折り返して横にはみ出さない） */
function Sources({ items, variant }: { items: SourceLink[]; variant: "a" | "b" | "c" }) {
  if (items.length === 0) return null;
  return (
    <section className={`dp-src dp-src-${variant}`} aria-labelledby={`src-${variant}`}>
      <p id={`src-${variant}`} className="dp-src-h">
        <Icon name="link" /> この記事の出典（{items.length}件）
      </p>
      <ol>
        {items.map((s, i) => (
          <li key={s.url}>
            {variant === "b" && <span className="dp-src-n">{i + 1}</span>}
            <a href={s.url} target="_blank" rel="noopener">
              <span className="dp-src-name">{s.name}</span>
              <span className="dp-src-host">{s.host}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Meta({ view }: { view: PreviewView }) {
  return (
    <p className="dp-meta">
      <b>{view.genre}</b>
      <span>{view.origin}</span>
      <time dateTime={view.published}>{formatDate(view.published)}</time>
    </p>
  );
}

function Steps({ view, numbered = true }: { view: PreviewView; numbered?: boolean }) {
  if (view.steps.length === 0) return null;
  return (
    <ol className={`dp-steps${numbered ? "" : " dp-steps-check"}`}>
      {view.steps.map((s, i) => (
        <li key={i}>
          <span className="dp-step-n" aria-hidden>
            {numbered ? i + 1 : <Icon name="check" />}
          </span>
          <span>
            <Phrases inline text={s.action} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function Worries({ view }: { view: PreviewView }) {
  if (view.worries.length === 0) return null;
  return (
    <section className="dp-qa" aria-label="よくある不安">
      {view.worries.map((w, i) => (
        <details key={w.q} open={i === 0}>
          <summary>
            <Icon name="q" />
            <span>
              <Phrases inline text={w.q} />
            </span>
          </summary>
          <p>{w.a}</p>
        </details>
      ))}
    </section>
  );
}

/* ========================================================================= */
/* A：答えカード（読者の数字・期限・やることを最初の1画面に）                     */
/* ========================================================================= */
export function VariantA({ view }: { view: PreviewView }) {
  const [main, ...rest] = view.sections;
  const half = Math.ceil(rest.length / 2);
  return (
    <article className="dp dp-a">
      <header className="dp-a-head">
        <Meta view={view} />
        <h1>
          <Phrases text={view.title} />
        </h1>
      </header>

      <section className="dp-a-answer" aria-label="答え">
        <p className="dp-a-kick">要するに</p>
        <p className="dp-a-lead">{view.lead}</p>
        {view.stats.length > 0 && (
          <div className="dp-a-stats">
            {view.stats.slice(0, 2).map((s) => (
              <div key={s.value + s.unit} className={`dp-stat dp-t-${tone(s)}`}>
                <b>
                  {s.value}
                  <i>{s.unit}</i>
                </b>
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        )}
        {view.deadline && (
          <p className="dp-chip dp-chip-deadline">
            <Icon name="clock" /> 期限・時期 <b>{view.deadline}</b>
          </p>
        )}
      </section>

      {view.steps.length > 0 && (
        <section className="dp-a-do" aria-labelledby="a-do">
          <h2 id="a-do">
            <Icon name="check" /> あなたがやること
          </h2>
          <Steps view={view} />
        </section>
      )}

      {view.ad && <AdCard ad={view.ad} variant="a" />}

      {view.cover && (
        <figure className="dp-cover">
          <span className="dp-cover-img">
            <Thumb src={view.cover.src} alt="" fill sizes="(min-width: 768px) 680px, 100vw" className="object-cover" />
            {view.cover.ai && <span className="dp-ai" data-allow-small="">イメージ（AI生成）</span>}
          </span>
        </figure>
      )}

      {view.insight[0] && (
        <aside className="dp-tip">
          <p className="dp-tip-h">
            <Icon name="bulb" /> 知っておきたいこと
          </p>
          <p>{view.insight[0]}</p>
        </aside>
      )}

      {main && <SectionCard s={main} n={1} open />}
      {rest.slice(0, half).map((s, i) => (
        <SectionCard key={s.id} s={s} n={i + 2} />
      ))}
      <Worries view={view} />
      {rest.slice(half).map((s, i) => (
        <SectionCard key={s.id} s={s} n={half + i + 2} />
      ))}
      <Sources items={view.sources} variant="a" />
    </article>
  );
}

function SectionCard({ s, n, open = false }: { s: Section; n: number; open?: boolean }) {
  if (!s.title) return <div className="prose dp-prose" dangerouslySetInnerHTML={{ __html: s.html }} />;
  return (
    <section className="dp-a-sec">
      <h2>
        <span className="dp-a-n" aria-hidden>
          {n}
        </span>
        <span>
          <Phrases inline text={s.title} />
        </span>
      </h2>
      <details open={open}>
        <summary>
          <span className="dp-a-sum">{s.lead}</span>
          <span className="dp-a-more">続きを読む</span>
        </summary>
        <div className="prose dp-prose" dangerouslySetInnerHTML={{ __html: s.html.replace(/^\s*<p\b[^>]*>[\s\S]*?<\/p>/i, "") }} />
      </details>
    </section>
  );
}

/* ========================================================================= */
/* B：データニュース（数字・グラフ・時系列が主役）                               */
/* ========================================================================= */

/** 本文の最初の数字の表から、横棒グラフの材料（ラベル・数字）を取り出す */
function barsFrom(sections: Section[]): { title: string; unit: string; rows: { label: string; value: number; text: string }[] } | null {
  for (const s of sections) {
    const t = s.html.match(/<table\b[\s\S]*?<\/table>/i);
    if (!t) continue;
    const heads = Array.from(t[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), (m) => m[1].replace(/<[^>]+>/g, "").trim());
    const rows = Array.from(t[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi))
      .map((r) => Array.from(r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) => m[1].replace(/<[^>]+>/g, "").trim()))
      .filter((r) => r.length >= 2);
    if (rows.length < 2) continue;
    // 数字の列（どの行も「数字＋単位」）を右から探す
    for (let c = rows[0].length - 1; c >= 1; c--) {
      const nums = rows.map((r) => /^([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万円|円|台|人|件|%)?$/.exec((r[c] ?? "").replace(/[約　\s]/g, "")));
      if (nums.every(Boolean)) {
        return {
          title: `${heads[c] ?? ""}の内訳`,
          unit: nums[0]?.[2] ?? "",
          rows: rows.map((r, i) => ({ label: r[0], value: Number(nums[i]![1].replace(/,/g, "")), text: r[c] })),
        };
      }
    }
  }
  return null;
}

const DATE_RE = /(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?/g;
function timelineFrom(sections: Section[]): { date: string; key: number; text: string }[] {
  const out = new Map<string, { date: string; key: number; text: string }>();
  for (const s of sections) {
    const text = s.html.replace(/<[^>]+>/g, "");
    for (const sentence of text.split("。")) {
      for (const m of sentence.matchAll(DATE_RE)) {
        const label = `${m[1]}年${m[2]}月${m[3] ? `${m[3]}日` : ""}`;
        if (out.has(label)) continue;
        const rest = sentence.slice((m.index ?? 0) + m[0].length).replace(/^[、，,に]?/, "").trim();
        if (rest.length < 6) continue;
        out.set(label, { date: label, key: Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3] ?? 0), text: rest.slice(0, 34) + (rest.length > 34 ? "…" : "") });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.key - b.key).slice(0, 5);
}

export function VariantB({ view }: { view: PreviewView }) {
  const [hero, ...more] = view.stats;
  const bars = barsFrom(view.sections);
  const max = bars ? Math.max(...bars.rows.map((r) => r.value)) : 1;
  const timeline = timelineFrom(view.sections);
  return (
    <article className="dp dp-b">
      <header className="dp-b-hero">
        <Meta view={view} />
        <h1>
          <Phrases text={view.title} />
        </h1>
        {hero && (
          <div className="dp-b-big">
            <b>
              {hero.value}
              <i>{hero.unit}</i>
            </b>
            <span>{hero.label}</span>
          </div>
        )}
      </header>

      <p className="dp-b-lead">{view.lead}</p>

      {more.length > 0 && (
        <div className="dp-b-tiles">
          {more.map((s) => (
            <div key={s.value + s.unit} className={`dp-stat dp-t-${tone(s)}`}>
              <b>
                {s.value}
                <i>{s.unit}</i>
              </b>
              <span>{s.label}</span>
            </div>
          ))}
          {view.deadline && (
            <div className="dp-stat dp-t-deadline">
              <b className="dp-b-date">{view.deadline}</b>
              <span>期限・時期</span>
            </div>
          )}
        </div>
      )}

      {bars && (
        <figure className="dp-b-chart">
          <figcaption>{bars.title}</figcaption>
          <ul>
            {bars.rows.map((r) => (
              <li key={r.label}>
                <span className="dp-b-lbl">{r.label}</span>
                <span className="dp-b-bar">
                  <i style={{ width: `${Math.max(4, (r.value / max) * 100)}%` }} />
                </span>
                <span className="dp-b-val">{r.text}</span>
              </li>
            ))}
          </ul>
        </figure>
      )}

      {view.steps.length > 0 && (
        <section className="dp-b-do" aria-labelledby="b-do">
          <h2 id="b-do">確かめること</h2>
          <Steps view={view} numbered={false} />
        </section>
      )}

      {view.ad && <AdCard ad={view.ad} variant="b" />}

      {timeline.length >= 2 && (
        <section className="dp-b-time" aria-labelledby="b-time">
          <h2 id="b-time">これまでの流れ</h2>
          <ol>
            {timeline.map((t) => (
              <li key={t.date}>
                <time>{t.date}</time>
                <span>{t.text}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {view.sections.map((s, i) => (
        <section key={s.id} className="dp-b-sec">
          {s.title && (
            <h2>
              <span className="dp-b-n" aria-hidden>
                {String(i + 1).padStart(2, "0")}
              </span>
              <Phrases inline text={s.title} />
            </h2>
          )}
          <div className="prose dp-prose" dangerouslySetInnerHTML={{ __html: s.html }} />
        </section>
      ))}
      <Worries view={view} />
      <Sources items={view.sources} variant="b" />
    </article>
  );
}

/* ========================================================================= */
/* C：マガジン（写真・引用・章ごとに違う形の区切り）                              */
/* ========================================================================= */
export function VariantC({ view }: { view: PreviewView }) {
  const blocks: ReactNode[] = [];
  view.sections.forEach((s, i) => {
    blocks.push(
      <section key={s.id} className={`dp-c-sec${i % 2 === 1 ? " dp-c-tint" : ""}`}>
        {s.title && (
          <h2>
            <Phrases inline text={s.title} />
          </h2>
        )}
        <div className="prose dp-prose" dangerouslySetInnerHTML={{ __html: s.html }} />
      </section>,
    );
    if (i === 0 && view.insight[0])
      blocks.push(
        <blockquote key="pull" className="dp-c-pull">
          <p>{view.insight[0]}</p>
          <cite>公式資料から</cite>
        </blockquote>,
      );
    if (i === 1 && view.ad) blocks.push(<AdCard key="ad" ad={view.ad} variant="c" />);
    if (i === 2) blocks.push(<Worries key="qa" view={view} />);
  });
  return (
    <article className="dp dp-c">
      <header className={`dp-c-hero${view.cover ? "" : " dp-c-nophoto"}`}>
        {view.cover && (
          <span className="dp-c-img">
            <Thumb src={view.cover.src} alt="" fill priority sizes="(min-width: 768px) 760px, 100vw" className="object-cover" />
          </span>
        )}
        <div className="dp-c-title">
          <Meta view={view} />
          <h1>
            <Phrases text={view.title} />
          </h1>
        </div>
        {view.cover?.ai && <span className="dp-ai" data-allow-small="">イメージ（AI生成）</span>}
      </header>

      <p className="dp-c-lead">{view.lead}</p>

      {view.points.length > 0 && (
        <ol className="dp-c-points" aria-label="ポイント">
          {view.points.map((p, i) => (
            <li key={p}>
              <b aria-hidden>{i + 1}</b>
              <span>{p}</span>
            </li>
          ))}
        </ol>
      )}

      {view.steps.length > 0 && (
        <section className="dp-c-do" aria-labelledby="c-do">
          <h2 id="c-do">今日できること</h2>
          <Steps view={view} numbered={false} />
        </section>
      )}

      {blocks}
      {view.sections.length < 2 && view.ad && <AdCard ad={view.ad} variant="c" />}
      {view.sections.length < 3 && <Worries view={view} />}
      <Sources items={view.sources} variant="c" />
    </article>
  );
}
