import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CompanyMark from "@/components/CompanyMark";
import CompanyChips from "@/components/CompanyChips";
import Pagination from "@/components/Pagination";
import Timeline from "@/components/Timeline";
import { getAllArticles } from "@/lib/articles";
import { COMPANY_PAGE_GENRE, companyCounts, companyOf, getCompany } from "@/lib/companies";
import { listingRobots } from "@/lib/indexing";
import { pageHref, pageSuffix, paginate } from "@/lib/paginate";
import { productsByCompany } from "@/lib/products";
import Link from "next/link";
import { peopleOfCompany } from "@/lib/people";

/**
 * 企業ページの1ページの記事数。2026-12-03 オーナー承認「OK、全部今すぐやって」（Google の基準の点検）:
 * 100本だと /companies/google の HTML が約695KB・画像83枚と重かったので、20本ずつに分ける（約250KB）（2ページ目以降も静的に作る）
 */
export const COMPANY_PAGE_SIZE = 20;

export const aiArticles = () => getAllArticles().filter((a) => a.genreSlug === COMPANY_PAGE_GENRE);

/** 企業ページの metadata（1ページ目と2ページ目以降で共通） */
export function companyMetadata(slug: string, page: number): Metadata {
  const company = getCompany(slug);
  if (!company) return {};
  const items = aiArticles().filter((a) => companyOf(a).slug === slug);
  const count = items.length;
  const name = company.slug === "other" ? "その他のAI企業" : company.name;

  return {
    title: `${name}の最新ニュース・発表まとめ${pageSuffix(page)}`,
    description: `${name}の新モデル・新機能・料金などの最新発表を、日本語で要点だけ時系列にまとめています（${count}本）。`,
    alternates: { canonical: pageHref(`/companies/${slug}`, page) },
    // 「その他のAI企業」はいろいろな会社の記事を集めただけの一覧なので検索に出さない（2026-12-03 オーナー承認。サイトマップからも外す）
    ...(slug === "other" ? { robots: { index: false, follow: true } } : listingRobots(items, `/companies/${slug}`)),
  };
}

/** 企業別の速報タイムライン。「OpenAI 最新」のような検索の受け皿にもなる */
export default function CompanyView({ slug, page }: { slug: string; page: number }) {
  const company = getCompany(slug);
  const all = aiArticles();
  const articles = all.filter((a) => companyOf(a).slug === slug);
  if (!company || articles.length === 0) notFound();
  const paged = paginate(articles, page, COMPANY_PAGE_SIZE);
  if (page > paged.totalPages) notFound();

  const name = company.slug === "other" ? "その他のAI企業" : company.name;
  const products = company.slug === "other" ? [] : productsByCompany(company.slug);

  return (
    <>
      <CompanyChips companies={companyCounts(all).slice(0, 8)} active={slug} />
      <div className="mx-auto max-w-[920px] px-5 py-10 sm:px-8 sm:py-14">
        <div className="flex items-center gap-3">
          <CompanyMark company={company} size={40} />
          <p className="index-num text-meta font-semibold tracking-wider text-muted">
            {articles.length} 本の記事
          </p>
        </div>
        <h1 className="t-h1 mt-4">
          {name}の最新ニュース{pageSuffix(page)}
        </h1>
        <p className="t-lead mt-3">
          {name}に関する公式発表などをもとにした記事を、新しい順に並べています。各記事の「要点」だけ読めば、いま何が起きているかがつかめます。
        </p>
        {/* この企業の製品まとめ（「〇〇とは」を知りたい人の入口）。1ページ目だけ */}
        {page === 1 && products.length > 0 && (
          <section aria-labelledby="company-products" className="mt-8 border-y border-line py-5">
            <h2 id="company-products" className="t-h3">
              {name}の製品まとめ
            </h2>
            <ul className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {products.map((product) => (
                <li key={product.slug} className="text-[14.5px]">
                  <Link
                    href={`/products/${product.slug}`}
                    className="font-bold text-ink underline decoration-line-strong underline-offset-4 hover:text-accent hover:decoration-accent"
                  >
                    {product.name}
                  </Link>
                  <span className="ml-2 text-meta text-muted">{product.category}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {/* この企業の人物のまとめ（台帳 A53）。1ページ目だけ */}
        {page === 1 && peopleOfCompany(slug).length > 0 && (
          <p className="mt-6 text-note text-ink-soft">
            人物：
            {peopleOfCompany(slug).map((p, i) => (
              <span key={p.slug}>
                {i > 0 && "・"}
                <Link href={`/people/${p.slug}`} className="font-semibold text-accent underline underline-offset-4">{p.nameJa}（{p.jobTitle.replace(/（.*?）/, "")}）の経歴と最新ニュース</Link>
              </span>
            ))}
          </p>
        )}
        <div className="mt-10">
          <Timeline articles={paged.items} filterable />
        </div>
        <Pagination base={`/companies/${slug}`} page={page} totalPages={paged.totalPages} />
      </div>
    </>
  );
}
