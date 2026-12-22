"use client";

import { useEffect, useState } from "react";

const DAY = 86_400_000;

/** 「あと何日」。ページは作り置きなので、開いた日（日本時間）で数え直す */
export default function DaysLeft({ date, initial }: { date: string; initial: number }) {
  const [days, setDays] = useState(initial);
  useEffect(() => {
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    setDays(Math.round((Date.parse(date) - Date.parse(today)) / DAY));
  }, [date]);
  if (days < 0) return <>終わりました</>;
  if (days === 0) return <>今日です</>;
  return <>あと<b className="mx-1 text-[40px] font-extrabold leading-none tabular-nums text-live">{days}</b>日</>;
}
