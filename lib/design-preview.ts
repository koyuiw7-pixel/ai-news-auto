/**
 * 記事ページの新しい見た目の試作（/design-preview/a|b|c/<slug>。2026-11-30 オーナー「全体的なデザイン。文字ばっかで色も単調…」）。
 * 3つの方向（A 答えカード／B データニュース／C マガジン）が同じ記事の中身を使えるよう、記事 JSON から「見せる材料」を1つの形にまとめる。
 * ここは試作の見本だけ。今の記事ページ（app/articles/[slug]）は変えない。数字・日付は記事に書かれたものだけを拾う（作らない）。
 */
import type { FullArticle } from "@/lib/articles";
import { renderMarkdown } from "@/lib/markdown";
import { foldSourceLists } from "@/lib/source-fold";
import { noirBodyHtml, noirCover } from "@/lib/noir";
import { readableHtml } from "@/lib/readable-html";
import { depthOf } from "@/lib/depth";
import { actionAdForArticle } from "@/lib/action-ad";
import { actionAdWithBenefits } from "@/lib/ad-benefits";
import { stripListNumber } from "@/lib/list-number";

export const PREVIEW_VARIANTS = ["a", "b", "c"] as const;
export type PreviewVariant = (typeof PREVIEW_VARIANTS)[number];
/** 試作で見比べる記事（リコール・お金の制度・Muse の解説の3つの型） */
export const PREVIEW_SLUGS = ["yamaha-pas-battery-recall-fire-2026", "yonden-electricity-bill-relief-2027", "third-child-benefit-proposal"];

export type Stat = { value: string; unit: string; label: string };

/**
 * 試作の見比べで使う「答えの数字」。今の記事 JSON には答えの数字の欄（keyFigure）が入っていない記事が多いので、
 * 見比べの3本だけ、本文に書かれている数字から手で選んだ（数字・言葉は本文のまま）。本番にするときは記事を作る段で keyFigure を作る
 */
const PREVIEW_FIGURES: Record<string, Stat[]> = {
  "yamaha-pas-battery-recall-fire-2026": [
    { value: "305,660", unit: "台", label: "交換の対象のバッテリー" },
    { value: "71.0", unit: "%", label: "回収率（2026年10月31日時点）" },
  ],
  "yonden-electricity-bill-relief-2027": [
    { value: "4.5", unit: "円/kWh", label: "2月分・3月分の値引き（低圧）" },
    { value: "1.0", unit: "円/kWh", label: "1月分の値引き（低圧）" },
  ],
  "third-child-benefit-proposal": [
    { value: "3万", unit: "円", label: "第3子以降の児童手当（今の制度・月額）" },
    { value: "1000万", unit: "円", label: "報道された提言案（制度化は未定）" },
  ],
};
export type Section = { id: string; title: string; html: string; lead: string };
export type SourceLink = { name: string; host: string; url: string };
export type PreviewAd = {
  pr: true;
  who: string;
  headline: string;
  name: string;
  chips: { label: string; value: string }[];
  merits: string[];
  cta: string;
  image?: string | null;
};
export type PreviewView = {
  slug: string;
  title: string;
  genre: string;
  origin: string;
  published: string;
  lead: string;
  points: string[];
  stats: Stat[];
  deadline: string | null;
  steps: { action: string; steps: string[] }[];
  insight: string[];
  worries: { q: string; a: string }[];
  sections: Section[];
  sources: SourceLink[];
  cover: { src: string; ai: boolean; credit: string } | null;
  ad: PreviewAd | null;
};

const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
const noStars = (s: string) => s.replace(/\*\*/g, "");

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// 数字＋単位（円・台・人・件・%）。単位の強さで並べ、記事の「答えの数字」を選ぶ
const FIG = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万円|億円|円|万台|台|万人|人|件|％|%|倍)/g;
const UNIT_RANK: Record<string, number> = { 万円: 0, 億円: 0, 円: 0, 万台: 1, 台: 1, 万人: 1, 人: 1, 件: 2, "%": 3, "％": 3, 倍: 3 };

