#!/usr/bin/env python3
"""検索の索引と URL を動かす自動の仕事・公開済みの記事の自動の書き直しを、2026-12-28 まで止める（2026-11-30 オーナー「逆効果なことは止めて」）。

理由（scratchpad の forensic_traffic.md・out/strategy_20261128/freeze_ja.md）:
  Google の 2026年11月のコアアップデート（11/10〜11/24 ごろ）の間に、Google からの訪問が 11/22 から ほぼ0 になった。
  同じ時期に、noindex の一括の切り替え（11/10 の240本・11/21 の800字未満・11/25・11/28 の428本）、410 の取り下げ（11/03・11/12）、
  公開済みの記事の AI の書き直し（1日20〜90本）が続いていた。サイトが落ち着くまで、索引と URL と中身を動かさない。

止めるもの（FREEZE_UNTIL の日の終わりまで）:
  index  … noindex の一覧の作り直し（scripts/prune_noindex.py --write）・取り下げ／410（scripts/retire_articles.py --apply、
           scripts/genre_focus.py --retire-replaced）
  rewrite … 公開から REWRITE_MAX_AGE_HOURS（48時間）を過ぎた記事の自動の書き直し（scripts/gpt_review.py・rewrite_types.py・
           thicken_short.py・section_polish.py --all）と、週1回の検索の書き直し（scripts/search_refresh.py。全部止める）
止めないもの: 新しい記事の公開と、公開から48時間以内の手直し（your_number の門・quality_bar の repair-later・depth_fields など）、
  重複の記事の一度きりのまとめ（scripts/merge_duplicates.py。オーナー承認の作業）、今ある一覧（そのまま。戻さない）。

手で動かすときは、各スクリプトの --override-freeze か、環境変数 SAISOKU_FREEZE_OVERRIDE=1 を付ける（ログに必ず残る）。

  python3 scripts/index_freeze.py          # いま止めているかを表示
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone

JST = timezone(timedelta(hours=9))
# この日（JST）の終わりまで止める
FREEZE_UNTIL = datetime(2026, 12, 28, 23, 59, 59, tzinfo=JST)
REWRITE_MAX_AGE_HOURS = 48
OVERRIDE_ENV = "SAISOKU_FREEZE_OVERRIDE"
OVERRIDE_FLAG = "--override-freeze"


def _now(now: datetime | None) -> datetime:
    now = now or datetime.now(timezone.utc)
    return now if now.tzinfo else now.replace(tzinfo=timezone.utc)


def frozen(now: datetime | None = None) -> bool:
    return _now(now) <= FREEZE_UNTIL


def env_override() -> bool:
    return str(os.environ.get(OVERRIDE_ENV) or "").strip().lower() in ("1", "true", "yes")


def until_label() -> str:
    return f"{FREEZE_UNTIL:%Y-%m-%d}"


def log(message: str) -> None:
    print(message, flush=True)


def allow(job: str, kind: str = "index", *, override: bool = False, now: datetime | None = None, out=log) -> bool:
    """この仕事を動かしてよいか。止めるときは、はっきりした1行をログに出す。override（--override-freeze か環境変数）なら動かす"""
    if not frozen(now):
        return True
    what = "検索の索引・URL（noindex・410・取り下げ）" if kind == "index" else "公開済みの記事の書き直し"
    if override or env_override():
        out(f"[freeze] {job}: {until_label()} まで{what}を止めていますが、手での実行（{OVERRIDE_FLAG} / {OVERRIDE_ENV}=1）なので動かします")
        return True
    out(f"[freeze] {job}: {until_label()} まで{what}を止めています（Google のコアアップデートのあとの安定のため・2026-11-30 オーナー）。"
        f"何も変えずに終わります。手で動かすときは {OVERRIDE_FLAG} か {OVERRIDE_ENV}=1")
    return False


def published_at(article: dict) -> datetime | None:
    for key in ("generatedAt", "publishedAt", "detectedAt"):
        value = article.get(key)
        if not value:
            continue
        try:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            continue
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def rewrite_allowed(article: dict, now: datetime | None = None, *, override: bool = False) -> bool:
    """公開済みの記事を自動で書き直してよいか。止めている間は、公開から48時間以内の記事だけ（新しい記事の手直しは続ける）。
    公開日時が分からない記事は書き直さない"""
    if not frozen(now) or override or env_override():
        return True
    born = published_at(article)
    return bool(born) and _now(now) - born <= timedelta(hours=REWRITE_MAX_AGE_HOURS)


def keep_rewritable(job: str, articles: list[dict], now: datetime | None = None, *, override: bool = False, out=log) -> list[dict]:
    """書き直してよい記事だけを残す（止めている間は公開から48時間以内だけ）。外した本数をはっきりログに出す"""
    if not frozen(now):
        return list(articles)
    if override or env_override():
        out(f"[freeze] {job}: {until_label()} まで公開済みの記事の書き直しを止めていますが、手での実行なので {len(articles)} 本を書き直します")
        return list(articles)
    kept = [a for a in articles if rewrite_allowed(a, now)]
    held = len(articles) - len(kept)
    if held:
        out(f"[freeze] {job}: {until_label()} まで、公開から{REWRITE_MAX_AGE_HOURS}時間を過ぎた記事は書き直しません"
            f"（{held} 本を外した・残り {len(kept)} 本）。手で動かすときは {OVERRIDE_FLAG} か {OVERRIDE_ENV}=1")
    return kept


def main() -> int:
    state = "止めています" if frozen() else "止めていません（期限が過ぎました）"
    print(f"[freeze] 索引・URL と公開済みの記事の書き直し: {state}（{until_label()} まで・書き直しは公開から{REWRITE_MAX_AGE_HOURS}時間以内だけ）")
    if env_override():
        print(f"[freeze] いまは {OVERRIDE_ENV}=1 なので、手での実行として動きます")
    return 0


if __name__ == "__main__":
    sys.exit(main())
