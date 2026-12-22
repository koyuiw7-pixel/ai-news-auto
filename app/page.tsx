import type { Metadata } from "next";
import Link from "next/link";
import ItsuBoard from "@/components/ItsuBoard";
import SeedFont from "@/components/SeedFont";
import { getAllArticles } from "@/lib/articles";
import { alsoCoveredSentence } from "@/lib/coverage";
import { articleTitle } from "@/lib/headline";
import { pickHomeHeadlines, preferFeatured } from "@/lib/home-lead";
import { ITSU_CATS, itsuItems } from "@/lib/itsu";
import { pageShareImage } from "@/lib/page-share";
import { siteConfig } from "@/site.config";

export const revalidate = false;

/** このページの .seed の見出しに出る文字（種類・日付の名前はデータから足す） */
const SEED_TEXT = "気になるあの日、それ、いつ？はいつ？あと今日期間中0123456789年月日「」の日付をスマホのカレンダーに入れるこの日付のつぎは、いくら？暮らしの新しい知らせ";

const TITLE = "それ、いつ？ 支給日・締切・値上げ・試験の日付がすぐ分かる";
const DESCRIPTION = "年金の支給日、確定申告の締切、値上げ、共通テスト、祝日。知りたい日付だけを公式の発表で確かめて、あと何日かまで1画面で。スマホのカレンダーにもまとめて入れられます。";

// トップだけ og:url を自分（＝サイトのURL）にする。下層ページに引き継がせないため layout には置かない
export const metadata: Metadata = {
  title: { absolute: `${TITLE} - ${siteConfig.siteName}` },
  description: DESCRIPTION,
  openGraph: {
    type: "website", siteName: siteConfig.siteName, locale: siteConfig.locale, url: siteConfig.url, title: TITLE, description: DESCRIPTION,
    images: [{ url: pageShareImage("home"), width: 1200, height: 630, alt: siteConfig.siteName }],
  },
  twitter: { card: "summary_large_image", images: [pageShareImage("home")] },
};

/**
 * トップ＝「それ、いつ？」（2026-12-22 作り直し。オーナー「根底から変えていい」「何のサイトか分かりやすく」）。
 * 日付だけを扱う道具にする。AI の新着・企業の一覧・PR 枠は置かない。ニュースは日付の下に見出しだけ。
 */
export default function HomePage() {
  const all = getAllArticles();
  const headlines = preferFeatured(all, (pool) => pickHomeHeadlines(pool, new Set(), 6));
  return (
    <div className="mx-auto max-w-[820px] px-4 pb-10 pt-7 sm:px-8 sm:pt-12">
      <SeedFont text={`${SEED_TEXT}${itsuItems.map((i) => i.name).join("")}${ITSU_CATS.map((c) => c.label).join("")}`} />
      <h1 className="seed text-[28px] leading-[1.35] text-ink sm:text-[40px]">気になるあの日、<br className="sm:hidden" />それ、いつ？</h1>
      <p className="mt-2 text-[15px] leading-[1.75] text-ink-soft sm:text-desc">支給日も、締切も、値上げも。公式の発表で確かめた日付だけ。</p>

      <ItsuBoard items={itsuItems} cats={ITSU_CATS} builtAt={Date.now()} host={new URL(siteConfig.url).host} />

      <nav aria-label="お金の計算" className="mt-12">
        <h2 className="seed text-[20px] text-ink">日付のつぎは、いくら？</h2>
        <ul className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {[["/tools/child-allowance", "児童手当の計算"], ["/tools/furusato-limit", "ふるさと納税の上限額"], ["/tools/bonus-tedori", "ボーナスの手取り"]].map(([href, label]) => (
            <li key={href}><Link href={href} className="block rounded-xl bg-surface px-4 py-4 text-[16px] font-bold text-ink hover:bg-surface-2">{label}</Link></li>
          ))}
        </ul>
      </nav>

      {headlines.length > 0 && (
        <section aria-labelledby="news-heading" className="mt-12">
          <h2 id="news-heading" className="seed text-[20px] text-ink">暮らしの新しい知らせ</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {headlines.map((a) => (
              <li key={a.slug}><Link href={`/articles/${a.slug}`} className="block py-3 text-[15.5px] font-bold leading-snug text-ink hover:underline">{articleTitle(a)}</Link></li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-12 grid gap-3 text-note leading-relaxed text-ink-soft">
        <p>日付は変わることがあります。大事な手続きの前には「公式」のリンクで確かめてください。{alsoCoveredSentence()}</p>
        <p className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/about" className="underline underline-offset-4 hover:text-ink">運営者情報</Link>
          <Link href="/editorial-policy" className="underline underline-offset-4 hover:text-ink">編集方針・AI利用と事実確認</Link>
          <Link href="/corrections" className="underline underline-offset-4 hover:text-ink">訂正履歴</Link>
        </p>
      </footer>
    </div>
  );
}
