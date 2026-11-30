import fs from "@/lib/content-fs";
import path from "node:path";
import type { ArticleSummary } from "@/lib/articles";
import { AMAZON_TAG, amazonUrl, rakutenPageUrl, rakutenSearchUrl } from "@/lib/amazon";
import { RECALL_HARM, productCategoryForArticle, productCategoryForTitle } from "@/lib/keyword-products";
import { MONEY_PAGES, type MoneyTarget } from "@/lib/money-pages";
import type { Benefit } from "@/lib/ad-benefits";

/**
 * 記事の広告枠（右側の1〜3位・本文中の4〜6位）。
 * 話題の定義は content/offers.json、本の候補は content/products.json（scripts/rakuten_books.py が更新）。
 * 記事ごとに全話題を採点し（scoreTopics）、基準点を超えた話題の商品だけを関連の高い順に並べる。
 * どの話題も届かない記事には広告を出さない（ページ側で lib/read-next.ts のガイドを案内する）。
 */

type Topic = {
  key: string;
  match: string;
  eyebrow: string;
  headline: string;
  lead: string;
  partners: string[];
  search?: string | string[];
  /** 商品が足りないときに補う話題 */
  fill?: string[];
  /** 本の題名に必要なテーマ */
  require?: string;
  /** この話題を使う記事のジャンル（旧形式。genres が無いときだけ使う。どちらも無ければ ai） */
  genre?: string;
  genres?: string[];
  /** 基準点（省略時 MIN_SCORE）。広い話題は高くして、見出し以外の裏付けも求める */
  min?: number;
  /** 見出しに当たったら、この話題を使わない */
  articleExclude?: string;
  /** 本だけを出し、提携商品は出さない */
  booksOnly?: boolean;
  /** 発表元（channelSlug・sourceName）に当たれば1点 */
  companies?: string;
  /** match に足す語。match は scripts/a8_import.py が上書きする話題があるので、追加の語はこちらに書く */
  alsoMatch?: string;
  /** 話題の短い名前（例: Gemini・セキュリティ対策）。枠の商品が複数の話題にまたがるとき、見出しをこの名前から作る */
  name?: string;
  /** 記事の場面ごとの商品の順番（scripts/a8_import.py の ACTION_INTENTS。停電の記事はポータブル電源を先に） */
  intents?: Intent[];
  /** この話題の商品が並ぶ枠に、サイト内のお金のページ（lib/money-pages.ts の行の key）への案内を1行出す（例: 児童手当の記事の枠 → ふるさと納税の上限額の計算） */
  money?: string;
  /** 行動欄の PR で候補を使い切ったとき、ジャンルの既定の広告で埋めない（年金・給付金の記事に証券会社を出さない。scripts/a8_import.py の LIFE_NO_FALLBACK） */
  noFallback?: boolean;
  /** 見出しだけで採点する（タグ・要約の脇の語では当てない。通販の検索の話題 shop-* など） */
  titleOnly?: boolean;
  /**
   * ほかの話題が1つも当たらないときだけ使う（2026-11-17 オーナー「広告がないのはやめてほしい」・合う広告だけ）。
   * 製品・食品・手続きなど、記事の品物と同じ種類の通販の検索（shop）や、記事の場面に合う提携先を出す話題
   */
  lastResort?: boolean;
  /** 記事の品物と同じ種類の商品を、楽天市場（A8 の楽天アフィリエイト）・Amazon の検索結果で案内する（価格・宣伝文句は出さない）。上から順に見出しに当たる最初の1つ */
  shop?: ShopSearch[];
};

/** 通販の案内の行き先。rakuten・amazon は検索結果、rakuten-books・amazon-books は本の検索結果、amazon-prime は Amazon プライムの公式ページ */
export type ShopId = "rakuten" | "amazon" | "rakuten-books" | "amazon-books" | "amazon-prime";
export type ShopSearch = {
  /** 見出しに当たるときだけ使う（無ければいつも使う） */
  match?: string;
  /** 検索語（楽天・Amazon 共通） */
  query: string;
  /** 行き先（省略時は楽天市場と Amazon の検索結果） */
  shops?: ShopId[];
};

/**
 * 記事の場面（見出しの語）ごとに、先に出す商品と、記事から商品へつなぐ一文（lead）。
 * 2026-11-09 オーナー「これ売れるのかな？」: 停電の記事の先頭が44点の防災セットだった（読者が困っているのは灯りと充電）
 */
export type Intent = { key: string; match: string; partners: string[]; lead?: string };

/** 商品の売り方の材料（scripts/a8_import.py の PITCH）。向く人・特徴（公式の情報の範囲）・ボタンの言葉 */
export type Pitch = {
  fit?: string;
  point?: string;
  cta?: string;
  /** 読者がこの商品で確かめられること・できること（囲みの見出し。scripts/a8_import.py の GAIN。数字は書かない） */
  gain?: string;
  /** 良いところ 2〜3つ（広告主の公式サイトにある事実だけ。scripts/a8_import.py の MERITS） */
  merits?: string[];
};

/** 見出しに当たる最初の場面（無ければ undefined） */
export function intentFor(intents: Intent[] | undefined, article: Pick<ArticleSummary, "title" | "seoTitle">): Intent | undefined {
  if (!intents?.length) return undefined;
  const title = `${article.title} ${article.seoTitle ?? ""}`;
  return intents.find((intent) => regex(intent.match)?.test(title));
}

/** 場面の商品を先頭に、残りは元の順のまま */
export function orderByIntent(partners: string[], intent: Intent | undefined): string[] {
  if (!intent) return partners;
  const first = intent.partners.filter((key) => partners.includes(key));
  return [...first, ...partners.filter((key) => !first.includes(key))];
}

type Partner = {
  program: string;
  name: string;
  label: string;
  note?: string;
  price: number | null;
  priceText?: string;
  /** 手動確認した静的な料金の日時 */
  priceCheckedAt?: string;
  source?: string;
  image: string | null;
  page: string | null;
  shop: string;
  /** 写真の無いサービスで、名前の上に出す小さな見出し（例: AI TOOL / ONLINE SCHOOL） */
  badge?: string;
  /** A8 のバナー素材など、素材ごとのリンクを使う場合（画像と組で使う） */
  link?: string;
  pixel?: string;
  /** 在庫等の問題が確認された広告は、確認するまで表示しない */
  hidden?: boolean;
  /** 販売終了時刻（確認済みの案件だけ） */
  activeUntil?: string;
  facts?: string[];
  caution?: string;
  /** 向く人（比較記事の一覧に出す。content/offers.json の partners の fit） */
  fit?: string;
  imageNote?: string;
  cta?: string;
  pitch?: Pitch;
};

type Book = {
  rbId: string;
  title: string;
  author: string;
  price: number;
  rating: number | null;
  reviews: number;
  image: string;
  url: string;
  /** 楽天ブックスの売れ筋順（検索語ごと）での順位 */
  rank?: number;
  keyword?: string;
};

type FallbackSet = { eyebrow: string; headline: string; lead: string; partners: string[]; bookTopics?: string[] };

/** 法人・企業向けの記事の扱い（content/offers.json の b2b）。isB2BArticle を参照 */
type B2BConfig = {
  match: string;
  genres?: string[];
  hostingPartners?: string[];
  hostingTopics?: string[];
  consumerTopics?: string[];
  penalty?: number;
  preferTopics?: string[];
  bonus?: number;
  fallbackSet?: string;
};

