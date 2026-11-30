/**
 * 記事ページの見た目の A/B（2026-11-30 オーナー「できるだけ早く始めて」）。
 *
 *   cur … 今の見た目（ノワール）。検索のロボット・自動ブラウザ・決まらないときは必ずこちら
 *   ans … 答えカード（試作 A: 紺の答えのカード・大きな数字・期限・番号つきの「やること」・長い章をたたむ）
 *         ＋数字・日付のある記事だけ、試作 B の横棒グラフと「これまでの流れ」
 *
 * どちらも同じ HTML（文・事実・リンク・見出しの文字・構造化データ・canonical・広告の枠は同じ）。
 * 違うのは見た目だけで、<html data-dz="cur|ans">（app/layout.tsx の最初のスクリプトが描画前に決める）で CSS が切り替わる。
 * ans だけで見せる図（数字のタイル・期限・グラフ・流れ）は、本文・要点にある数字と日付をそのまま並べたもの（作らない）。
 * 訪問者ごとに半々で、この端末に覚える（localStorage の saisoku:dz）。?dz=cur / ?dz=ans はその表示だけ固定（確認用・覚えない）。
 * 計測は components/ReadingBeacon.tsx が arm（z）と「記事の終わりまで来たか」（e）を送り、cloudflare/reading.ts の byDesign、
 * scripts/design_ab_report.py で arm ごとの「最後まで読んだ率」「次のページへ進んだ率」を出す。
 */
export const DESIGN_ARMS = ["cur", "ans"] as const;
export type DesignArm = (typeof DESIGN_ARMS)[number];
export const DESIGN_STORAGE_KEY = "saisoku:dz";

/** app/layout.tsx の最初のスクリプトに入れる文（ロボット・自動ブラウザは cur に固定。?dz= は覚えない） */
export function designArmScript(botUa: RegExp): string {
  return `try{var Z=(/[?&]dz=(cur|ans)(?:&|$)/.exec(location.search)||[])[1];if(!Z){if(navigator.webdriver||new RegExp(${JSON.stringify(botUa.source)},"i").test(navigator.userAgent)){Z="cur"}else{Z=localStorage.getItem("${DESIGN_STORAGE_KEY}");if(Z!=="cur"&&Z!=="ans"){Z=Math.random()<0.5?"cur":"ans";localStorage.setItem("${DESIGN_STORAGE_KEY}",Z)}}}document.documentElement.setAttribute("data-dz",Z)}catch(e){document.documentElement.setAttribute("data-dz","cur")}`;
}

export type DzStat = { value: string; unit: string; label: string };
export type DzBars = { title: string; rows: { label: string; value: number; text: string }[] };
export type DzEvent = { date: string; text: string };
export type DzFigures = { stats: DzStat[]; deadline: string | null; bars: DzBars | null; timeline: DzEvent[] };

const plain = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();

// 数字＋単位（円・台・人・件・%・倍）。「約」は数字の側に付ける
// 単位の後ろが「/kWh」「/m3」「分の」などのときは別の量なので拾わない（後ろは文の区切り・助詞・括弧だけ）
const FIG = /(約)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万円|億円|兆円|円|万台|台|万人|人|万件|件|％|%|倍)(?=$|[、。，．\s）)」』をがはでにともや])/;
const UNIT_RANK: Record<string, number> = { 兆円: 0, 億円: 0, 万円: 0, 円: 0, 万台: 1, 台: 1, 万人: 1, 人: 1, 万件: 2, 件: 2, "%": 3, 倍: 3 };

/**
 * 要点の文から「名前＋数字」を取り出す（例「対象は計305,660台で」→ 対象 305,660台）。
 * 名前は数字の前の「〜は／〜が」まで。名前がはっきりしない数字（日付の一部・名前が長い・数字を含む）は出さない
 */
export function statsFromLines(lines: string[], max = 2): DzStat[] {
  const found: (DzStat & { rank: number; order: number })[] = [];
  let order = 0;
  for (const line of lines) {
    for (const clause of plain(line).split(/[、。]/)) {
      const m = FIG.exec(clause);
      if (!m) continue;
      const before = clause.slice(0, m.index);
      const topic = /^(.*?)(?:は|が)/.exec(before);
      const label = (topic ? topic[1] : before)
        .replace(/^(また|さらに|なお|このうち|うち)/, "")
        .replace(/(計|合計|最大|最高|最低|およそ|約|で|の|に|を|と|も)+$/, "")
        .trim();
      if (label.length < 2 || label.length > 14 || /[0-9０-９]/.test(label)) continue;
      const unit = m[3] === "％" ? "%" : m[3];
      const value = `${m[1] ?? ""}${m[2]}`;
      if (found.some((f) => f.value === value && f.unit === unit)) continue;
      found.push({ value, unit, label, rank: UNIT_RANK[unit] ?? 4, order: order++ });
    }
  }
  return found
    .sort((x, y) => x.rank - y.rank || x.order - y.order)
    .slice(0, max)
    .map(({ value, unit, label }) => ({ value, unit, label }));
}

const DEADLINE = /((?:\d{4}年)?\d{1,2}月\d{1,2}日(?:[（(][月火水木金土日][）)])?(?:まで|から)|\d+日以内)/;