/** 文の中の数字を、その数字を含む句（読点まで）から数字を除いた言葉をラベルにして取り出す */
export function statsFrom(lines: string[], max = 3): Stat[] {
  const found: (Stat & { rank: number; order: number })[] = [];
  let order = 0;
  for (const line of lines) {
    for (const clause of noStars(line).split(/[、。]/)) {
      for (const m of clause.matchAll(FIG)) {
        const value = m[1];
        const unit = m[2] === "％" ? "%" : m[2];
        // 年・日付の一部（「2026年」）は拾わない
        if (/^(19|20)\d\d$/.test(value.replace(/,/g, "")) && !/円|台|人|件/.test(unit)) continue;
        const label = clause
          .replace(m[0], "")
          .replace(/^(は|が|で|の|を|に)/, "")
          .replace(/(は|が|で|の|を|に|と)$/, "")
          .replace(/\s+/g, "")
          .slice(0, 18);
        if (!label || found.some((f) => f.value === value && f.unit === unit)) continue;
        found.push({ value, unit, label, rank: UNIT_RANK[m[2]] ?? 4, order: order++ });
      }
    }
  }
  return found
    .sort((x, y) => x.rank - y.rank || x.order - y.order)
    .slice(0, max)
    .map(({ value, unit, label }) => ({ value, unit, label }));
}

const DEADLINE = /((?:\d{4}年)?\d{1,2}月\d{1,2}日(?:[（(][月火水木金土日][）)])?(?:まで|から)|\d+日以内)/;

export function deadlineFrom(lines: string[]): string | null {
  for (const line of lines) {
    const m = noStars(line).match(DEADLINE);
    if (m) return m[1];
  }
  return null;
}

/** 本文を h2 ごとの章に分ける（章の最初の段落を「この章の答え」として別に持つ） */
export function sectionsOf(html: string): Section[] {
  const parts = html.split(/(?=<h2\b)/i);
  const out: Section[] = [];
  parts.forEach((part, i) => {
    const h = part.match(/^<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    const title = h ? plain(h[1]) : "";
    const rest = h ? part.slice(h[0].length) : part;
    const p = rest.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ id: `s${i}`, title, html: rest, lead: p ? plain(p[1]) : "" });
  });
  return out.filter((s) => s.title || s.html.trim());
}

export async function previewView(article: FullArticle): Promise<PreviewView> {
  const lead = noStars(article.summaryLine || stripListNumber(article.highlights?.[0] ?? "") || article.description || "");
  const points = (article.highlights ?? []).map((h) => noStars(stripListNumber(h))).filter((h) => h && h !== lead).slice(0, 3);
  const depth = depthOf(article);
  const html = readableHtml(noirBodyHtml(foldSourceLists(await renderMarkdown(article.body ?? "")), article));
  const stepsSrc = depth.todaySteps.length > 0 ? depth.todaySteps.map((s) => ({ action: s.action, steps: s.steps ?? [] })) : (article.todayActions ?? []).map((a) => ({ action: a, steps: [] }));
  const sources: SourceLink[] = [];
  const seen = new Set<string>();
  const addSource = (url?: string, name?: string) => {
    if (!url || !/^https?:\/\//.test(url) || seen.has(url)) return;
    seen.add(url);
    sources.push({ url, host: hostOf(url), name: (name || hostOf(url)).replace(/（[^）]*）$/, "") });
  };
  const muse = (article as unknown as { museSources?: { url: string; name: string }[] }).museSources ?? [];
  for (const s of muse) addSource(s.url, s.name);
  addSource(article.sourceUrl, article.sourceName);
  for (const d of depth.officialDesk) addSource(d.url, d.name);

  const cover = noirCover(article);
  const credit = article.imageCredit;
  const raw = actionAdWithBenefits(actionAdForArticle(article), `${article.slug} ${article.title}`);
  const first = raw?.items[0]?.item;
  const ad: PreviewAd | null = first
    ? {
        pr: true,
        who: raw?.title ?? "",
        headline: first.benefit?.headline || first.pitch?.gain || first.name,
        name: first.name,
        chips: (first.benefit?.chips ?? []).slice(0, 2).map((c) => ({ label: c.label, value: c.value })),
        merits: (first.pitch?.merits ?? first.benefit?.points ?? []).slice(0, 2),
        cta: first.pitch?.cta || first.cta || `${first.name}を見る`,
        image: first.image ?? null,
      }
    : null;

  const statLines = [lead, ...points, ...(article.highlights ?? [])];
  return {
    slug: article.slug,
    title: article.title,
    genre: article.genre,
    origin: (article.sourceName || "").split(/[「（(]/)[0].trim(),
    published: article.publishedAt,
    lead,
    points,
    stats: PREVIEW_FIGURES[article.slug] ?? statsFrom(statLines),
    deadline: deadlineFrom([...(article.todayActions ?? []), ...points, lead]),
    steps: stepsSrc.slice(0, 3),
    insight: depth.insight.map((i) => i.text).slice(0, 2),
    worries: depth.worries.map((w) => ({ q: w.q, a: w.a })).slice(0, 3),
    sections: sectionsOf(html),
    sources: sources.slice(0, 6),
    cover: cover ? { src: cover.src, ai: cover.kind === "ai" || credit?.kind === "ai", credit: credit?.provider ?? "" } : null,
    ad,
  };
}