/**
 * まとめ記事（「10月のAI発表まとめ」など、多くの発表を1本にまとめた記事）の広告の決まり（2026-11-03 の画面の点検 D）。
 * まとめ記事は見出し・要約・タグに脇の話題の語（例: 「詐欺対策も」）が出るので、関係の薄い商品（セキュリティソフトなど）が当たりやすい。
 * preferTopics（AIツール・スキル・仕事・お金の話題）だけを選ぶ。合う話題が無ければ製品カテゴリの検索・ジャンルの既定の広告に回る
 */
type RoundupConfig = {
  _README?: string;
  /** 見出しがまとめ記事かどうか（type: "roundup" の記事は常にまとめ記事） */
  match: string;
  /** まとめ記事で選んでよい話題（AIツール・スキル・仕事・お金） */
  preferTopics: string[];
};

type OffersFile = {
  /** 合う話題が無い記事に出す、ジャンルごとの広告（読者全体に役立つもの） */
  articleFallback?: {
    byGenre: Record<string, string>;
    /** 見出しがお金の話題（moneyMatch）でないときに使う組（例: 公共の褒章の記事に会計ソフトを出さない） */
    byGenreIfNotMoney?: Record<string, string>;
    /** 見出しがお金の話題のときに使う組（例: ビジネスの日銀・物価の記事は証券・お金の本） */
    byGenreIfMoney?: Record<string, string>;
    moneyMatch?: string;
    /** 見出しが製品・端末・回線の話題か。テクノロジー・ガジェットの記事でも、当たらなければ byGenreIfNotGadget の組を使う */
    gadgetMatch?: string;
    byGenreIfNotGadget?: Record<string, string>;
    /** 既定の広告のサーバー・VPS（b2b.hostingPartners）は、記事にこの語（開発・API など）があるときだけ出す（デザインアプリの記事に VPS を出さない） */
    hostingNeeds?: string;
    default: string;
    sets: Record<string, FallbackSet>;
  };
  roundup?: RoundupConfig;
  topics: Topic[];
  audience: Record<string, string>;
  fallback: string;
  /** ジャンルごとの既定の話題 */
  fallbackByGenre?: Record<string, string>;
  partners: Record<string, Partner>;
  b2b?: B2BConfig;
  /** 記事の「すぐにできること」のそばに出す PR の話題（scripts/a8_import.py の ACTION_ADS。lib/action-ad.ts） */
  actionAds?: ActionAdRule[];
};

export type ActionAdRule = {
  key: string;
  title: string;
  match: string;
  partners: string[];
  max?: number;
  genres?: string[];
  exclude?: string;
  /** この記事の読者に関係する理由（1行。枠に出す） */
  reason?: string;
  /** 記事から商品へつなぐ編集部の一文（場面に当たらないとき） */
  lead?: string;
  intents?: Intent[];
  /**
   * 囲みの1行目に、サイト内のお金のページ（lib/money-pages.ts）への案内を1つ出す（広告ではない。2026-11-10 M3）。
   * true は記事の話題に当たる行の行き先。文字列は、当たる行が無いときに使う行の key（例: "kogaku-ryoyohi"）
   */
  internal?: boolean | string;
  /** true なら記事の話題の行ではなく、いつも internal の key の行を出す（年末調整の記事 → ふるさと納税の上限額の計算。2026-11-10 M4） */
  internalFixed?: boolean;
};

/** 「すぐにできること」のそばの PR の話題（上から順に照合する） */
export function actionAdRules(): ActionAdRule[] {
  return load().offers.actionAds ?? [];
}

type ProductsFile = {
  fetchedAt: string;
  pixel?: string;
  books: Record<string, Book[]>;
  partnerPrices?: Record<string, number>;
};

type AffiliateEntry = { url?: string; pixel?: string };

export type OfferItem = {
  key: string;
  kind: "partner" | "book";
  name: string;
  label?: string;
  note?: string;
  author?: string;
  price?: number | null;
  priceText?: string;
  /** この時刻を過ぎたら金額を表示しない。 */
  priceFreshUntil?: string;
  image?: string | null;
  url: string;
  shop: string;
  cta: string;
  rating?: number | null;
  reviews?: number;
  /** 楽天ブックス売れ筋の順位（10位以内のときだけ表示に使う） */
  rank?: number;
  keyword?: string;
  badge?: string;
  activeUntil?: string;
  facts?: string[];
  caution?: string;
  /** 向く人（比較記事の一覧に出す。content/offers.json の partners の fit） */
  fit?: string;
  imageNote?: string;
  /** 記事との関連の点数（記事の枠だけ） */
  relevance?: number;
  /** この商品を選んだ話題（offers.json の topics の key。既定の広告は fallback-<セット名>）。枠の見出しを商品に合わせるのに使う */
  topic?: string;
  /** 向く人・特徴・ボタンの言葉（提携商品だけ） */
  pitch?: Pitch;
  /** 得のカードの中身（大きな数字・記事ごとの見出し。lib/ad-benefits.ts の withArticleBenefits が付ける。台帳 W38） */
  benefit?: Benefit;
};

export type Offer = {
  topic: string;
  eyebrow: string;
  headline: string;
  lead: string;
  items: OfferItem[];
  /** 価格・評価の取得日（ISO） */
  checkedAt: string;
  /** ASPの表示計測用ピクセル */
  pixels: string[];
  timedPixels?: { url: string; activeUntil: string }[];
  /** いちばん関連の高い話題の点数（記事の枠だけ） */
  relevance?: number;
  /** 記事に合う話題が無く、ジャンルの既定の広告を出している */
  fallback?: boolean;
  /** 枠の中に出すサイト内のお金のページへの案内（広告ではない。rel=sponsored を付けない。話題の money から） */
  money?: MoneyTarget;
};

const MAX_ITEMS = 3;
const PRICE_MAX_AGE_MS = 48 * 60 * 60 * 1000;

function priceFreshUntil(checkedAt: string | undefined): string | undefined {
  const checked = Date.parse(checkedAt ?? "");
  return Number.isFinite(checked) ? new Date(checked + PRICE_MAX_AGE_MS).toISOString() : undefined;
}

function readJson<T>(file: string): T | null {
  // 引数のパスだとプロジェクト全体が同梱されるので追跡を止める（必要なファイルは next.config.ts で同梱）
  const full = path.join(/*turbopackIgnore: true*/ process.cwd(), file);
  if (!fs.existsSync(full)) return null;
  try {
    return JSON.parse(fs.readFileSync(full, "utf8")) as T;
  } catch {
    return null;
  }
}

let loaded: { offers: OffersFile; products: ProductsFile | null; affiliates: Record<string, AffiliateEntry> } | null = null;

function load() {
  if (loaded) return loaded;
  const offers = readJson<OffersFile>("content/offers.json") ?? {
    topics: [],
    audience: {},
    fallback: "",
    partners: {},
  };
  const products = readJson<ProductsFile>("content/products.json");
  const affiliates = readJson<Record<string, AffiliateEntry>>("affiliate_links.json") ?? {};
  loaded = { offers, products, affiliates };
  return loaded;
}

/** 未設定のまま残った値（YOUR_ID など）。リンク・ピクセルのどこかに含まれていたら出さない */
const PLACEHOLDER = /YOUR[_-]?ID|your_aff_link|PLACEHOLDER|XXXX|example\.(?:com|jp|net)|[<>{}]/i;
/** A8 の素材ID（a8mat=4BEPPU+DBVECY+3XCC+6AZAQ の形） */
const A8MAT = /^[0-9A-Z]+(?:\+[0-9A-Z]+){3}$/;

/**
 * 実在する提携リンクの形か。計測IDの無い公式サイトや、プレースホルダの残ったリンクは広告として出さない。
 * A8（px/rpx.a8.net）は a8mat の形まで確かめる。それ以外は主要な ASP・楽天・Amazon の配信元だけ認める。
 */
