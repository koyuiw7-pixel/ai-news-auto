/**
 * 提携リンクの「人による」クリックの自前集計。cloudflare/worker.ts が /api/aff/* をここに回す。
 * ASP（A8 など）のクリック数にはクローラーや自動ブラウザが混ざるので、実数と見比べるために数える。
 *
 *   POST /api/aff/click                   1クリックを記録（画面 components/AffClickTracker.tsx から。同じオリジンだけ）
 *   POST /api/aff/seen                    広告の囲みを人が見た記録（半分以上が1秒。components/AdSeenTracker.tsx。lib/ad-seen.ts）
 *   GET  /api/aff/stats?date=YYYY-MM-DD   その日（日本時間）の集計（Bearer AFF_STATS_TOKEN。scripts/aff_stats.py が読む）
 *   POST /api/aff/view・GET /api/aff/inflow   記事に外から来た人の数（cloudflare/inflow.ts。scripts/inflow_report.py が読む）
 *   POST /api/aff/read・GET /api/aff/reading  記事をどこまで読んだか・次にどこを押したか（cloudflare/reading.ts。scripts/reading_report.py が読む）
 *
 * 保存先は Workers KV の AFF_KV（saisoku-aff）:
 *   c:<日付>:<提携先ID>:<時分秒><乱数>   1クリック = 1キー（同時に押されても数がずれない）。値は空で metadata にパス・置き場所・訪問者の短いハッシュ。400日で消える
 *   s:<日付>:<訪問者>:<パスと置き場所のハッシュ>   広告の囲みを見た記録。同じ人・同じページ・同じ置き場所・同じ日は1キー（上書き）。
 *                                       metadata にパス・置き場所・A/B の組・訪問者の短いハッシュ（クリックの v と同じ作り方で突き合わせられる）。90日で消える
 *   t:<日付>:<提携先ID>:<時分秒><乱数>   自己点検（x-aff-selftest に AFF_STATS_TOKEN を付けた POST）。本物と同じ確認をすべて通ったときだけ書き、2日で消える。
 *                                       集計の clicks には入れず、stats の selftest に数だけ出す（2026-11-09: 「0回」が本当に0か、計測の穴かを確かめるため）
 * IP アドレスは保存しない。訪問者のハッシュは「秘密の値 + 日付 + IP + UA」の SHA-256 先頭8桁で、日をまたいで同じ人をたどれない。
 * 連打・機械的な連投は Cache API（そのデータセンターの一時置き場）で間引く。
 */
import { json, readJson, safeEqual, sameOrigin, sha256Hex, type KvNamespace } from "./push";
import { handleInflow, isInternal } from "./inflow";
import { handleReading } from "./reading";
import { ARTICLE_MEASUREMENT_VERSION, ARTICLE_PATHS, BOT_UA, FUNNEL, SOURCES, STAGES, isMeasuredArticle, validFunnelEvent } from "../lib/revenue-funnel";
import { adRateTable, parseAdSeen } from "../lib/ad-seen";

export type AffEnv = {
  AFF_KV?: KvNamespace;
  AFF_STATS_TOKEN?: string;
};

type Ctx = { waitUntil(promise: Promise<unknown>): void };
/** q: Do Not Track / GPC・自社のテスト（?_internal=1）のブラウザのクリック。クリック数には入れ、押した割合（lib/ad-seen.ts）の分子には入れない */
type Meta = { path?: string; pos?: string; v?: string; ab?: string; arm?: string; dup?: string; q?: number };
type FunnelMeta = Meta & { stage?: string; source?: string; choice?: string; articleMeasurement?: number };

const PROGRAM = /^[A-Za-z0-9+._-]{1,60}$/;
const PATH = /^\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]{0,200}$/;
const POS = /^[a-z0-9-]{1,32}$/;
const KEEP_DAYS = 400;
/** 同じ人が同じリンクを押し直したら、この秒数のあいだは1回と数える */
const DEDUPE_SEC = 10;
/** 同じ人の記録はこの回数まで（最後の記録から10分で戻る） */
const BURST_MAX = 20;
const BURST_SEC = 600;

