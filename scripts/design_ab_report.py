#!/usr/bin/env python3
"""
記事ページの見た目の A/B（今の見た目 cur ／ 答えカード ans）と、同じ商品の広告の重なりの A/B（今のまま ad2 ／ 1回だけ ad1）を
arm ごとに比べる（lib/design-ab.ts。2026-11-30〜。2つは別々に半々で決めるので 2×2）。

  python3 scripts/design_ab_report.py                    # 始めた日（2026-11-30）から今日まで（日本時間）
  python3 scripts/design_ab_report.py --days 7           # 直近7日
  python3 scripts/design_ab_report.py --since 2026-12-01 --until 2026-12-07
  python3 scripts/design_ab_report.py --by-source        # 流入元ごとにも
  python3 scripts/design_ab_report.py --json

出す数字（1件 = 推定の同じ人 × 同じ記事 × 同じ日。A/B の対象の記事ページ＝ノワールの記事だけ）:
  最後まで読んだ率   … 記事の終わりの印（本文の直後。[data-read-end]）が画面に出た表示の割合（主な指標）
  深さ100%の率       … ページのフッターより上を全部表示した割合（参考。答えカードは章をたたむぶんページが短くなるので有利に出る）
  次のページへ進んだ率 … サイト内の別のページのリンクを押した表示の割合（1訪問あたりのページ数を増やすかの指標）
  30秒以上見た率     … タブが表に出ていた時間が30秒以上の割合（参考）
広告の重なりの A/B（重なりのある記事だけ）では、上の3つに加えて
  広告の押した割合 … 広告を押した人 ÷ 広告の囲みを見た人（cloudflare/aff.ts の adRate.byDup。人の数は日ごとの推定。日をまたいで人は足せないので日ごとの人数の合計で比べる）
差の確かさは2つの割合の差の z 検定（|z| ≥ 1.96 でおよそ 95%）。1日あたりの件数が少ないうちは決めない（目安: 各 arm 1,000件以上）。
数は cloudflare/reading.ts の /api/aff/reading の byDesign（scripts/reading_report.py と同じ鍵 AFF_STATS_TOKEN。環境変数か .env.local）。
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import urllib.error
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from aff_stats import JST, load_token  # noqa: E402
from reading_report import fetch  # noqa: E402
import aff_stats  # noqa: E402

START = "2026-11-30"
ARMS = {"cur": "今の見た目", "ans": "答えカード"}
AD_ARMS = {"ad2": "今のまま（2回）", "ad1": "1回だけ"}
METRICS = [
    ("end", "最後まで読んだ率"),
    ("next", "次のページへ進んだ率"),
    ("d100", "深さ100%の率（参考）"),
    ("s30", "30秒以上見た率（参考）"),
]


def counts(row: dict) -> dict:
    return {
        "views": row.get("views", 0),
        "end": row.get("endSeen", 0),
        "next": row.get("internalClicks", 0),
        "d100": row.get("reached", {}).get("d100", 0),
        "s30": row.get("engaged", {}).get("s30", 0),
    }


def add(total: dict, row: dict) -> None:
    for key, value in counts(row).items():
        total[key] = total.get(key, 0) + value


def ztest(a_hit: int, a_n: int, b_hit: int, b_n: int) -> float | None:
    if not a_n or not b_n:
        return None
    pooled = (a_hit + b_hit) / (a_n + b_n)
    se = math.sqrt(pooled * (1 - pooled) * (1 / a_n + 1 / b_n))
    return None if se == 0 else (b_hit / b_n - a_hit / a_n) / se


def pct(hit: int, n: int) -> str:
    return f"{hit * 100 / n:.1f}%" if n else "-"


def table(cur: dict, ans: dict, names: dict = ARMS, metrics: list = METRICS) -> list[str]:
    a_name, b_name = list(names.values())
    out = [f"    件数: {a_name} {cur.get('views', 0)}件 / {b_name} {ans.get('views', 0)}件"]
    for key, label in metrics:
        if key == "rate":
            z = ztest(cur.get("clickers", 0), cur.get("seen", 0), ans.get("clickers", 0), ans.get("seen", 0))
            sure = "-" if z is None else f"z={z:+.2f}" + ("（差あり・95%）" if abs(z) >= 1.96 else "（まだ差とは言えない）")
            out.append(
                f"    {label}: {a_name} {pct(cur.get('clickers', 0), cur.get('seen', 0))}（{cur.get('clickers', 0)}/{cur.get('seen', 0)}人）"
                f" → {b_name} {pct(ans.get('clickers', 0), ans.get('seen', 0))}（{ans.get('clickers', 0)}/{ans.get('seen', 0)}人） {sure}"
            )
            continue
        z = ztest(cur.get(key, 0), cur.get("views", 0), ans.get(key, 0), ans.get("views", 0))
        sure = "-" if z is None else f"z={z:+.2f}" + ("（差あり・95%）" if abs(z) >= 1.96 else "（まだ差とは言えない）")
        diff = ""
        if cur.get("views") and ans.get("views"):
            diff = f" 差 {(ans.get(key, 0) / ans['views'] - cur.get(key, 0) / cur['views']) * 100:+.1f}ポイント"
        out.append(f"    {label}: {a_name} {pct(cur.get(key, 0), cur.get('views', 0))} → {b_name} {pct(ans.get(key, 0), ans.get('views', 0))}{diff} {sure}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--since")
    ap.add_argument("--until")
    ap.add_argument("--days", type=int)
    ap.add_argument("--by-source", action="store_true")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    today = datetime.now(JST).date()
    until = datetime.strptime(args.until, "%Y-%m-%d").date() if args.until else today
    if args.days:
        since = until - timedelta(days=args.days - 1)
    else:
        since = datetime.strptime(args.since or START, "%Y-%m-%d").date()
    token = load_token()
    if not token:
        print("AFF_STATS_TOKEN がありません（環境変数か .env.local）", file=sys.stderr)
        return 2

    total = {"cur": {}, "ans": {}}
    ad_total = {"ad2": {}, "ad1": {}}
    cells: dict[str, dict] = {}
    by_source: dict[str, dict[str, dict]] = {}
    days = []
    day = since
    while day <= until:
        date = day.strftime("%Y-%m-%d")
        try:
            data = fetch(token, date)
        except urllib.error.HTTPError as error:
            print(f"{date}: 取得に失敗しました HTTP {error.code}", file=sys.stderr)
            day += timedelta(days=1)
            continue
        design = data.get("byDesign") or {}
        day_rows = {"cur": {}, "ans": {}}
        for arm in ARMS:
            add(total[arm], design.get(arm, {}))
            add(day_rows[arm], design.get(arm, {}))
        days.append((date, day_rows))
        ad = data.get("byAdDup") or {}
        for arm in AD_ARMS:
            add(ad_total[arm], ad.get(arm, {}))
        for row in data.get("byDesignAdDup") or []:
            add(cells.setdefault(f"{row.get('design')}|{row.get('adDup')}", {}), row)
        try:
            rate = (aff_stats.fetch(token, date).get("adRate") or {}).get("byDup") or []
            for row in rate:
                if row.get("dup") in AD_ARMS:
                    t = ad_total[row["dup"]]
                    t["seen"] = t.get("seen", 0) + int(row.get("seen", 0))
                    t["clickers"] = t.get("clickers", 0) + int(row.get("clickers", 0))
        except (urllib.error.HTTPError, urllib.error.URLError) as error:
            print(f"{date}: 広告のクリックの取得に失敗しました {error}", file=sys.stderr)
        for row in data.get("byDesignSource") or []:
            src = by_source.setdefault(row["source"], {"cur": {}, "ans": {}})
            for arm in ARMS:
                add(src[arm], row.get(arm, {}))
        day += timedelta(days=1)

    if args.json:
        print(json.dumps({"since": str(since), "until": str(until), "total": total, "adDup": ad_total, "cells": cells, "days": dict(days), "bySource": by_source}, ensure_ascii=False, indent=1))
        return 0
    print(f"■ 記事ページの見た目の A/B（{since}〜{until}・日本時間）")
    print("  合計:")
    print("\n".join(table(total["cur"], total["ans"])))
    print("  日ごと（最後まで読んだ率 / 次のページへ進んだ率）:")
    for date, rows in days:
        c, a = rows["cur"], rows["ans"]
        print(
            f"    {date}: {ARMS['cur']} {c.get('views', 0)}件 {pct(c.get('end', 0), c.get('views', 0))} / {pct(c.get('next', 0), c.get('views', 0))}"
            f"　{ARMS['ans']} {a.get('views', 0)}件 {pct(a.get('end', 0), a.get('views', 0))} / {pct(a.get('next', 0), a.get('views', 0))}"
        )
    print(f"■ 同じ商品の広告の重なりの A/B（重なりのある記事だけ）")
    print("\n".join(table(ad_total["ad2"], ad_total["ad1"], AD_ARMS, [("rate", "広告の押した割合（主な指標）"), *METRICS[:2]])))
    if cells:
        print("  2×2（見た目 × 広告の重なり。最後まで読んだ率 / 次のページへ進んだ率）:")
        for key in ("cur|ad2", "cur|ad1", "ans|ad2", "ans|ad1"):
            c = cells.get(key, {})
            d, a = key.split("|")
            print(f"    {ARMS[d]} × {AD_ARMS[a]}: {c.get('views', 0)}件 {pct(c.get('end', 0), c.get('views', 0))} / {pct(c.get('next', 0), c.get('views', 0))}")
    if args.by_source:
        print("  流入元ごと:")
        for source, arms in sorted(by_source.items(), key=lambda kv: -(kv[1]["cur"].get("views", 0) + kv[1]["ans"].get("views", 0))):
            print(f"   {source}")
            print("\n".join(table(arms["cur"], arms["ans"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
