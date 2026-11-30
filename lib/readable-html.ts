import { phraseChunks } from "@/lib/highlight";

/**
 * 記事本文の HTML を、スマホで読みやすい折り返しにする仕上げ（2026-11-30 オーナー「改行も下手で見づらい」「細部まで詰めが甘い」）。
 * 文字・リンク先・表の中身は変えない。見え方（どこで改行するか・URL の見せ方・スマホの表）だけを整える。
 *
 * 1. 見出し・表の見出し・Q&A の問い（h2/h3/h4/th/summary/dt）は文節の切れ目にだけ <wbr> を入れる。
 *    Safari は word-break: auto-phrase に対応していないため、iPhone では「中部｜電力」「どう｜いう」のように語の途中で折れていた。
 *    CSS（.prose の見出しは keep-all）と組み合わせ、切れ目でだけ改行させる（lib/highlight.tsx の Phrases と同じ BudouX）
 * 2. 段落・一覧・表のセルの「2026年11月11日」「1,000万円」「4.5円/kWh」のような日付・数字と単位を1つのかたまり（.nw）にし、
 *    「2026年11｜月11日」「1.00｜円/kWh」のように数字の途中で行が変わらないようにする
 * 3. URL そのものがリンクの文字になっているもの（「ページ：https://www.example.co.jp/recall/pas/2022-04-05/」）は、
 *    ドメインだけを文字にする（href はそのまま）。長い URL が3行に折れて本文を割っていた
 * 4. 3列以上の表のセルに、その列の見出しを data-label として付ける（スマホでは行ごとのカードにして、列の見出しを添えて見せる。CSS 側）
 */

const ENTITY: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITY[m] ?? m);
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** タグと文字に分け、文字の部分だけを fn で変える（code・pre・script の中は触らない） */
function mapText(html: string, fn: (text: string) => string): string {
  let skip = 0;
  return html
    .split(/(<[^>]+>)/)
    .map((part) => {
      if (part.startsWith("<")) {
        if (/^<(code|pre|script|style)\b/i.test(part)) skip++;
        else if (/^<\/(code|pre|script|style)>/i.test(part)) skip = Math.max(0, skip - 1);
        return part;
      }
      if (skip > 0 || !part.trim()) return part;
      return fn(part);
    })
    .join("");
}

/** 文節の切れ目に <wbr>（空白はそのまま切れ目として残す） */
export function phraseText(text: string): string {
  return decode(text)
    .split(/(\s+)/)
    .map((part) => (!part || /^\s+$/.test(part) ? part : phraseChunks(part).map(encode).join("<wbr>")))
    .join("");
}

// 日付・時刻・数字＋単位（折り返しで割りたくないかたまり）。長くても全角12字ほどなので1行に収まる
const DATE = String.raw`\d{4}年\d{1,2}月(?:\d{1,2}日)?(?:[（(][月火水木金土日][）)])?`;
const MONTH_DAY = String.raw`\d{1,2}月\d{1,2}日(?:[（(][月火水木金土日][）)])?`;
const TIME = String.raw`\d{1,2}時(?:\d{1,2}分)?`;
const AMOUNT = String.raw`[▲△+\-−]?\d[\d,]*(?:\.\d+)?(?:万|億|兆)?(?:円(?:\/kWh|\/m3|\/㎥)?|人|件|台|個|本|回|歳|%|％|倍|kWh|m3|㎥|GB|MB|Ah|kW|カ月|か月|ヶ月|年度|週|日間|時間|分)`;
const CHUNK_RE = new RegExp(`(?:${DATE}|${MONTH_DAY}|${TIME}|${AMOUNT})`, "g");

/** 段落の文字の中の日付・数字＋単位を <span class="nw"> で包む（すでに escape 済みの HTML の文字に使う） */
export function keepFigures(text: string): string {
  return text.replace(CHUNK_RE, (m) => (m.length >= 3 ? `<span class="nw">${m}</span>` : m));
}

function hostOf(url: string): string {
  try {
    return new URL(decode(url)).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** URL そのものがリンクの文字 → ドメインを文字に */
export function tidyBareUrls(html: string): string {
  return html.replace(/<a\b([^>]*)>\s*(https?:\/\/[^<\s]+)\s*<\/a>/gi, (_m, attrs: string, url: string) => `<a${attrs} data-bare-url="">${hostOf(url)}</a>`);
}

function cellsOf(row: string): string[] {
  return Array.from(row.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi), (m) => m[1].replace(/<[^>]+>/g, "").trim());
}

/** 3列以上の表: td に列の見出し（data-label）を付け、表に data-cards を付ける（スマホは行ごとのカード） */
export function labelTableCells(html: string): string {
  return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi, (whole, attrs: string, inner: string) => {
    const headRow = inner.match(/<thead\b[^>]*>[\s\S]*?<tr\b[^>]*>([\s\S]*?)<\/tr>/i);
    if (!headRow) return whole;
    const heads = cellsOf(headRow[1]);
    if (heads.length < 3 || heads.some((h) => !h)) return whole;
    const body = inner.replace(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i, (tb) =>
      tb.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (tr) => {
        let i = 0;
        // 中身は1つの <span> に包む（スマホのカードでは td が2列の grid になり、包まないと強調・数字のかたまりが別々の升目に散る）
        return tr.replace(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi, (_td, tdAttrs: string, cell: string) => {
          const label = heads[i++] ?? "";
          return `<td${tdAttrs} data-label="${encode(label).replace(/"/g, "&quot;")}"><span class="tdv">${cell}</span></td>`;
        });
      }),
    );
    return `<table${attrs} data-cards="">${body}</table>`;
  });
}

const PHRASE_BLOCK = /<(h2|h3|h4|th|summary|dt)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const FIGURE_BLOCK = /<(p|li|td|dd)\b([^>]*)>([\s\S]*?)<\/\1>/gi;

export function readableHtml(html: string): string {
  if (!html) return html;
  let out = tidyBareUrls(html);
  out = out.replace(PHRASE_BLOCK, (whole, tag: string, attrs: string, inner: string) =>
    inner.includes("<wbr") ? whole : `<${tag}${attrs}>${mapText(inner, phraseText)}</${tag}>`,
  );
  out = out.replace(FIGURE_BLOCK, (whole, tag: string, attrs: string, inner: string) =>
    inner.includes('class="nw"') ? whole : `<${tag}${attrs}>${mapText(inner, keepFigures)}</${tag}>`,
  );
  return labelTableCells(out);
}