const JST = 9 * 3600_000;
const jstDate = (ms = Date.now()) => new Date(ms + JST).toISOString().slice(0, 10);
const jstTime = (ms = Date.now()) => new Date(ms + JST).toISOString().slice(11, 19).replace(/:/g, "");

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

function authorized(request: Request, env: AffEnv): boolean {
  const expected = env.AFF_STATS_TOKEN ?? "";
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return expected.length >= 16 && safeEqual(token, expected);
}

/** 押し直し・連投なら true（その場合は記録しない）。Cache API が使えないときは数える */
async function limited(origin: string, visitor: string, link: string): Promise<boolean> {
  try {
    const cache = (caches as unknown as { default: Cache }).default;
    const dedupe = new Request(`${origin}/api/aff/_rl/d/${visitor}/${(await sha256Hex(link)).slice(0, 16)}`);
    if (await cache.match(dedupe)) return true;
    const counter = new Request(`${origin}/api/aff/_rl/n/${visitor}`);
    const hit = await cache.match(counter);
    const n = hit ? Number(await hit.text()) || 0 : 0;
    if (n >= BURST_MAX) return true;
    await Promise.all([
      cache.put(dedupe, new Response("1", { headers: { "Cache-Control": `max-age=${DEDUPE_SEC}` } })),
      cache.put(counter, new Response(String(n + 1), { headers: { "Cache-Control": `max-age=${BURST_SEC}` } })),
    ]);
    return false;
  } catch {
    return false;
  }
}

async function click(request: Request, url: URL, env: AffEnv, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const site = request.headers.get("sec-fetch-site");
  if (!sameOrigin(request) || (site && site !== "same-origin")) return json({ error: "origin" }, 403);
  const ua = request.headers.get("user-agent") ?? "";
  // 機械のアクセス・設定が無いときは黙って捨てる（画面には何も返さなくてよい）
  if (!ua || BOT_UA.test(ua) || isInternal(request) || !env.AFF_KV || !env.AFF_STATS_TOKEN) return noContent();

  const body = await readJson<{ p?: unknown; path?: unknown; pos?: unknown; ab?: unknown; arm?: unknown; dup?: unknown; i?: unknown }>(request, 1024);
  const program = typeof body?.p === "string" ? body.p : "";
  const path = typeof body?.path === "string" ? body.path : "";
  const pos = typeof body?.pos === "string" ? body.pos : "other";
  // PR の囲みのボタンの色の A/B（a・b のどちらか。無ければ記録しない。components/AffClickTracker.tsx）
  const ab = body?.ab === "a" || body?.ab === "b" ? body.ab : undefined;
  // 得のカードの A/B（"1" = 結果を先に見せる、"2" = 比べて選ぶ。lib/ad-ab.ts。台帳 W41）
  const arm = body?.arm === "1" || body?.arm === "2" ? body.arm : undefined;
  // 同じ商品の広告の重なりの A/B（lib/design-ab.ts。ad2 今のまま／ad1 下の枠から外す）
  const dup = body?.dup === "ad1" || body?.dup === "ad2" ? body.dup : undefined;
  if (!PROGRAM.test(program) || !PATH.test(path) || !POS.test(pos) || (body?.ab !== undefined && !ab) || (body?.arm !== undefined && !arm) || (body?.dup !== undefined && !dup)) return json({ error: "invalid" }, 400);

  const now = Date.now();
  const date = jstDate(now);
  const selftest = safeEqual(request.headers.get("x-aff-selftest") ?? "", env.AFF_STATS_TOKEN);
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  const visitor = (await sha256Hex(`${env.AFF_STATS_TOKEN}|${date}|${ip}|${ua}`)).slice(0, 16);
  if (!selftest && (await limited(url.origin, visitor, `${program}|${path}`))) return noContent();

  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  // 見た数（/api/aff/seen）は Do Not Track / GPC・自社のテストを数えないので、そのクリックには印を付ける（押した割合の分子から外す）
  const quiet = request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1" || body?.i === 1;
  const meta: Meta = { path, pos, v: visitor.slice(0, 8), ...(ab ? { ab } : {}), ...(arm ? { arm } : {}), ...(dup ? { dup } : {}), ...(quiet ? { q: 1 } : {}) };
  ctx.waitUntil(
    env.AFF_KV.put(`${selftest ? "t" : "c"}:${date}:${program}:${jstTime(now)}${rand}`, "", { expirationTtl: (selftest ? 2 : KEEP_DAYS) * 86400, metadata: meta }).catch((error) =>
      console.error("[aff] put failed", String(error)),
    ),
  );
  return noContent();
}

