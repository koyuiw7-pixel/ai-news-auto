import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getArticle } from "@/lib/articles";
import { PREVIEW_SLUGS, PREVIEW_VARIANTS, previewView, type PreviewVariant } from "@/lib/design-preview";
import { VariantA, VariantB, VariantC } from "@/components/design-preview/Variants";
import HomePreview from "@/components/design-preview/HomePreview";

/**
 * 記事ページの見た目の3つの方向の見比べ（2026-11-30 オーナー「全体的なデザイン…文字ばっかで色も単調」）。
 * A 答えカード／B データニュース／C マガジン。本物の記事の中身で描く。今の記事ページは変えない（オーナーとチームが選んでから）。
 * 検索には出さない（noindex）・サイトマップやナビからはリンクしない。本番では自社の確認（ヘッダー X-Saisoku-Internal: 1 か ?_internal=1）のときだけ開く
 * （app/article-concept と同じ決まり）。手元（next dev）ではいつでも開く。
 */

export const dynamicParams = false;

export function generateStaticParams() {
  return PREVIEW_VARIANTS.flatMap((variant) => [...PREVIEW_SLUGS, "home"].map((slug) => ({ variant, slug })));
}

export const metadata: Metadata = {
  title: "記事ページの見た目の見比べ（確認用）",
  robots: { index: false, follow: false, nocache: true },
};

const NAMES: Record<PreviewVariant, string> = { a: "A 答えカード", b: "B データニュース", c: "C マガジン" };

type Props = { params: Promise<{ variant: string; slug: string }>; searchParams: Promise<{ _internal?: string }> };

function allowed(env: string | undefined, header: string | null, internalParam: string | undefined): boolean {
  return env !== "production" || header === "1" || internalParam === "1";
}

export default async function DesignPreviewPage({ params, searchParams }: Props) {
  const { variant, slug } = await params;
  const { _internal } = await searchParams;
  if (!allowed(process.env.NODE_ENV, (await headers()).get("x-saisoku-internal"), _internal)) notFound();
  if (!(PREVIEW_VARIANTS as readonly string[]).includes(variant)) notFound();
  // トップの試作（/design-preview/<a|b|c>/home）
  if (slug === "home") return <HomePreview variant={variant as PreviewVariant} />;
  const article = getArticle(slug);
  if (!article) notFound();
  const view = await previewView(article);
  const q = _internal === "1" ? "?_internal=1" : "";
  const Variant = variant === "a" ? VariantA : variant === "b" ? VariantB : VariantC;
  return (
    <>
      <nav className="dp-bar" aria-label="見比べ">
        <span>確認用（検索には出ません）：</span>
        {PREVIEW_VARIANTS.map((v) => (
          <Link key={v} href={`/design-preview/${v}/${slug}${q}`} aria-current={v === variant ? "page" : undefined}>
            {NAMES[v]}
          </Link>
        ))}
        <Link href={`/articles/${slug}`}>今の記事ページ</Link>
      </nav>
      <Variant view={view} />
    </>
  );
}
