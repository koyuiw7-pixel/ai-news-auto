/**
 * 日めくりカレンダーの1枚（2026-12-22 デザインの作り直し）。サイトの顔。
 * 日曜・祝日は赤、土曜は青、平日は墨（日本のカレンダーの色）。大きさは size で3段。
 */
const HOLIDAYS = new Set([
  "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21", "2027-03-22", "2027-04-29", "2027-05-03", "2027-05-04",
  "2027-05-05", "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23",
]);
export const WEEK = "日月火水木金土";
export const dowOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
export const dayTone = (d: string) => (dowOf(d) === 0 || HOLIDAYS.has(d) ? "is-red" : dowOf(d) === 6 ? "is-blue" : "");

export default function Sheet({ date, end, size = "s" }: { date: string; end?: string; size?: "s" | "m" | "l" }) {
  const [, m, d] = date.split("-").map(Number);
  return (
    <span className={`sheet sheet-${size} ${dayTone(date)}`}>
      <span className="sheet-m">{m}月</span>
      <span className="sheet-d">{d}<span className="sr-only">日</span></span>
      <span className="sheet-w">{WEEK[dowOf(date)]}{size !== "s" && "曜日"}{end && <span className="sheet-e">〜{Number(end.slice(5, 7)) !== m && `${Number(end.slice(5, 7))}/`}{Number(end.slice(8))}日</span>}</span>
    </span>
  );
}