/** 広告の囲みを人が見た記録（lib/ad-seen.ts）。同じ人・同じページ・同じ置き場所は1日1キー（送り直しは上書き） */
async function seen(request: Request, url: URL, env: AffEnv, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const site = request.headers.get("sec-fetch-site");
  if (!sameOrigin(request) || (site && site !== "same-origin")) return json({ error: "origin" }, 403);
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua || BOT_UA.test(ua) || isInternal(request) || request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1" || !env.AFF_KV || !env.AFF_STATS_TOKEN) return noContent();
  const event = parseAdSeen(await readJson<Record<string, unknown>>(request, 1024));
  if (!event) return json({ error: "invalid" }, 400);
  const date = jstDate();
  // クリック（click）と同じ作り方の訪問者のハッシュ。先頭8桁を metadata の v にして、押した人と突き合わせる
  const visitor = (await sha256Hex(`${env.AFF_STATS_TOKEN}|${date}|${request.headers.get("cf-connecting-ip") ?? ""}|${ua}`)).slice(0, 16);
  if (await burstSeen(url.origin, visitor)) return noContent();
  const where = (await sha256Hex(`${event.path}|${event.pos}`)).slice(0, 12);
  ctx.waitUntil(env.AFF_KV.put(`s:${date}:${visitor}:${where}`, "", { expirationTtl: SEEN_KEEP_DAYS * 86400, metadata: { ...event, v: visitor.slice(0, 8) } }).catch((error) =>
    console.error("[seen] put failed", String(error)),
  ));
  return noContent();
}

const SEEN_KEEP_DAYS = 90;
/** 同じ人の見た記録はこの回数まで（10分で戻る）。機械的な連投で KV の書き込みを使い切らないため */
const SEEN_BURST_MAX = 60;
async function burstSeen(origin: string, visitor: string): Promise<boolean> {
  try {
    const cache = (caches as unknown as { default: Cache }).default;
    const counter = new Request(`${origin}/api/aff/_rl/s/${visitor}`);
    const hit = await cache.match(counter);
    const n = hit ? Number(await hit.text()) || 0 : 0;
    if (n >= SEEN_BURST_MAX) return true;
    await cache.put(counter, new Response(String(n + 1), { headers: { "Cache-Control": `max-age=${BURST_SEC}` } }));
    return false;
  } catch {
    return false;
  }
}

/** その日の広告の押した割合（lib/ad-seen.ts の adRateTable）。見た記録（s:）とクリック（c:）から */
async function adRate(date: string, kv: KvNamespace, clicks: Meta[]) {
  const seenRows: { path?: string; pos?: string; ab?: string; arm?: string; dup?: string; v?: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: `s:${date}:`, cursor, limit: 1000 });
    for (const key of page.keys) seenRows.push((key.metadata ?? {}) as Meta);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && seenRows.length < 200_000);
  return {
    definition: "rate = clickers / seen per JST day. seen = distinct daily visitor hashes whose browser kept the ad box (data-aff-pos) at least 50% on screen for 1 second (bots, webdriver, DNT/GPC and internal test browsers excluded). clickers = distinct daily visitor hashes with a counted human click in the same group, excluding DNT/GPC/internal clicks. Measured from 2026-11-27; do not sum visitors across days.",
    truncated: Boolean(cursor),
    ...adRateTable(seenRows, clicks),
  };
}

