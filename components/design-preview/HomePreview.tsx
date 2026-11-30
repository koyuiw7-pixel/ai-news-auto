import Link from "next/link";
import Thumb from "@/components/Thumb";
import { Phrases } from "@/lib/highlight";
import { formatDate, getAllArticles, type ArticleSummary } from "@/lib/articles";
import { homeFeatureable } from "@/lib/home-lead";
import { statsFrom, deadlineFrom, type PreviewVariant } from "@/lib/design-preview";
import { stripListNumber } from "@/lib/list-number";
import "./design-preview.css";

/**
 * トップページが3つの方向に合わせるとどう見えるか（試作。/design-preview/<a|b|c>/home）。
 * 暮らしとお金の新しい記事を、記事ページと同じ部品の考え方（A＝答えカード／B＝数字のタイル／C＝写真の雑誌）で並べる。
 */
const MONEY = new Set(["lifestyle", "public", "investment", "real-estate", "business"]);

function picks(): ArticleSummary[] {
  return getAllArticles()
    .filter((a) => MONEY.has(a.genreSlug) && homeFeatureable(a) && a.thumbnail && !a.duplicateOf)
    .sort((x, y) => Date.parse(y.publishedAt) - Date.parse(x.publishedAt))
    .slice(0, 7);
}

const figOf = (a: ArticleSummary) => statsFrom((a.highlights ?? []).map(stripListNumber), 1)[0];

export default function HomePreview({ variant }: { variant: PreviewVariant }) {
  const items = picks();
  const [lead, ...rest] = items;
  if (!lead) return null;
  if (variant === "a")
    return (
      <div className="dp dp-a dp-home">
        <h1 className="dp-home-h">今日のお金と暮らしの答え</h1>
        <div className="dp-home-list">
          {items.map((a) => {
            const fig = figOf(a);
            const due = deadlineFrom((a.highlights ?? []).map(stripListNumber));
            return (
              <Link key={a.slug} href={`/articles/${a.slug}`} className="dp-home-card">
                <span className="dp-home-th">
                  <Thumb src={a.thumbnail!} alt="" fill sizes="96px" className="object-cover" />
                </span>
                <span className="dp-meta">
                  <b>{a.genre}</b>
                  <time>{formatDate(a.publishedAt)}</time>
                </span>
                <span className="dp-home-t">
                  <Phrases inline text={a.title} />
                </span>
                <span className="dp-home-row">
                  {fig && (
                    <span className={`dp-home-fig ${/円/.test(fig.unit) ? "dp-t-money" : ""}`}>
                      <b>
                        {fig.value}
                        <i>{fig.unit}</i>
                      </b>
                    </span>
                  )}
                  {due && <span className="dp-chip dp-chip-deadline dp-home-due">期限 {due}</span>}
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    );
  if (variant === "b")
    return (
      <div className="dp dp-b dp-home">
        <header className="dp-b-hero">
          <p className="dp-meta">
            <b>きょうの数字</b>
          </p>
          <h1>
            <Phrases text={lead.title} />
          </h1>
          {figOf(lead) && (
            <div className="dp-b-big">
              <b>
                {figOf(lead)!.value}
                <i>{figOf(lead)!.unit}</i>
              </b>
              <span>{figOf(lead)!.label}</span>
            </div>
          )}
        </header>
        <ol className="dp-home-rank">
          {rest.map((a, i) => {
            const fig = figOf(a);
            return (
              <li key={a.slug}>
                <span className="dp-b-n">{String(i + 2).padStart(2, "0")}</span>
                <Link href={`/articles/${a.slug}`}>
                  <Phrases inline text={a.title} />
                </Link>
                {fig && (
                  <b className="dp-home-num">
                    {fig.value}
                    <i>{fig.unit}</i>
                  </b>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    );
  return (
    <div className="dp dp-c dp-home">
      <Link href={`/articles/${lead.slug}`} className="dp-c-hero">
        <span className="dp-c-img">
          <Thumb src={lead.thumbnail!} alt="" fill priority sizes="100vw" className="object-cover" />
        </span>
        <span className="dp-c-title">
          <span className="dp-meta">
            <b>{lead.genre}</b>
          </span>
          <span className="dp-home-lt">
            <Phrases inline text={lead.title} />
          </span>
        </span>
      </Link>
      <div className="dp-home-grid">
        {rest.map((a) => (
          <Link key={a.slug} href={`/articles/${a.slug}`}>
            <span className="dp-cover-img">
              <Thumb src={a.thumbnail!} alt="" fill sizes="50vw" className="object-cover" />
            </span>
            <span className="dp-home-gt">
              <Phrases inline text={a.title} />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