export function isValidAffiliateUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // 壊れたエンコードはそのまま照合する
  }
  if (PLACEHOLDER.test(raw) || PLACEHOLDER.test(decoded)) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "px.a8.net" || host === "rpx.a8.net") {
    // searchParams は「+」を空白に変えるので、生の値で確かめる
    const a8mat = /[?&]a8mat=([^&#]*)/.exec(url.search)?.[1] ?? "";
    return url.pathname === "/svt/ejp" && A8MAT.test(a8mat);
  }
  if (host === "af.moshimo.com") return /^\d+$/.test(url.searchParams.get("a_id") ?? "");
  if (host === "ck.jp.ap.valuecommerce.com") return /^\d+$/.test(url.searchParams.get("sid") ?? "") && /^\d+$/.test(url.searchParams.get("pid") ?? "");
  if (host === "h.accesstrade.net") return url.pathname.length > 1 || url.search.length > 1;
  if (host === "t.afi-b.com") return url.pathname.length > 1;
  if (host === "hb.afl.rakuten.co.jp") return url.pathname.length > 1;
  if (host === "amzn.to") return url.pathname.length > 1;
  if (host === "www.amazon.co.jp" || host === "amazon.co.jp") return /^[\w-]+-22$/.test(url.searchParams.get("tag") ?? "");
  return false;
}

/** 表示計測のピクセル。ASP の配信元で、プレースホルダが無いものだけ使う */
function validPixel(raw: string | null | undefined): string | undefined {
  if (!raw || PLACEHOLDER.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && /(?:^|\.)(?:a8\.net|moshimo\.com|valuecommerce\.com|accesstrade\.net|afi-b\.com|rakuten\.co\.jp)$/i.test(url.hostname) ? raw : undefined;
  } catch {
    return undefined;
  }
}

/** A8 の提携リンクに飛び先（商品ページ）を付ける。提携先が許可している商品リンクの形式 */
function partnerUrl(base: string, page: string | null): string {
  return page ? `${base}&a8ejpredirect=${encodeURIComponent(page)}` : base;
}

/** 話題の基準点。見出しに1語当たる（4点）か、タグと要約の両方で裏付けが取れる程度 */
export const MIN_SCORE = 4;
const WEIGHT = { title: 4, meta: 2, summary: 1 } as const;

function regex(source: string | undefined, flags = "i"): RegExp | undefined {
  if (!source) return undefined;
  try {
    return new RegExp(source, flags);
  } catch {
    return undefined;
  }
}

/**
 * 見出しの「ChatGPTのOpenAI」「AI半導体のNVIDIA」のような会社の説明を外す。
 * 説明の語で話題（ChatGPTの本など）が当たり、関係の薄い商品が出るのを防ぐ。
 */
function stripDescriptors(text: string): string {
  return text.replace(
    /(?:対話AI|生成AI|AI)?[「『]?(?:ChatGPT|Claude|Gemini|Copilot|AI半導体|半導体大手|半導体)[」』]?(?:の開発元|を開発する|を手がける|の)\s*(?=OpenAI|Anthropic|Google|グーグル|NVIDIA|エヌビディア|Microsoft|マイクロソフト)/gi,
    "",
  );
}

type ArticleText = { title: string; meta: string; summary: string; company: string };

function articleText(article: ArticleSummary): ArticleText {
  return {
    title: stripDescriptors(`${article.title} ${article.seoTitle ?? ""}`),
    meta: [...(article.tags ?? []), ...(article.keywords ?? [])].join(" / "),
    summary: [article.lede ?? "", article.description ?? "", ...(article.highlights ?? [])].join(" "),
    company: [article.channelSlug ?? "", article.channel ?? "", article.sourceName ?? ""].join(" "),
  };
}

function distinctHits(pattern: RegExp, text: string): number {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const found = text.match(global);
  return found ? new Set(found.map((word) => word.toLowerCase())).size : 0;
}

/**
 * 正規表現1つが記事にどれだけ関係するか。見出し4点・タグ等2点・要約1点。
 * 同じ欄で別の語が当たるほど少し上げる（1欄につき最大 +1）。
 */
export function relevanceScore(pattern: string, article: ArticleSummary, text: ArticleText = articleText(article)): number {
  const re = regex(pattern);
  if (!re) return 0;
  let score = 0;
  for (const field of ["title", "meta", "summary"] as const) {
    const hits = distinctHits(re, text[field]);
    if (hits > 0) score += WEIGHT[field] + 0.5 * Math.min(hits - 1, 2);
  }
  return score;
}

function genresOf(topic: Topic): string[] {
  return topic.genres ?? [topic.genre ?? "ai"];
}

export type TopicScore = { topic: Topic; score: number };

/** 記事に合う話題を、点数の高い順に返す（基準点に届かない話題は返さない） */
export function scoreTopics(article: ArticleSummary): TopicScore[] {
  const { offers } = load();
  const text = articleText(article);
  const b2b = isB2BArticle(article, text) ? offers.b2b : undefined;
  const roundup = isRoundupArticle(article, text) ? offers.roundup : undefined;
  const scored: TopicScore[] = [];
  for (const topic of offers.topics) {
    // ジャンルの違う話題（スポーツ記事に回線、AI記事に投資の本など）は出さない
    if (!genresOf(topic).includes(article.genreSlug)) continue;
    if (regex(topic.articleExclude)?.test(text.title)) continue;
    // 回収・発火などの記事に、同じ種類の品物の広告を出さない（2026-11-21）。備えの話題（life-*）と流出・セキュリティの話題は今までのまま
    if (!/^(?:life-|leak|security)/.test(topic.key) && RECALL_HARM.test(text.title)) continue;
    // まとめ記事: AIツール・スキル・仕事・お金の話題だけ（「詐欺対策も」のような脇の1語でセキュリティソフトなどを出さない）
    if (roundup && !roundup.preferTopics.includes(topic.key)) continue;
    const pattern = topic.alsoMatch ? `${topic.match}|${topic.alsoMatch}` : topic.match;
    let score = topic.titleOnly ? relevanceScore(pattern, article, { ...text, meta: "", summary: "" }) : relevanceScore(pattern, article, text);
    // 発表元だけでは当てない（話題の語が記事に出てくるときの裏付けとして使う）
    if (score > 0 && regex(topic.companies)?.test(text.company)) score += 1;
    // 法人・企業向けの記事: 個人向けの話題（副業・家の回線など）は下げて、見出しにはっきり出ているときだけ選ぶ。
    // 仕事・AIツール・スキルの話題は、基準点を超えたものだけ順位を上げる（届かない話題を引き上げはしない）
    if (score > 0 && b2b?.consumerTopics?.includes(topic.key)) score -= b2b.penalty ?? 2;
    if (score < (topic.min ?? MIN_SCORE)) continue;
    scored.push({ topic, score: score + (b2b?.preferTopics?.includes(topic.key) ? (b2b.bonus ?? 1) : 0) });
  }
  // ほかの話題が当たった記事では、最後の手段の話題（lastResort）は使わない
  const kept = scored.some(({ topic }) => !topic.lastResort) ? scored.filter(({ topic }) => !topic.lastResort) : scored;
  // 同点は offers.json の並び（具体的な話題が上）のまま
  return kept.sort((a, b) => b.score - a.score);
}

/** まとめ記事か（type: "roundup"、または見出しが「10月の発表まとめ」「最新動向」など。offers.json の roundup.match） */
export function isRoundupArticle(article: ArticleSummary, text: ArticleText = articleText(article)): boolean {
  if (article.type === "roundup") return true;
  return regex(load().offers.roundup?.match)?.test(text.title) ?? false;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 法人・企業向けの記事か（ネットワーク・基幹システム・エンタープライズ向けAIなど）。
 * 見出しに1語当たるか、タグと要約の両方で裏付けが取れる程度（広告の話題と同じ基準点）。
 * こうした記事の読者に個人向けのレンタルサーバーを勧めない（記事の話題がサーバーそのもののときを除く）。
 */
export function isB2BArticle(article: ArticleSummary, text: ArticleText = articleText(article)): boolean {
  const config = load().offers.b2b;
  if (!config?.match) return false;
  if (config.genres && !config.genres.includes(article.genreSlug)) return false;
  return relevanceScore(config.match, article, text) >= MIN_SCORE;
}

/** 記事の話題がサーバー・セルフホストそのものか（offers.json の b2b.hostingTopics の話題が基準点を超えるか） */
export function matchesHostingTopic(article: ArticleSummary, text: ArticleText = articleText(article)): boolean {
  const { offers } = load();
  const keys = offers.b2b?.hostingTopics ?? [];
  return offers.topics.some((topic) => {
    if (!keys.includes(topic.key) || !genresOf(topic).includes(article.genreSlug)) return false;
    const pattern = topic.alsoMatch ? `${topic.match}|${topic.alsoMatch}` : topic.match;
    return relevanceScore(pattern, article, text) >= (topic.min ?? MIN_SCORE);
  });
}

/** 法人・企業向けの記事で、個人向けのサーバー・VPS を外すか */
function blocksHosting(article: ArticleSummary, text: ArticleText): boolean {
  return isB2BArticle(article, text) && !matchesHostingTopic(article, text);
}

/**
 * 枠の見出し（eyebrow・headline・lead）を、枠に実際に並ぶ商品の話題から作る。
 * 全部が同じ話題ならその話題の見出し。複数の話題にまたがるときは、話題の短い名前を並べた見出しにする
 * （「Geminiを使いこなす」の下に VPN が並ぶような、見出しと商品のずれを出さない）。
 */
export function headingFor(items: OfferItem[], fallbackTopic: Topic): Pick<Offer, "topic" | "eyebrow" | "headline" | "lead"> {
  const { offers } = load();
  const order: string[] = [];
  for (const item of items) if (item.topic && !order.includes(item.topic)) order.push(item.topic);
  const find = (key: string) => (key === fallbackTopic.key ? fallbackTopic : offers.topics.find((t) => t.key === key));
  const topics = order.map(find).filter((t): t is Topic => Boolean(t));
  if (topics.length <= 1) {
    const topic = topics[0] ?? fallbackTopic;
    return { topic: topic.key, eyebrow: topic.eyebrow, headline: topic.headline, lead: topic.lead };
  }
  // 見出しに出すのは読者向けの短い名前（name）だけ。話題の内部の名前（key。「fallback-life」など）は画面に出さない
  // （2026-11-30。name の無い既定の組・検索の枠がまじると「fallback-lifeとAIツールに役立つサービス」になっていた）
  const names = [...new Set(topics.map((t) => t.name?.trim()).filter((name): name is string => Boolean(name)))];
  const hasBook = items.some((item) => item.kind === "book");
  const hasPartner = items.some((item) => item.kind === "partner");
  const kinds = hasBook && hasPartner ? "サービスと本" : hasBook ? "本" : "サービス";
  if (names.length === 0) {
    return {
      topic: topics[0].key,
      eyebrow: "この記事の話題に合わせて",
      headline: `この記事に関連する${kinds}`,
      lead: `記事との関連が高い順に${kinds}を並べています。`,
    };
  }
  const shown = names.length > 2 ? `${names.slice(0, 2).join("・")}など` : names.join("と");
  return {
    topic: topics[0].key,
    eyebrow: "この記事の話題に合わせて",
    headline: `${shown}に役立つ${kinds}`,
    lead: `${names.join("・")}に関わる${kinds}を、記事との関連が高い順に並べています。`,
  };
}

/**
 * 関連の高い順の商品から、1つの枠に入れる商品を選ぶ。いちばん上の商品の話題の商品を先に集め（最大 max）、
 * それで visible に届かないときだけ、残りから関連の高い順に足す（見出しは headingFor が実際の商品から作る）。
 */
function pickBox(pool: OfferItem[], max: number, visible: number): OfferItem[] {
  if (pool.length === 0) return [];
  const lead = pool[0].topic;
  const box = pool.filter((item) => item.topic === lead).slice(0, max);
  for (const item of pool) {
    if (box.length >= Math.min(visible, max)) break;
    if (!box.includes(item)) box.push(item);
  }
  // 関連の高い順のまま
  return pool.filter((item) => box.includes(item));
}

/**
 * 選んだ商品だけの枠にする（見出しは商品の話題から）。
 * 表示計測のピクセルは従来どおり候補全体の分をそのまま使う（ASP の計測の扱いを変えない）
 */
function boxOffer(offer: Offer, items: OfferItem[], baseTopic: Topic): Offer {
  const money = moneyOfItems(items.slice(0, MAX_ITEMS));
  return { ...offer, ...headingFor(items, baseTopic), items, ...(money ? { money } : {}) };
}

/** 枠に見えている商品の話題のうち、最初に money（lib/money-pages.ts の行）を持つ話題の行き先 */
function moneyOfItems(items: OfferItem[]): MoneyTarget | undefined {
  const { offers } = load();
  for (const item of items) {
    const key = offers.topics.find((t) => t.key === item.topic)?.money;
    const row = key ? MONEY_PAGES.find((r) => r.key === key) : undefined;
    if (row) return { href: row.href, label: row.label };
  }
  return undefined;
}

/** 名前か短い説明（label）が pattern に当たる提携商品の key（提携リンクのあるものだけ。手続きガイドの「あとから足す提携先」用） */
export function partnerKeysMatching(pattern: RegExp): string[] {
  const { offers } = load();
  return Object.entries(offers.partners)
    .filter(([key, partner]) => pattern.test(`${partner.name} ${partner.label}`) && partnerItem(key))
    .map(([key]) => key);
}

export function offerForArticle(article: ArticleSummary, maxItems = MAX_ITEMS): Offer | undefined {
  // GeForce NOWはクラウドでゲームを動かすサービス。名前にGeForceが含まれるだけで
  // 高額なローカルAI向けPCを「この記事の選択肢」として勧めない（articleScored）。
  const scored = articleScored(article);
  if (scored.length === 0) return undefined;
  const offer = buildArticleOffer(article, scored, maxItems);
  if (!offer) return undefined;
  // 枠の見出しは並ぶ商品の話題から（いちばん関連の高い商品の話題を中心に選ぶ）
  return boxOffer(offer, pickBox(offer.items, maxItems, MAX_ITEMS), scored[0].topic);
}

export type OfferPlan = {
  /** 関連の高い順の候補すべて（最大12） */
  offer?: Offer;
  /** 右側（1〜3位）。RankingBody が見ていない商品を先に出せるよう予備を3つ持つ */
  rail?: Offer;
  /** 本文中（4〜6位）。右側とは重ならない。2つ未満なら出さない */
  inline?: Offer;
};

/**
 * 記事に合う話題が無いときの広告。どの記事にも広告枠を1つは出す（オーナー指示 2026-11-02）。
 * 読者（20〜50代の働く男性：仕事・お金・副業・AI）に幅広く役立つ商品を、ジャンルごとに content/offers.json の articleFallback で決める。
 */
export function fallbackOfferForArticle(article: ArticleSummary, maxItems = 12): Offer | undefined {
  const { offers, products } = load();
  const config = offers.articleFallback;
  if (!config) return undefined;
  const text = articleText(article);
  // 法人・企業向けの記事は、個人向けの副業・家の回線ではなく AIツール・スキル・仕事の効率化（offers.json の b2b）
  const b2bSet = isB2BArticle(article, text) ? offers.b2b?.fallbackSet : undefined;
  const moneyTitle = regex(config.moneyMatch)?.test(text.title) ?? false;
  // ガジェットのジャンルでも、製品・端末・回線の記事でなければイヤホンや回線は出さない（IPA の認定制度の記事にイヤホンが出ていた。2026-11-03）
  const gadgetTitle = regex(config.gadgetMatch)?.test(text.title) ?? true;
  const notGadget = gadgetTitle ? undefined : config.byGenreIfNotGadget?.[article.genreSlug];
  const genreKey =
    (moneyTitle ? config.byGenreIfMoney?.[article.genreSlug] : config.byGenreIfNotMoney?.[article.genreSlug]) ??
    notGadget ??
    config.byGenre[article.genreSlug] ??
    config.default;
  const key = b2bSet && config.sets[b2bSet] ? b2bSet : genreKey;
  const set = config.sets[key] ?? config.sets[config.default];
  if (!set) return undefined;
  // サーバー・VPS は法人向けの記事では出さない。ほかの記事でも、開発・API などの語が無ければ出さない（Canva のアプリの記事に VPS が出ていた。2026-11-03）
  const needsHosting = !config.hostingNeeds || (regex(config.hostingNeeds)?.test(`${text.title} ${text.meta} ${text.summary}`) ?? false);
  const hosting = blocksHosting(article, text) || !needsHosting ? new Set(offers.b2b?.hostingPartners ?? []) : new Set<string>();
  const topicKey = `fallback-${key}`;
  const built: Built[] = [];
  for (const partner of set.partners) {
    if (hosting.has(partner)) continue;
    const item = partnerOffer(partner);
    if (item) built.push({ item: { ...item.item, relevance: 0, topic: topicKey }, pixel: item.pixel });
  }
  const seen = new Set<string>();
  for (const topic of set.bookTopics ?? []) {
    for (const book of rotate(validBooks(products?.books?.[topic]), article.slug || topic)) {
      if (built.length >= maxItems) break;
      if (seen.has(book.rbId)) continue;
      seen.add(book.rbId);
      built.push({ item: { ...bookOffer(book), relevance: 0, topic: topicKey } });
    }
  }
  const topic: Topic = { key: topicKey, match: "", eyebrow: set.eyebrow, headline: set.headline, lead: set.lead, partners: set.partners };
  return finishOffer(topic, built.slice(0, maxItems), { relevance: 0, fallback: true });
}

/**
 * 製品・趣味の記事（自転車・端末・ゲーム・スポーツ用品など）で、記事に合う話題が無いときの「この記事に関連する商品」。
 * 製品カテゴリの語（lib/keyword-products.ts の表だけで決める）で、楽天市場（A8 の楽天アフィリエイト。lib/amazon.ts と同じ形）
 * と Amazon（アソシエイト）の検索結果へ案内する。価格・宣伝文句は出さない。
 */
export function keywordProductOffer(article: ArticleSummary): Offer | undefined {
  const category = productCategoryForArticle(article);
  if (!category) return undefined;
  // 見出しの語で決まったカテゴリは記事の品物そのもの（product-search。新しい見た目の記事にも出す）。スポーツの記事はタグの競技（サッカー・バスケなど）でもよい。
  // ほかのタグだけで決まったものは今までどおりの既定の扱い（fallback-product。ポケモンの記事にスマホが出ていた）
  const byTitle = productCategoryForTitle(article) === category || article.genreSlug === "sports";
  const topicKey = byTitle ? "product-search" : "fallback-product";
  const note = `記事で扱った${category.name}に関連する商品を、検索結果で比べられます。特定の商品をすすめるものではありません。`;
  const built = shopItems(category.query, topicKey, note, 0);
  const topic: Topic = {
    key: topicKey,
    match: "",
    eyebrow: "この記事に関連する商品",
    headline: `この記事に関連する商品：${category.name}`,
    lead: "記事で扱った製品のカテゴリで、通販サイトの検索結果を案内します。",
    partners: [],
  };
  return finishOffer(topic, built, { relevance: 0, fallback: !byTitle });
}

const SHOP_CAUTION = "価格・在庫・仕様は各ショップのページで確認してください。";
const AMAZON_PRIME_PAGE = "https://www.amazon.co.jp/amazonprime";

/** 見出しに当たる最初の検索（match の無い行はいつも当たる） */
export function shopSearchFor(searches: ShopSearch[] | undefined, article: Pick<ArticleSummary, "title" | "seoTitle">): ShopSearch | undefined {
  if (!searches?.length) return undefined;
  const title = stripDescriptors(`${article.title} ${article.seoTitle ?? ""}`);
  return searches.find((s) => !s.match || (regex(s.match)?.test(title) ?? false));
}

/** 通販の検索の案内（楽天市場・Amazon など）。価格は出さない。提携リンクの形が正しいものだけ */
function shopItems(query: string, topicKey: string, note: string, relevance: number, shopIds?: ShopId[]): Built[] {
  const { products } = load();
  const rakutenPixel = validPixel(products?.pixel);
  const q = encodeURIComponent(query);
  const make = (id: ShopId) => {
    switch (id) {
      case "rakuten":
        return { shop: "楽天市場", badge: "RAKUTEN", url: rakutenSearchUrl(query), pixel: rakutenPixel, name: `「${query}」を楽天市場で探す`, label: "楽天市場の検索結果", cta: "楽天市場で探す" };
      case "amazon":
        return { shop: "Amazon", badge: "AMAZON", url: amazonUrl({ query }), pixel: undefined, name: `「${query}」をAmazonで探す`, label: "Amazonの検索結果", cta: "Amazonで探す" };
      case "rakuten-books":
        return { shop: "楽天ブックス", badge: "BOOKS", url: rakutenPageUrl(`https://books.rakuten.co.jp/search?sitem=${q}&g=001`), pixel: rakutenPixel, name: `「${query}」の本を楽天ブックスで探す`, label: "楽天ブックスの検索結果", cta: "楽天ブックスで探す" };
      case "amazon-books":
        return { shop: "Amazon", badge: "BOOKS", url: `https://www.amazon.co.jp/s?k=${q}&i=stripbooks&tag=${AMAZON_TAG}`, pixel: undefined, name: `「${query}」の本をAmazonで探す`, label: "Amazonの本の検索結果", cta: "Amazonで探す" };
      case "amazon-prime":
        return { shop: "Amazon", badge: "PRIME", url: `${AMAZON_PRIME_PAGE}?tag=${AMAZON_TAG}`, pixel: undefined, name: "Amazonプライム（Prime Video）", label: "Amazonプライムの公式ページ", cta: "Amazonで見る" };
    }
  };
  return (shopIds ?? ["rakuten", "amazon"])
    .map((id, index) => ({ id, index, link: make(id) }))
    .filter(({ link }) => isValidAffiliateUrl(link.url))
    .map(({ id, index, link }) => ({
      item: {
        key: id === "amazon-prime" ? "amazon-prime" : `${id}-search:${query}`,
        kind: "partner" as const,
        name: link.name,
        label: link.label,
        badge: link.badge,
        note: id === "amazon-prime" ? "Prime Video の見放題などを含む Amazon の会員サービスです。料金・特典・対象の作品は公式ページで確認してください。" : note,
        caution: id === "amazon-prime" ? undefined : SHOP_CAUTION,
        image: null,
        url: link.url,
        shop: link.shop,
        cta: link.cta,
        relevance: relevance - index * 0.1,
        topic: topicKey,
      },
      pixel: link.pixel,
    }));
}

/**
 * 記事ページの広告枠の割り当て。右側と本文中で同じ商品を出さない。
 * 1. 記事に合う話題の広告（関連の高い順） 2. 製品・趣味の記事ならそのカテゴリの商品検索 3. ジャンルの既定の広告
 */
export function offerPlanForArticle(article: ArticleSummary, exclude: Iterable<string> = [], railLead: Iterable<string> = []): OfferPlan {
  const scored = articleScored(article);
  // 「すぐにできること」の下の PR（lib/action-ad.ts）に出した商品は、ほかの枠に重ねて出さない（表示の計測もその枠で数える）。
  // 除いた結果が空なら、次の候補（製品カテゴリの検索 → ジャンルの既定の広告）に回る
  const skip = new Set(exclude);
  const skipPixels = new Set([...skip].map((key) => partnerItem(key)?.pixel).filter((p): p is string => Boolean(p)));
  // railLead: 記事の場面（停電など）の一番手。行動欄の PR にも出ているが、右側（PC）・記事末（スマホ）の枠の先頭にも置く
  // （2026-11-09 オーナー: 停電の記事の右側の先頭が防災セットのままだった）。表示の計測ピクセルは行動欄で数えるので、ここでは足さない
  const leadKeys = [...railLead];
  let leadItems: OfferItem[] = [];
  const sources: [boolean, () => Offer | undefined][] = [
    [true, () => (scored.length > 0 ? buildArticleOffer(article, scored, 12) : undefined)],
    [false, () => keywordProductOffer(article)],
    [false, () => fallbackOfferForArticle(article, 12)],
  ];
  let full: Offer | undefined;
  let fromScored = false;
  for (const [scoredSource, make] of sources) {
    const built = make();
    if (!built) continue;
    const kept = built.items.filter((item) => !skip.has(item.key));
    if (scoredSource) leadItems = leadKeys.map((key) => built.items.find((item) => item.key === key)).filter((item): item is OfferItem => Boolean(item));
    if (kept.length === 0) {
      // 記事にいちばん合う話題が「既定の広告で埋めない」話題なら、ほかの枠は出さない（合わない広告で埋めない）
      if (scoredSource && scored[0]?.topic.noFallback) return {};
      continue;
    }
    full = skip.size ? { ...built, items: kept, pixels: built.pixels.filter((p) => !skipPixels.has(p)) } : built;
    fromScored = scoredSource;
    break;
  }
  if (!full) return {};
  const base = (fromScored ? scored[0]?.topic : undefined) ?? topicOfFallback(full);
  const pool = full.items;
  // 右側（1〜3位＋予備3つ）は、いちばん関連の高い商品の話題を中心に。本文中（4〜6位＋予備）は残りから同じ選び方で（右側と重ならない）。
  // 各枠の見出しは、その枠に並ぶ商品の話題から作る（headingFor）
  // まず見える3つずつ（右側→本文中）を決め、残りを同じ話題の予備として各枠に3つまで足す
  // 候補が4〜5つのときは右側（記事末）を2〜3つにして、本文中の枠にも2つ残す（候補が少ない暮らしの話題でも、本文中と記事末の両方に出す）
  const railCount = pool.length >= MAX_ITEMS * 2 ? MAX_ITEMS : pool.length >= 4 ? pool.length - 2 : MAX_ITEMS;
  const railShown = pickBox(pool, railCount, railCount);
  const inlineShown = pickBox(pool.filter((item) => !railShown.includes(item)), MAX_ITEMS, MAX_ITEMS);
  const spare = (shown: OfferItem[], taken: OfferItem[]) => {
    const topics = new Set(shown.map((item) => item.topic));
    return pool.filter((item) => !taken.includes(item) && topics.has(item.topic)).slice(0, MAX_ITEMS);
  };
  const railItems = [...leadItems, ...railShown, ...spare(railShown, [...railShown, ...inlineShown])];
  const inlineItems = [...inlineShown, ...spare(inlineShown, [...railItems, ...inlineShown])];
  const offer = boxOffer(full, pool, base);
  const rail = boxOffer(full, railItems, base);
  const inlineBox = inlineItems.length >= 2 ? boxOffer(full, inlineItems, base) : undefined;
  // 右側と本文中が同じ見出し（「毎日使う道具とネット環境を見直す」が2回）にならないよう、本文中は別の見出しにする（2026-11-03 の点検）
  const inline = inlineBox && inlineBox.headline === rail.headline ? { ...inlineBox, ...secondHeading(inlineBox) } : inlineBox;
  return { offer: { ...offer, ...headingFor(railItems, base) }, rail, inline };
}

/**
 * 記事に合う広告だけを通す。話題が当たらないときのジャンルの既定の広告（fallback-*）は記事ページに出さない
 * （2026-11-21 オーナー「無関係な広告で埋めない」。新しい見た目の記事は 2026-11-10 から同じ決まり）
 */
export function relevantOffer<T extends { topic?: string }>(offer: T | undefined): T | undefined {
  return offer && !String(offer.topic ?? "").startsWith("fallback-") ? offer : undefined;
}

/** 枠の割り当てから既定の広告を除く。除いたときは droppedDefault を立てる（代わりの既定の導線も出さないため） */
export function relevantPlan(plan: OfferPlan): OfferPlan & { droppedDefault?: boolean } {
  if (!plan.offer || relevantOffer(plan.offer)) return plan;
  return { offer: undefined, rail: undefined, inline: undefined, droppedDefault: true };
}

/**
 * 本文の後ろの PR の囲みに出す中身。
 * ふだんは本文中の枠（inline。右側と重ならない残り）。AdSense の審査の期間（lib/ad-review.ts）は右側を出さないので、
 * 1つだけの囲みに記事にいちばん合う候補をすべて（offer。関連の高い順）渡す。候補が3つ以下だと inline は空になり、
 * 囲みが1つも出ない記事があった（2026-11-17）。候補が1つでもあれば出す
 */
export function afterBodyOffer(plan: OfferPlan, adReview: boolean): Offer | undefined {
  if (!adReview) return plan.inline;
  return plan.offer && plan.offer.items.length > 0 ? plan.offer : undefined;
}

/** 2つ目の枠の見出し。並ぶ商品の種類（サービス・本）で言い分ける */
function secondHeading(offer: Offer): Pick<Offer, "eyebrow" | "headline" | "lead"> {
  const hasBook = offer.items.some((item) => item.kind === "book");
  const hasPartner = offer.items.some((item) => item.kind === "partner");
  const kinds = hasBook && hasPartner ? "サービスと本" : hasBook ? "本" : "サービス";
  return {
    eyebrow: "あわせて比べたい候補",
    headline: `ほかの${kinds}も比べる`,
    lead: `右の枠とは別の${kinds}です。`,
  };
}

/** offerForArticle と同じ条件で話題を採点する（GeForce NOW の記事などは対象外） */
function articleScored(article: ArticleSummary): TopicScore[] {
  const headline = `${article.title} ${article.seoTitle ?? ""}`;
  if (/GeForce\s*NOW|クラウドゲーム/i.test(headline) && !/ローカルAI|ローカルLLM|Ollama|画像生成/i.test(headline)) return [];
  return scoreTopics(article);
}

/** 既定の広告の枠から、見出しの元になる話題を作り直す */
function topicOfFallback(offer: Offer): Topic {
  return { key: offer.topic, match: "", eyebrow: offer.eyebrow, headline: offer.headline, lead: offer.lead, partners: [] };
}

/** 記事に紐づかないページ（一覧ページなど）で、話題を指定して商品枠を作る */
export function offerForTopic(key: string, eyebrow?: string, maxItems = MAX_ITEMS): Offer | undefined {
  const { offers } = load();
  const found = offers.topics.find((t) => t.key === key);
  if (!found) return undefined;
  // 記事ページ以外では「この記事の〜」という見出しが合わないので差し替える
  const topic = eyebrow ? { ...found, eyebrow } : found;
  return buildOffer(topic, offers.fallbackByGenre?.[genresOf(topic)[0]] ?? offers.fallback, maxItems);
}

/**
 * 提携商品1つを、商品枠と同じ形（A8 のリンク・画像つき）で取り出す。比較ガイド用。
 * 提携リンクが無い（未提携・提携切れ）ものは undefined
 */
export function partnerItem(key: string): { item: OfferItem; pixel?: string } | undefined {
  const { offers, affiliates } = load();
  const partner = offers.partners[key];
  const program = partner ? affiliates[partner.program] : undefined;
  if (!partner || partner.hidden || !program?.url) return undefined;
  const url = partner.link ?? partnerUrl(program.url, partner.page);
  // 未設定（YOUR_ID など）や計測IDの無いリンクは出さない
  if (!isValidAffiliateUrl(url)) return undefined;
  return {
    item: {
      key,
      kind: "partner",
      name: partner.name,
      label: partner.label,
      badge: partner.badge,
      note: partner.note,
      activeUntil: partner.activeUntil,
      facts: partner.facts,
      caution: partner.caution,
      fit: partner.fit,
      imageNote: partner.imageNote,
      image: partner.image,
      url,
      shop: partner.shop,
      cta: partner.cta ?? "公式サイトで見る",
      pitch: partner.pitch,
    },
    pixel: validPixel(partner.pixel ?? program.pixel),
  };
}

/** 文字列から決まった数を作る（同じ記事なら同じ並び、記事が違えば違う並びにするため） */
function hashOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * 話題の本を、日付と記事ごとにずらして並べる。
 * 同じ話題の記事ばかり読む人にも、日や記事が変われば違う本が見えるようにする。
 * サイトは数時間ごとに作り直すので、日付を混ぜれば毎日入れ替わる。
 */
function rotate<T>(list: T[], seed: string): T[] {
  if (list.length <= 1) return list;
  const day = Math.floor(Date.now() / 86_400_000);
  const start = (hashOf(seed) + day) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}

type Built = { item: OfferItem; pixel?: string };

/** 提携商品1つを枠の形にする。非表示・提携リンクの無いものは undefined。リンク・ピクセルは登録値のまま */
function partnerOffer(key: string): Built | undefined {
  const { offers, products, affiliates } = load();
  const partner = offers.partners[key];
  const program = partner ? affiliates[partner.program] : undefined;
  if (!partner || partner.hidden || !program?.url) return undefined;
  const url = partner.link ?? partnerUrl(program.url, partner.page);
  // 未設定（YOUR_ID など）や計測IDの無いリンクは出さない
  if (!isValidAffiliateUrl(url)) return undefined;
  return {
    item: {
      key,
      kind: "partner",
      name: partner.name,
      label: partner.label,
      badge: partner.badge,
      note: partner.note,
      activeUntil: partner.activeUntil,
      facts: partner.facts,
      caution: partner.caution,
      imageNote: partner.imageNote,
      price: products?.partnerPrices?.[key] ?? partner.price,
      priceText: partner.priceText,
      priceFreshUntil: priceFreshUntil(partner.source ? products?.fetchedAt : partner.priceCheckedAt),
      image: partner.image,
      url,
      shop: partner.shop,
      cta: partner.cta ?? "公式サイトで見る",
      pitch: partner.pitch,
    },
    pixel: validPixel(partner.pixel ?? program.pixel),
  };
}

/** 提携リンクの形が正しい本だけ */
function validBooks(list: Book[] | undefined): Book[] {
  return (list ?? []).filter((book) => isValidAffiliateUrl(book.url));
}

function bookOffer(book: Book): OfferItem {
  const { products } = load();
  return {
    key: book.rbId,
    kind: "book",
    name: book.title,
    author: book.author,
    price: book.price,
    priceFreshUntil: priceFreshUntil(products?.fetchedAt),
    image: book.image,
    url: book.url,
    shop: "楽天ブックス",
    cta: "楽天で見る",
    rating: book.rating,
    reviews: book.reviews,
    rank: book.rank,
    keyword: book.keyword,
  };
}

function finishOffer(topic: Topic, built: Built[], extra: Partial<Offer> = {}): Offer | undefined {
  const { products } = load();
  if (built.length === 0) return undefined;
  const pixels = new Set<string>();
  const timedPixels = new Map<string, string>();
  for (const { item, pixel } of built) {
    if (pixel && item.activeUntil) timedPixels.set(pixel, item.activeUntil);
    else if (pixel) pixels.add(pixel);
  }
  const bookPixel = validPixel(products?.pixel);
  if (built.some(({ item }) => item.kind === "book") && bookPixel) pixels.add(bookPixel);
  return {
    topic: topic.key,
    eyebrow: topic.eyebrow,
    headline: topic.headline,
    lead: topic.lead,
    items: built.map(({ item }) => item),
    checkedAt: products?.fetchedAt ?? new Date().toISOString(),
    pixels: [...pixels],
    timedPixels: [...timedPixels].filter(([url]) => !pixels.has(url)).map(([url, activeUntil]) => ({ url, activeUntil })),
    ...extra,
  };
}

/**
 * 記事の枠。基準点を超えた話題すべての商品を集め、関連の高い順に並べる。
 * - 商品の点数 = その商品を含む話題の最高点（話題内の並びで少しずつ下げる）
 * - 見出しに商品名が出ていれば +3（その商品を扱う記事）
 * - 本は題名が話題の require にも当たるものだけ、同じ話題の提携商品より1点下
 * 別の話題の本や既定の話題で枠を埋めることはしない。
 */
/** 火災保険の提携先（2026-11-22 台帳 W48: 災害・事故の記事には出さない） */
export const INSURANCE_PARTNERS: ReadonlySet<string> = new Set(["bang-kasai"]);
const INSURANCE_WORDS = /火災保険|地震保険|水災補償|損害保険料/g;
const INCIDENT_SUBJECT = /地震|津波|台風|大雨|豪雨|土砂|洪水|氾濫|噴火|停電|断水|避難|警報|大雪|線状降水帯|災害|被災|火災|火事|全焼|爆発|事故|衝突|脱線|墜落|転覆|死亡|死傷|負傷|けが人|行方不明/;

/**
 * 災害・事故の記事か（題名で見る）。保険の語を除いてから見るので、保険そのものの記事（「地震保険料の控除」など）は当たらず、
 * 実際の災害に保険の語が添えられた記事（「静岡県西部の地震、余震…地震保険の確認点」）は当たる
 */
export function insuranceAdBlocked(article: Pick<ArticleSummary, "title" | "seoTitle">): boolean {
  return INCIDENT_SUBJECT.test(`${article.title ?? ""} ${article.seoTitle ?? ""}`.replace(INSURANCE_WORDS, ""));
}

function buildArticleOffer(article: ArticleSummary, scored: TopicScore[], maxItems: number): Offer | undefined {
  const { offers, products } = load();
  const text = articleText(article);
  const noInsurance = insuranceAdBlocked(article);
  // 法人・企業向けの記事には、個人向けのレンタルサーバー・VPS を出さない（記事の話題がサーバーのときを除く）
  const hosting = blocksHosting(article, text) ? new Set(offers.b2b?.hostingPartners ?? []) : new Set<string>();
  const best = new Map<string, Built & { relevance: number; topic: string }>();
  const consider = (built: Built | undefined, relevance: number, topic: string) => {
    if (!built) return;
    const current = best.get(built.item.key);
    if (!current || current.relevance < relevance) best.set(built.item.key, { ...built, relevance, topic });
  };
  for (const { topic, score } of scored) {
    if (!topic.booksOnly) {
      // 記事の場面に合う商品を先に（停電の記事はポータブル電源、地震・備蓄の記事は防災セット）
      orderByIntent(topic.partners, intentFor(topic.intents, article)).forEach((key, index) => {
        const partner = offers.partners[key];
        const named = partner && [partner.program, partner.name].some((name) => name && regex(escapeRegex(name))?.test(text.title));
        if (hosting.has(key) && !named) return;
        if (noInsurance && INSURANCE_PARTNERS.has(key)) return;
        consider(partnerOffer(key), score - index * 0.1 + (named ? 3 : 0), topic.key);
      });
    }
    // 通販の検索（記事の品物と同じ種類）。提携商品のあと、同じ話題の中で並べる
    const search = shopSearchFor(topic.shop, article);
    if (search) {
      const note = "記事で扱った品物と同じ種類の商品を、検索結果で比べられます。特定の商品をすすめるものではありません。";
      const base = score - topic.partners.length * 0.1 - 0.05;
      for (const built of shopItems(search.query, topic.key, note, base, search.shops)) consider(built, built.item.relevance ?? base, topic.key);
    }
    const require = regex(topic.require);
    rotate(validBooks(products?.books?.[topic.key]), article.slug || topic.key).forEach((book, index) => {
      if (require && !require.test(book.title)) return;
      consider({ item: bookOffer(book) }, score - 1 - index * 0.01, topic.key);
    });
  }
  const ranked = [...best.values()]
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, maxItems)
    .map(({ item, pixel, relevance, topic }) => ({ item: { ...item, relevance: Math.round(relevance * 10) / 10, topic }, pixel }));
  return finishOffer(scored[0].topic, ranked, { relevance: scored[0].score });
}

/** 一覧ページ用（offerForTopic）。指定の話題の商品と本を並べ、足りなければ fill の話題で補う */
function buildOffer(topic: Topic, fallback: string, maxItems: number): Offer | undefined {
  const { products } = load();
  const built: Built[] = [];
  for (const key of topic.partners) {
    const item = partnerOffer(key);
    if (item) built.push(item);
  }
  const seen = new Set<string>();
  for (const source of [topic.key, ...(topic.fill ?? []), fallback]) {
    const books = validBooks(products?.books?.[source]);
    for (const book of source === topic.key ? rotate(books, topic.key) : books) {
      if (built.length >= maxItems) break;
      if (seen.has(book.rbId)) continue;
      seen.add(book.rbId);
      built.push({ item: bookOffer(book) });
    }
  }
  return finishOffer(topic, built);
}

/**
 * トップの「暮らしとお金のニュース」の列の下の PR 枠（data-aff-pos="home-mid"。2026-11-10 オーナー承認・チームの合意）。
 * その列に今並んでいる記事の話題で商品を選ぶ（流出の記事が多ければセキュリティ、電気・暖房の記事が多ければ電気の見直し）。
 * 選んでよいのは暮らしとお金の話題だけ。化粧品・健康食品・ギャンブル・成人向け・値動きの大きい投資・借入・連鎖販売は扱わない
 * （投資の口座・クレジットカード・旅行・子どもの学びの話題もこの枠では選ばない）。
 * 同じ商品の話題は1つにまとめる（セキュリティ対策 2つ・スマホ回線 2つ・ふるさと納税 2つ・確定申告 2つ）
 */
export const HOME_MID_TOPICS: Record<string, string> = {
  "life-leak": "life-leak",
  security: "life-leak",
  "life-energy": "life-energy",
  "life-mobile": "life-mobile",
  "mobile-switch": "life-mobile",
  "life-household": "life-household",
  "life-benefit": "life-household",
  "life-disaster": "life-disaster",
  "life-water": "life-water",
  "life-fire-insurance": "life-fire-insurance",
  "life-furusato": "life-furusato",
  furusato: "life-furusato",
  "life-tax": "life-tax",
  "tax-filing": "life-tax",
};
/** 列の記事に合う話題が無いとき（または商品が上の枠と重なって残らないとき）の、いちばん幅広い暮らしとお金の話題 */
export const HOME_MID_FALLBACK = ["life-household", "life-energy", "life-mobile"];

export type HomeSectionTally = { key: string; articles: number; score: number };

/** 列の記事ごとに、いちばん合う暮らしとお金の話題を1つ数える（記事の数の多い順。同数なら点数の合計） */
export function homeSectionTopics(articles: ArticleSummary[]): HomeSectionTally[] {
  const tally = new Map<string, HomeSectionTally>();
  for (const article of articles) {
    const best = articleScored(article).find(({ topic }) => HOME_MID_TOPICS[topic.key]);
    if (!best) continue;
    const key = HOME_MID_TOPICS[best.topic.key];
    const row = tally.get(key) ?? { key, articles: 0, score: 0 };
    row.articles += 1;
    row.score += best.score;
    tally.set(key, row);
  }
  return [...tally.values()].sort((a, b) => b.articles - a.articles || b.score - a.score);
}

/**
 * home-mid の枠。列の記事にいちばん多い話題の商品を、上の枠（exclude）と重ならないように最大 maxItems 個。
 * 上の枠（主役の話題）と同じ話題（avoidTopics。例: 主役も列も流出ならセキュリティが2つ続く）は後回しにし、列で次に多い話題を先に出す。
 * 列にほかの話題が無ければ、同じ話題の残りの商品、それも無ければいちばん幅広い暮らしとお金の話題（HOME_MID_FALLBACK）。
 * 販売期限のある商品は入れない（期限の確認まで表示を待つと、読み込み後に枠の高さが変わるため）
 */
export function homeSectionOffer(
  articles: ArticleSummary[],
  exclude: Iterable<string> = [],
  avoidTopics: Iterable<string> = [],
  maxItems = MAX_ITEMS,
): Offer | undefined {
  const { offers } = load();
  const skip = new Set(exclude);
  const avoid = new Set([...avoidTopics].map((key) => HOME_MID_TOPICS[key] ?? key));
  const ranked = homeSectionTopics(articles);
  const keys = ranked.map((row) => row.key);
  const order = [...new Set([...keys.filter((key) => !avoid.has(key)), ...keys, ...HOME_MID_FALLBACK.filter((key) => !avoid.has(key)), ...HOME_MID_FALLBACK])];
  for (const key of order) {
    const topic = offers.topics.find((t) => t.key === key);
    if (!topic || topic.booksOnly) continue;
    // 記事の場面（暖房・停電など）がいちばん多いものの商品を先に
    const intents = articles.map((a) => intentFor(topic.intents, a)?.key).filter((k): k is string => Boolean(k));
    const top = intents.sort((a, b) => intents.filter((k) => k === b).length - intents.filter((k) => k === a).length)[0];
    const partners = orderByIntent(topic.partners, topic.intents?.find((i) => i.key === top));
    const built: Built[] = [];
    for (const partner of partners) {
      if (built.length >= maxItems || skip.has(partner)) continue;
      const item = partnerOffer(partner);
      if (item && !item.item.activeUntil) built.push({ item: { ...item.item, topic: key }, pixel: item.pixel });
    }
    if (built.length === 0) continue;
    const row = ranked.find((r) => r.key === key);
    return finishOffer({ ...topic, eyebrow: "暮らしとお金のニュースに合わせて" }, built, { relevance: row?.articles ?? 0, fallback: !row });
  }
  return undefined;
}