/** 新導線の表示・遷移。旧クリック(c:)と分離し、既存の集計値を変えない。 */
async function funnelEvent(request: Request, url: URL, env: AffEnv, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const site = request.headers.get("sec-fetch-site");
  if (!sameOrigin(request) || (site && site !== "same-origin")) return json({ error: "origin" }, 403);
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua || BOT_UA.test(ua) || isInternal(request) || request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1" || !env.AFF_KV || !env.AFF_STATS_TOKEN) return noContent();
  const body = await readJson<Record<string, unknown>>(request, 1024);
  const field = (key: string) => typeof body?.[key] === "string" ? body[key] as string : "";
  const stage = field("stage"), path = field("path"), source = field("source"), choice = field("choice"), pos = field("pos") || "other";
  if (field("funnel") !== FUNNEL || !validFunnelEvent(stage, path, choice) || !SOURCES.includes(source as typeof SOURCES[number]) || !POS.test(pos)) return json({ error: "invalid" }, 400);
  const articleMeasurement = body?.articleMeasurement;
  if ((articleMeasurement !== undefined && (articleMeasurement !== ARTICLE_MEASUREMENT_VERSION || !isMeasuredArticle(path) || (stage !== "article_view" && stage !== "guide_click"))) ||
    (stage === "article_view" && articleMeasurement !== ARTICLE_MEASUREMENT_VERSION)) return json({ error: "invalid" }, 400);
  const now = Date.now(), date = jstDate(now);
  const visitor = (await sha256Hex(`${env.AFF_STATS_TOKEN}|${date}|${request.headers.get("cf-connecting-ip") ?? ""}|${ua}`)).slice(0, 16);
  // 別カウンターにして、表示イベントが広告クリックの連投制限を消費しないようにする。
  if (await limited(url.origin, `f-${visitor}`, `${stage}|${path}|${choice}`)) return noContent();
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  ctx.waitUntil(env.AFF_KV.put(`f:${date}:${FUNNEL}:${jstTime(now)}${rand}`, "", {
    expirationTtl: 90 * 86400,
    metadata: { stage, path, source, choice, pos, v: visitor, ...(articleMeasurement === ARTICLE_MEASUREMENT_VERSION ? { articleMeasurement } : {}) } satisfies FunnelMeta,
  }).catch((error) => console.error("[funnel] put failed", String(error))));
  return noContent();
}

async function funnelStats(date: string, kv: KvNamespace) {
  const stages = new Map<string, Row>();
  const sources = new Map<string, Row>();
  const entries = new Map<string, Row>();
  const choices = new Map<string, Row>();
  const articleRows = new Map<string, ArticleRow>(ARTICLE_PATHS.map((path) => [path, newArticleRow()]));
  const articleSources = new Map<string, ArticleRow>();
  let count = 0, cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: `f:${date}:${FUNNEL}:`, cursor, limit: 1000 });
    for (const key of page.keys) {
      const meta = (key.metadata ?? {}) as FunnelMeta;
      if (!meta.stage || !STAGES.includes(meta.stage as typeof STAGES[number])) continue;
      count++;
      bump(stages, meta.stage, meta.v ?? "");
      bump(sources, `${meta.source ?? "other"}:${meta.stage}`, meta.v ?? "");
      if (meta.stage === "guide_click") bump(entries, `${meta.path ?? "?"}|${meta.pos ?? "other"}`, meta.v ?? "");
      if (meta.stage === "choice_click") bump(choices, meta.choice ?? "?", meta.v ?? "");
      if (meta.path && isMeasuredArticle(meta.path) && (meta.stage === "article_view" || meta.stage === "guide_click")) {
        const articleRow = articleRows.get(meta.path)!;
        if (meta.articleMeasurement === ARTICLE_MEASUREMENT_VERSION) {
          bumpArticle(articleRow, meta);
          const sourceKey = `${meta.path}|${meta.source ?? "other"}`;
          const sourceRow = articleSources.get(sourceKey) ?? newArticleRow();
          bumpArticle(sourceRow, meta);
          articleSources.set(sourceKey, sourceRow);
        } else if (meta.stage === "guide_click") articleRow.legacyClickEventsExcluded++;
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && count < 100_000);
  const events = (map: Map<string, Row>, name: string) => sorted(map, name).map(({ clicks, ...row }) => ({ ...row, events: clicks }));
  return {
    id: FUNNEL, version: 2, enabled: true, retentionDays: 90, truncated: !!cursor,
    definition: "Visible browser events, not confirmed humans, ordered sessions, sales or approvals. Visitors are daily IP/UA hash estimates; do not sum them across days.",
    stages: STAGES.map((stage) => ({ stage, events: stages.get(stage)?.clicks ?? 0, visitors: stages.get(stage)?.visitors.size ?? 0 })),
    bySourceStage: events(sources, "sourceStage"), byEntry: events(entries, "entry"), byChoice: events(choices, "choice"),
    articleMeasurement: {
      version: ARTICLE_MEASUREMENT_VERSION,
      coverage: "Version-2 browser events only; historical article views were not measured. Deployment-day coverage is partial; no observed events is not proof of zero visits.",
      definition: "Per JST day, article and source. A view is visible for 1 second or a visible trusted comparison-link click. Matched readers share the existing daily IP/UA estimate; this is not an ordered session conversion rate. Missing views, delivery order and midnight boundaries can affect the counts. Do not sum visitors across days.",
      byArticle: [...articleRows].map(([path, row]) => ({ path, ...articleSummary(row) })),
      byArticleSource: [...articleSources].map(([key, row]) => { const [path, source] = key.split("|"); return { path, source, ...articleSummary(row) }; }),
    },
  };
}