/** 期限・時期（「12月10日まで」「11月1日から」「14日以内」）。要点・すぐにできることに書かれたものだけ */
export function deadlineFromLines(lines: string[]): string | null {
  for (const line of lines) {
    const m = plain(line).match(DEADLINE);
    if (m) return m[1];
  }
  return null;
}

/** 本文の最初の「数字の列がある表」から横棒グラフの材料（行の名前・数字）を取り出す。3行以上・単位がそろう表だけ */
export function barsFromHtml(html: string): DzBars | null {
  for (const t of html.match(/<table\b[\s\S]*?<\/table>/gi) ?? []) {
    const heads = Array.from(t.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi), (m) => plain(m[1]));
    const rows = Array.from(t.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi))
      .map((r) => Array.from(r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi), (m) => plain(m[1])))
      .filter((r) => r.length >= 2);
    if (rows.length < 2 || rows.length > 8) continue;
    for (let c = rows[0].length - 1; c >= 1; c--) {
      const nums = rows.map((r) => /^([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万円|円|万台|台|万人|人|件|%)$/.exec((r[c] ?? "").replace(/[約\s　]/g, "")));
      if (!nums.every(Boolean)) continue;
      const units = new Set(nums.map((n) => n![2]));
      if (units.size !== 1) continue;
      const values = nums.map((n) => Number(n![1].replace(/,/g, "")));
      if (values.some((v) => !Number.isFinite(v)) || Math.max(...values) <= 0) continue;
      const head = heads[c] ?? "";
      return {
        title: head || "数字",
        rows: rows.map((r, i) => ({ label: r[0].slice(0, 24), value: values[i], text: r[c] })),
      };
    }
  }
  return null;
}

// 日まである日付だけ（「2026年12月使用分」のような期間は出来事ではないので拾わない）
const DATE_RE = /(\d{4})年(\d{1,2})月(\d{1,2})日/g;

/** 本文の文から「年月日＋その後の短い文」を古い順に。3つ以上のときだけ使う（2つでは流れにならない） */
export function timelineFromHtml(html: string, max = 5): DzEvent[] {
  const out = new Map<string, DzEvent & { key: number }>();
  const text = plain(html.replace(/<(table|figure|details)\b[\s\S]*?<\/\1>/gi, "").replace(/<\/(p|li|h2|h3)>/gi, "。"));
  for (const sentence of text.split("。")) {
    for (const m of sentence.matchAll(DATE_RE)) {
      const date = `${m[1]}年${m[2]}月${m[3] ? `${m[3]}日` : ""}`;
      if (out.has(date)) continue;
      const rest = sentence
        .slice((m.index ?? 0) + m[0].length)
        .replace(/^(?:[（(][^）)]*[）)])?(?:時点で|時点|に|、|，|,|から|まで|には)*/, "")
        .trim();
      if (rest.length < 6 || /^[0-9]/.test(rest) || /^(?:分|使用分|以降|時点|ごろ|頃|〜|～|-)/.test(rest)) continue;
      out.set(date, { date, key: Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3] ?? 0), text: rest.length > 32 ? `${rest.slice(0, 31)}…` : rest });
    }
  }
  const list = [...out.values()].sort((a, b) => a.key - b.key).slice(0, max);
  return list.length >= 3 ? list.map(({ date, text: t }) => ({ date, text: t })) : [];
}

export function designFigures(input: { lines: string[]; actions: string[]; bodyHtml: string }): DzFigures {
  return {
    stats: statsFromLines(input.lines),
    deadline: deadlineFromLines([...input.actions, ...input.lines]),
    bars: barsFromHtml(input.bodyHtml),
    timeline: timelineFromHtml(input.bodyHtml),
  };
}

/**
 * 同じ商品の広告の重なりの A/B（2026-11-30 オーナー「同じ広告が2回出ている。数字が良くなるなら1回に」）。見た目の A/B とは別に、別の鍵で半々に決める（2×2）。
 *   ad2 … 今のまま（上の PR と同じ商品が、記事の終わり・右の列の商品枠にも出る）。ロボット・自動ブラウザ・決まらないときはこちら
 *   ad1 … 下の枠からその商品だけを外す（上の枠は残す。ほかの商品は残す）
 * 対象は重なりのある記事だけ（components/noir/noirArticlePage.tsx が data-adup-page を付ける）。?adup=ad1 / ?adup=ad2 はその表示だけ固定
 */
export const AD_DUP_ARMS = ["ad2", "ad1"] as const;
export type AdDupArm = (typeof AD_DUP_ARMS)[number];
export const AD_DUP_STORAGE_KEY = "saisoku:adup";

export function adDupArmScript(botUa: RegExp): string {
  return `try{var Y=(/[?&]adup=(ad1|ad2)(?:&|$)/.exec(location.search)||[])[1];if(!Y){if(navigator.webdriver||new RegExp(${JSON.stringify(botUa.source)},"i").test(navigator.userAgent)){Y="ad2"}else{Y=localStorage.getItem("${AD_DUP_STORAGE_KEY}");if(Y!=="ad1"&&Y!=="ad2"){Y=Math.random()<0.5?"ad2":"ad1";localStorage.setItem("${AD_DUP_STORAGE_KEY}",Y)}}}document.documentElement.setAttribute("data-adup",Y)}catch(e){document.documentElement.setAttribute("data-adup","ad2")}`;
}
