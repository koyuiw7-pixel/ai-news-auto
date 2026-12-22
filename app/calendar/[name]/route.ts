import { calendarItems, calendarNames, toIcs } from "@/lib/itsu";
import { siteConfig } from "@/site.config";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return calendarNames().map((name) => ({ name }));
}

/** スマホのカレンダーに入れるファイル（登録しておくと、日付が増えたときに自動で増える） */
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  return new Response(toIcs(calendarItems(name), siteConfig.url, "それ、いつ？ サイソク"), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "X-Robots-Tag": "noindex" },
  });
}