type ArticleRow = { viewEvents: number; clickEvents: number; views: Set<string>; clicks: Set<string>; legacyClickEventsExcluded: number };
const newArticleRow = (): ArticleRow => ({ viewEvents: 0, clickEvents: 0, views: new Set(), clicks: new Set(), legacyClickEventsExcluded: 0 });
function bumpArticle(row: ArticleRow, meta: FunnelMeta) {
  if (meta.stage === "article_view") { row.viewEvents++; if (meta.v) row.views.add(meta.v); }
  if (meta.stage === "guide_click") { row.clickEvents++; if (meta.v) row.clicks.add(meta.v); }
}
function articleSummary(row: ArticleRow) {
  const matched = [...row.clicks].filter((visitor) => row.views.has(visitor)).length;
  return {
    observedV2Events: row.viewEvents + row.clickEvents,
    viewEvents: row.viewEvents, viewVisitors: row.views.size,
    comparisonClickEvents: row.clickEvents, comparisonClickVisitors: row.clicks.size,
    matchedReaderClickVisitors: matched,
    clickVisitorsWithoutObservedView: row.clicks.size - matched,
    observedReaderClickRate: row.views.size ? matched / row.views.size : null,
    legacyClickEventsExcluded: row.legacyClickEventsExcluded,
  };
}

type Row = { clicks: number; visitors: Set<string> };
const bump = (map: Map<string, Row>, key: string, visitor: string) => {
  const row = map.get(key) ?? { clicks: 0, visitors: new Set<string>() };
  row.clicks++;
  if (visitor) row.visitors.add(visitor);
  map.set(key, row);
};
const sorted = (map: Map<string, Row>, name: string) =>
  [...map.entries()]
    .map(([key, row]) => ({ [name]: key, clicks: row.clicks, visitors: row.visitors.size }))
    .sort((a, b) => b.clicks - a.clicks);

