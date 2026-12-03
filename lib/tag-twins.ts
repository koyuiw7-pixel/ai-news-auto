import { genreTwinOfTag, getAllArticles, getTagLabel, tagSlug } from "@/lib/articles";
import { COMPANY_PAGE_GENRE, companyOf, companyPageSlugs, OTHER } from "@/lib/companies";
import { isListingIndexable } from "@/lib/indexing";
import { isListedProduct } from "@/lib/products";

/**
 * 別の一覧と中身が重なるタグの、正式なページの URL（無ければ null）。タグのページは検索に出さず、canonical をそちらへ向ける。サイトマップにも載せない。
 *  - ジャンルと同じ名前のタグ → /genres/<slug>（2026-11-13。lib/articles.ts の genreTwinOfTag）
 *  - 企業ページと同じ名前のタグ（google・openai・nvidia など）→ /companies/<slug>（企業ページが検索に出ているときだけ）
 *  - 製品のまとめページと同じ名前のタグ（chatgpt・claude・gemini など）→ /products/<slug>（図鑑に載せている製品だけ）
 * 2026-12-03 オーナー承認「OK、全部今すぐやって」（Google の基準の点検: 同じ記事を並べた一覧が2つずつあった）
 */
export function listingTwinOfTag(tag: string): string | null {
  const genre = genreTwinOfTag(tag);
  if (genre) return `/genres/${genre}`;
  const slug = tagSlug(getTagLabel(tag));
  if (!slug) return null;
  if (isListedProduct(slug)) return `/products/${slug}`;
  const articles = getAllArticles();
  if (slug !== OTHER.slug && companyPageSlugs(articles).has(slug)) {
    const items = articles.filter((a) => a.genreSlug === COMPANY_PAGE_GENRE && companyOf(a).slug === slug);
    if (isListingIndexable(items, `/companies/${slug}`)) return `/companies/${slug}`;
  }
  return null;
}
