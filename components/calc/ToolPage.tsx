import type { ReactNode } from "react";
import Link from "next/link";
import AssetShell, { Crumbs } from "@/components/assets/AssetShell";
import { Calculator, CALC_NOTES } from "@/components/calc/CalculatorBox";
import { CALCULATORS, checkedDateJa, toolPageJsonLd, type CalculatorKind } from "@/lib/calculators";
import { siteConfig } from "@/site.config";
import { Phrases } from "@/lib/highlight";
import { moneyRowsForTool, toolRelatedArticleSlugs } from "@/lib/money-pages";
import { getAllArticles, getArticleSummary } from "@/lib/articles";
import { getHowto } from "@/lib/howto";
import { articleTitle } from "@/lib/headline";
import { faqPageJsonLd } from "@/lib/structured-data";

export type ToolSource = { href: string; label: string };
export type ToolFaqItem = { q: string; a: string };

/**
 * 計算機の単独ページ（/tools/*）の共通の枠。一覧（/tools）は無く、/tools は next.config.ts で転送する（2026-11-03）。
 * afterCalc は、計算の結果のすぐ下に置くもの（ふるさと納税の上限額のページの PR の囲みなど。2026-11-10）
 * heading は H1 を検索される問いの形にするとき（無ければ meta.title）。answerSources は、最初の文（答え）のすぐ下に出す
 * 公式の出典と「更新日」（出典を確かめた日＝meta.checked）。どちらも 2026-11-30 GEO。児童手当のページは渡さない（ページを変えない）
 */
export default function ToolPage({
  kind,
  lead,
  heading,
  answerSources,
  intro,
  afterCalc,
  children,
}: {
  kind: CalculatorKind;
  lead: string;
  heading?: string;
  answerSources?: ToolSource[];
  intro?: ReactNode;
  afterCalc?: ReactNode;
  children?: ReactNode;
}) {
  const meta = CALCULATORS[kind];
  const jsonLd = toolPageJsonLd(kind, siteConfig);
  return (
    <AssetShell>
      <script type="application/ld+json" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <Crumbs items={[{ href: "/", label: "ホーム" }, { label: meta.title }]} />
      <header className="mt-5">
        <h1 className="t-h1 text-ink"><Phrases text={heading ?? meta.title} /></h1>
        <p className="t-lead mt-3">{lead}</p>
        {answerSources && answerSources.length > 0 ? (
          <p className="mt-3 max-w-[40em] text-note leading-[1.75] text-ink-soft" data-answer-sources="">
            出典：
            {answerSources.map((source, i) => (
              <span key={source.href}>
                {i > 0 ? "、" : ""}
                <a href={source.href} target="_blank" rel="noopener" className="text-accent underline underline-offset-4">
                  {source.label}
                </a>
              </span>
            ))}
            。更新日：<time dateTime={meta.checked}>{checkedDateJa(meta.checked)}</time>（出典の公式ページで数字を確かめた日）
          </p>
        ) : null}
        {/* 題名のすぐ下の案内（計算つきの特集へ。components/flagship/FlagshipLink.tsx。2026-11-28） */}
        {intro}
      </header>
      {/* 計算・注記・afterCalc を1つの縦の並びにする。広告の見た目 B（<html data-adv="b">。components/ToolAdCard.tsx の .tad-b）は、
          CSS の order で計算の結果のすぐ下（注記より前）に出す（app/globals.css の .tool-flow > .tool-ad-slot。A か B の片方だけを描く。2026-11-27 オーナー「配置と見た目が魅力０」） */}
      <div className="tool-flow flex flex-col">
        <section aria-label="計算" className="mt-7 rounded-2xl border border-line-strong p-5 sm:p-6">
          <Calculator calc={{ kind }} />
        </section>
        <p className="mt-4 max-w-[40em] text-note leading-[1.75] text-ink-soft">{CALC_NOTES[kind]}</p>
        <p className="mt-2 max-w-[40em] text-note leading-[1.75] text-ink-soft">入力した数字は、この画面の中の計算だけに使います。送信・保存はしません。</p>
        <p className="mt-2 max-w-[40em] text-note leading-[1.75] text-ink-soft">
          出典の公式ページを確かめた日：<time dateTime={meta.checked}>{checkedDateJa(meta.checked)}</time>
        </p>
        {afterCalc}
      </div>
      <OtherCalcs kind={kind} />
      {children ? <div className="mt-12 max-w-[40em]">{children}</div> : null}
      <ToolRelated href={meta.href} />
    </AssetShell>
  );
}