async function stats(request: Request, url: URL, env: AffEnv): Promise<Response> {
  if (request.method !== "GET") return json({ error: "method" }, 405);
  if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
  if (!env.AFF_KV) return json({ error: "AFF_KV がありません" }, 503);
  const date = url.searchParams.get("date") || jstDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "date は YYYY-MM-DD" }, 400);

  const programs = new Map<string, Row>();
  const pages = new Map<string, Row>();
  const positions = new Map<string, Row>();
  // 置き場所（枠の中の順番を外す）× 提携先。「停電の記事の行動欄でJackeryが何回押されたか」を日ごとに見る（2026-11-09）
  const placements = new Map<string, Row>();
  const hours = new Map<string, Row>();
  // PR の囲みのボタンの色の A/B（置き場所 × a/b）。訪問者ごとに半々で決めるので、表示回数はほぼ同じ。クリック数をそのまま比べる（2026-11-10）
  const variants = new Map<string, Row>();
  // 得のカードの A/B（置き場所 × arm）。表示の数は /api/aff/reading の abSeen（cloudflare/reading.ts）。scripts/aff_stats.py がクリック率にする
  const arms = new Map<string, Row>();
  const visitors = new Set<string>();
  const clickMetas: Meta[] = [];
  let total = 0;
  let cursor: string | undefined;
  do {
    const page = await env.AFF_KV.list({ prefix: `c:${date}:`, cursor, limit: 1000 });
    for (const key of page.keys) {
      const [, , program = "?", rest = ""] = key.name.split(":");
      const meta = (key.metadata ?? {}) as Meta;
      const visitor = meta.v ?? "";
      total++;
      clickMetas.push(meta);
      if (visitor) visitors.add(visitor);
      bump(programs, program, visitor);
      bump(pages, meta.path ?? "?", visitor);
      bump(positions, meta.pos ?? "other", visitor);
      bump(placements, `${(meta.pos ?? "other").replace(/-\d+$/, "")}|${program}`, visitor);
      bump(hours, rest.slice(0, 2) || "??", visitor);
      if (meta.arm) bump(arms, `${(meta.pos ?? "other").replace(/-\d+$/, "")}|${meta.arm}`, visitor);
      if (meta.ab) bump(variants, `${(meta.pos ?? "other").replace(/-\d+$/, "")}|${meta.ab}`, visitor);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && total < 100_000);

  const selftest = (await env.AFF_KV.list({ prefix: `t:${date}:`, limit: 1000 })).keys.length;
  return json({
    date,
    timezone: "Asia/Tokyo",
    clicks: total,
    selftest,
    visitors: visitors.size,
    byProgram: sorted(programs, "program"),
    byPage: sorted(pages, "path"),
    byPosition: sorted(positions, "pos"),
    byPlacement: sorted(placements, "key").map(({ key, clicks, visitors }) => {
      const [pos, program] = String(key).split("|");
      return { pos, program, clicks, visitors };
    }),
    byVariant: sorted(variants, "key").map(({ key, clicks, visitors }) => {
      const [pos, ab] = String(key).split("|");
      return { pos, ab, clicks, visitors };
    }),
    byArm: sorted(arms, "key").map(({ key, clicks, visitors }) => {
      const [pos, arm] = String(key).split("|");
      return { pos, arm, clicks, visitors };
    }),
    byHour: sorted(hours, "hour").sort((a, b) => String(a.hour).localeCompare(String(b.hour))),
    funnel: await funnelStats(date, env.AFF_KV),
    adRate: await adRate(date, env.AFF_KV, clickMetas),
  });
}

export async function handleAff(request: Request, url: URL, env: AffEnv, ctx: Ctx): Promise<Response> {
  if (url.pathname === "/api/aff/click") return click(request, url, env, ctx);
  if (url.pathname === "/api/aff/seen") return seen(request, url, env, ctx);
  if (url.pathname === "/api/aff/event") return funnelEvent(request, url, env, ctx);
  if (url.pathname === "/api/aff/stats") return stats(request, url, env);
  // 記事に外から来た人の数（流入元 × 記事 × utm）。cloudflare/inflow.ts
  if (url.pathname === "/api/aff/view" || url.pathname === "/api/aff/inflow") return handleInflow(request, url, env, ctx);
  // 記事をどこまで読んだか・どれだけ見ていたか・次にどこを押したか。cloudflare/reading.ts
  if (url.pathname === "/api/aff/read" || url.pathname === "/api/aff/reading") return handleReading(request, url, env, ctx);
  return json({ error: "not found" }, 404);
}
