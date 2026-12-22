import data from "@/content/itsu.json";

/**
 * 「それ、いつ？」の表（2026-12-22 サイトの作り直し）。検索から来る人の約半分が「いつ」を調べていたので、
 * トップを日付だけの道具にした。content/itsu.json には公式ページで確かめた日付だけを入れる。
 */
export type ItsuItem = {
  id: string;
  date: string;
  end?: string;
  name: string;
  note: string;
  cat: string;
  source: string;
  href?: string;
  verifiedAt: string;
};

export const ITSU_CATS = [
  { slug: "money", label: "お金" },
  { slug: "todo", label: "手続き" },
  { slug: "neage", label: "値上げ" },
  { slug: "exam", label: "試験" },
  { slug: "holiday", label: "お休み" },
  { slug: "fun", label: "お楽しみ" },
] as const;

export const itsuItems: ItsuItem[] = (data as { items: ItsuItem[] }).items;

/** 配るカレンダーの名前（/calendar/<name>）。all・種類ごと・1件ごと */
export function calendarNames(): string[] {
  return ["all", ...ITSU_CATS.map((c) => c.slug), ...itsuItems.map((i) => i.id)].map((n) => `${n}.ics`);
}

export function calendarItems(name: string): ItsuItem[] {
  const key = name.replace(/\.ics$/, "");
  if (key === "all") return itsuItems;
  const cat = ITSU_CATS.find((c) => c.slug === key);
  return cat ? itsuItems.filter((i) => i.cat === cat.label) : itsuItems.filter((i) => i.id === key);
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
const compact = (d: string) => d.replaceAll("-", "");
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** 1行75バイトまで（RFC 5545）。続きの行は空白で始める。文字の途中では切らない */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 74) {
      out.push(cur);
      cur = " ";
      size = 1;
    }
    cur += ch;
    size += n;
  }
  return [...out, cur].join("\r\n");
}

export function toIcs(items: ItsuItem[], siteUrl: string, title: string): string {
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//saisoku//itsu//JA", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(title)}`, "X-WR-TIMEZONE:Asia/Tokyo", "REFRESH-INTERVAL;VALUE=DURATION:P1D", "X-PUBLISHED-TTL:P1D",
    ...items.flatMap((i) => [
      "BEGIN:VEVENT",
      `UID:${i.id}@ai-tech-express.jp`,
      `DTSTAMP:${compact(i.verifiedAt)}T000000Z`,
      `DTSTART;VALUE=DATE:${compact(i.date)}`,
      `DTEND;VALUE=DATE:${compact(nextDay(i.end ?? i.date))}`,
      `SUMMARY:${esc(i.name)}`,
      `DESCRIPTION:${esc([i.note, `公式: ${i.source}`, `くわしく: ${siteUrl}${i.href ?? "/"}`].filter(Boolean).join("\n"))}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