/**
 * 結果と広告のすぐ下に、ほかの「自分の場合」の計算へのリンク（2026-11-26）。
 * 11/26 は児童手当のページに1日290人が来ても、2ページ目へ進んだ人がほぼ0だった。関連のリンクがページのいちばん下にしか無かったため
 */
function OtherCalcs({ kind }: { kind: CalculatorKind }) {
  const others = (Object.keys(CALCULATORS) as CalculatorKind[]).filter((k) => k !== kind);
  if (others.length === 0) return null;
  return (
    <nav aria-label="ほかの計算" className="mt-8 max-w-[40em] rounded-xl border border-line-strong px-4 py-4" data-other-calcs>
      <p className="text-note font-bold text-ink">ほかにも「自分の場合」を計算できます</p>
      <ul className="mt-2 grid gap-1.5 text-desc">
        {others.map((k) => (
          <li key={k}>
            <Link href={CALCULATORS[k].href} className="text-accent underline underline-offset-4">
              {CALCULATORS[k].title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** 単独ページの説明の章。id は見出し（h2）に付け、ページ内リンクと AI の回答からの引用先にする */
export function ToolSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-0">
      <h2 id={id} className="t-h2 scroll-mt-24 border-b border-line-strong pb-2.5">{title}</h2>
      <div className="mt-4 grid gap-3 text-desc leading-[1.85] text-ink-soft">{children}</div>
    </section>
  );
}

/**
 * 「よくある質問」の章と FAQPage の構造化データ（ページに見えている問いと同じ文。1ページに1つ。2026-11-30 GEO）。
 * 問いは検索される言い方に合わせる（例「育休中は手取り10割になるって本当ですか」）。答えは短く、出典を章の終わりに書く
 */
export function ToolFaq({ items, sources, title = "よくある質問" }: { items: ToolFaqItem[]; sources?: ReactNode; title?: string }) {
  const jsonLd = faqPageJsonLd(items);
  return (
    <ToolSection id="faq" title={title}>
      {jsonLd ? <script type="application/ld+json" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} /> : null}
      {items.map((item) => (
        <div key={item.q} className="grid gap-1.5" data-faq-item="">
          <h3 className="font-bold text-ink">{item.q}</h3>
          <p>{item.a}</p>
        </div>
      ))}
      {sources ? <p>出典：{sources}</p> : null}
    </ToolSection>
  );
}

/**
 * 計算ツールから、同じ話題の記事と手続きガイドへ（表は lib/money-pages.ts。2026-11-10 M2・SEO A12）。
 * 記事からツールへは calculatorForArticle（lib/calculators.ts）が案内するので、行き来できる。広告の枠と位置は変えない
 */
function ToolRelated({ href }: { href: string }) {
  const articles = toolRelatedArticleSlugs(href, getAllArticles()).flatMap((slug) => {
    const article = getArticleSummary(slug);
    return article ? [{ href: `/articles/${slug}`, label: articleTitle(article) }] : [];
  });
  const guides = [...new Set(moneyRowsForTool(href).flatMap((row) => row.guides ?? []))].flatMap((slug) => {
    const guide = getHowto(slug);
    return guide ? [{ href: `/guides/${slug}`, label: guide.title }] : [];
  });
  const links = [...articles, ...guides];
  if (links.length === 0) return null;
  return (
    <section aria-labelledby="tool-related-heading" className="mt-12 max-w-[40em]">
      <h2 id="tool-related-heading" className="t-h2 border-b border-line-strong pb-2.5">関連する記事とガイド</h2>
      <ul className="mt-4 grid list-disc gap-1.5 pl-5 text-desc leading-[1.85] text-ink-soft">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="text-accent underline underline-offset-4">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
