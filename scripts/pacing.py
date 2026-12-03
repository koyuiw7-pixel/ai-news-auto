#!/usr/bin/env python3
"""記事の1日の上限の数え方と、1日の中での配分（2026-11-03）。

1. 上限に数えるのは「いま公開中の記事」だけ。取り下げた記事（content/retired.json に移り、JSON が消えたもの。
   薄い・主題外・重複など）は数えない。取り下げた分は、その日のうちに質の良い記事で埋め直せる。
2. 夜中（日本時間 23時〜7時）に海外の発表がまとまって出ても、上限を使い切らない。
   夜中に使えるのは上限の NIGHT_SHARE（既定 3割）まで。残りは 7時〜23時に少しずつ使えるようにする
   （1時間先までの分を前借りできる）。読まれる昼間と SNS の投稿枠に新しい記事が出るようにするため。
   夜中に使わなかった候補は消えずに残るので（対象は発表から48時間以内）、朝からの回で記事になる。
   読者の安全・お金の話とチームの指示の記事はこの配分の外（上限に達していても作る。台帳 A75）。

  python3 scripts/pacing.py          # 今日の時間ごとの本数（作った本数 / いま公開中の本数）と、いまの配分を表示
  python3 scripts/pacing.py --days 2 # 昨日の分も表示
"""
from __future__ import annotations

import argparse
import json
import math
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import public_interest  # noqa: E402  1日30本の外の話題の判定（台帳 A75）
import ramp  # noqa: E402

JST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
ARTICLES_DIR = ROOT / "content" / "articles"
STATE_PATH = ROOT / "content" / "state.json"

DAY_START = 7  # 昼の配分の始まり（日本時間）
DAY_END = 23  # 昼の配分の終わり。ここで上限いっぱいまで使える
NIGHT_SHARE = float(os.environ.get("PACE_NIGHT_SHARE", "0.3"))
LOOKAHEAD_MIN = int(os.environ.get("PACE_LOOKAHEAD_MIN", "60"))


def _today_entries(state: dict, now: datetime):
    """今日（日本時間）作った記事の (時刻, 記録) を返す（processed_web で slug があるもの）"""
    today = now.astimezone(JST).date()
    for value in (state.get("processed_web") or {}).values():
        if not (isinstance(value, dict) and value.get("slug")):
            continue
        try:
            at = datetime.fromisoformat(value["at"]).astimezone(JST)
        except (KeyError, TypeError, ValueError):
            continue
        if at.date() == today:
            yield at, value


def is_live(slug: str, articles_dir: Path | None = None) -> bool:
    """記事がいま公開中か（取り下げると JSON が消える。scripts/retire_articles.py）"""
    return ((articles_dir or ARTICLES_DIR) / f"{slug}.json").exists()


def _article(slug: str, articles_dir: Path | None = None) -> dict:
    try:
        data = json.loads(((articles_dir or ARTICLES_DIR) / f"{slug}.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def cap_exempt(entry: dict, article: dict | None = None) -> bool:
    """1日30本（台帳 A74）に数えない記事か（台帳 A75 で狭めた）。読者の安全・お金に直接かかわる話（S41）と、
    チームが指示した fast_url（ordered）・Muse の記事だけ。企業の発表・人事・新製品・決算・スポーツは、
    major / breaking / fastLane の印があっても30本に数える"""
    article = article or {}
    if entry.get("safetyLane") or entry.get("ordered") or entry.get("writer") == "muse":
        return True
    if entry.get("axisPass"):
        return True  # 2026-11-28 オーナー承認（台帳 A79）: 軸の記事で中身の門（scripts/your_number.py の a〜d）を全部通ったもの
    if any(article.get(key) for key in ("disaster", "safetyAlert", "museFile")):
        return True
    title = str(article.get("title") or entry.get("title") or "")
    try:
        at = datetime.fromisoformat(str(entry.get("at")))
    except ValueError:
        at = None
    return bool(public_interest.reader_urgent(title, at))


def live_today(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> int:
    """1日の上限（台帳 A74 の30本）に数える本数: 今日作って、いま公開中のふだんの自動の記事。
    話題のレーン・読者像から外れた話題・深掘り・動画・まとめは数え、cap_exempt の記事は数えない"""
    now = now or datetime.now(JST)
    return sum(1 for _, v in _today_entries(state, now)
               if is_live(v["slug"], articles_dir) and not cap_exempt(v, _article(v["slug"], articles_dir)))


# 2026-11-28 オーナー承認（台帳 A79）: 30本に数えない軸の記事（axisPass）が増えすぎないよう、1日の公開の合計の安全上限。
# 合計は今日作っていま公開中の自動の記事すべて（30本の中・軸の記事・安全の話。Muse は別の上限なので数えない）。
# 上限に達したら軸の記事の上乗せだけ止める（安全・お金の急ぎの話〔cap_free〕と速報は今までどおり止めない）
AXIS_DAILY_CEILING_DEFAULT = 80


def axis_ceiling() -> int:
    try:
        return max(0, int(os.environ.get("AXIS_DAILY_CEILING") or AXIS_DAILY_CEILING_DEFAULT))
    except ValueError:
        return AXIS_DAILY_CEILING_DEFAULT


def total_today(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> int:
    """今日作っていま公開中の自動の記事の合計（Muse は数えない）"""
    now = now or datetime.now(JST)
    return sum(1 for _, v in _today_entries(state, now) if v.get("writer") != "muse" and is_live(v["slug"], articles_dir))


# 2026-12-03 オーナー承認（「OK、全部今すぐやって」・台帳 A81）: 自動の記事は「合計で」1日30本まで（Google のコア更新の前に量産に見える形をやめる）。
# A74 の30本は数えない記事（axisPass・安全とお金の急ぎの話）があり、11/26〜12/3 は1日 32〜47本（平均 42本）出ていた。
# この上限は数えない記事を作らない「合計の上限」。数えないのは、人の手の記事（Muse）・チームが指示した fast_url（ordered）・
# 命にかかわる災害の速報（地震・津波など。disaster / safetyAlert / quakeEventId の印）だけ。変数 AUTO_HARD_DAILY_CAP は下げるときだけ効く
HARD_DAILY_CAP = 30


def hard_cap() -> int:
    try:
        value = int(os.environ.get("AUTO_HARD_DAILY_CAP") or HARD_DAILY_CAP)
    except ValueError:
        value = HARD_DAILY_CAP
    return max(0, min(value, HARD_DAILY_CAP))


def hard_exempt(entry: dict, article: dict | None = None) -> bool:
    """合計30本（台帳 A81）に数えない記事か: 人の手の記事・チームの指示・命にかかわる災害の速報・
    読者の安全とお金の急ぎの話（safetyLane。S41・A75「速報は本数に関係なく出す」を守る。2026-12-03 戻し）"""
    article = article or {}
    if entry.get("writer") == "muse" or entry.get("ordered") or entry.get("safetyLane"):
        return True
    return any(article.get(key) for key in ("disaster", "safetyAlert", "quakeEventId", "museFile"))


def auto_today(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> int:
    """合計30本（台帳 A81）に数える本数: 今日作って、いま公開中の自動の記事（axisPass・安全とお金の急ぎの話・まとめ・動画も数える）"""
    now = now or datetime.now(JST)
    return sum(1 for _, v in _today_entries(state, now)
               if is_live(v["slug"], articles_dir) and not hard_exempt(v, _article(v["slug"], articles_dir)))


def hard_full(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> bool:
    """今日の自動の記事が合計の上限（台帳 A81 の30本）に達したか"""
    return auto_today(state, now, articles_dir) >= hard_cap()


def axis_room(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> bool:
    """軸の記事を30本の外に上乗せしてよいか（1日の安全上限 AXIS_DAILY_CEILING の手前か）。
    2026-12-03 から（台帳 A81）は合計30本に達していたら上乗せしない"""
    if hard_full(state, now, articles_dir):
        return False
    return total_today(state, now, articles_dir) < axis_ceiling()


def routine_full(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> bool:
    """今日のふだんの自動の記事が上限に達したか（上限を引数で受け取らない経路: 動画の記事・まとめ記事）。合計30本（A81）も見る"""
    now = now or datetime.now(JST)
    if hard_full(state, now, articles_dir):
        return True
    return live_today(state, now, articles_dir) >= ramp.routine_cap(now.astimezone(JST).strftime("%Y-%m-%d"))


def register_routine(state: dict, key: str, slug: str, url: str, writer: str) -> None:
    """processed_web に入らない経路（動画の記事・まとめ記事）の記事を、今日の本数に数える"""
    state.setdefault("processed_web", {})[key] = {
        "url": url, "at": datetime.now(timezone.utc).isoformat(), "slug": slug, "writer": writer,
    }


def allowed_by(cap: int, now: datetime | None = None, night_share: float | None = None, lookahead_min: int | None = None) -> int:
    """この時刻までに使ってよい本数（1日の累計）。0 の上限（無制限）はそのまま大きな数を返す"""
    if cap <= 0:
        return 10**6
    now = (now or datetime.now(JST)).astimezone(JST)
    share = NIGHT_SHARE if night_share is None else night_share
    ahead = LOOKAHEAD_MIN if lookahead_min is None else lookahead_min
    night = min(cap, math.ceil(cap * max(0.0, min(1.0, share))))
    minutes = now.hour * 60 + now.minute + ahead
    if minutes < DAY_START * 60:
        return night
    span = (DAY_END - DAY_START) * 60
    done = min(1.0, (minutes - DAY_START * 60) / span)
    return min(cap, night + math.floor((cap - night) * done))


def run_allowance(cap: int, done_today: int, now: datetime | None = None) -> tuple[int, int, int]:
    """(この回に作ってよい本数, 1日の上限までの残り, いまの時刻までの配分の残り)"""
    if cap <= 0:
        return 10**6, 10**6, 10**6
    by_cap = cap - done_today
    by_pace = allowed_by(cap, now) - done_today
    return min(by_cap, by_pace), by_cap, by_pace


# 2026-11-09 オーナー「100本/日は必須」「作業止まるみたいなこと多いからなくして」: 1日の上限に遅れていたら、1回あたりの本数を自動で上げる。
# 記事の回は日中おおよそ20分に1回（見張り番の Worker が起動）。門で落ちる・候補が尽きる回もあるので、作れる割合（YIELD）で割り戻す
ACTIVE_START = 6  # この時刻（日本時間）から24時までに1日の上限を作り切る想定
RUN_INTERVAL_MIN = int(os.environ.get("PACE_RUN_INTERVAL_MIN", "20"))
RUN_YIELD = float(os.environ.get("PACE_RUN_YIELD", "0.7"))
BOOST_MAX = int(os.environ.get("PACE_BOOST_MAX", "4"))  # 1回に足す本数の上限（1回の時間 25 分に収める）


def needed_per_run(cap: int, done_today: int, now: datetime | None = None) -> int:
    """24時までに上限に届くには、残りの回で1回あたり何本作ればよいか（作れる割合で割り戻した数）。夜中・上限なしは 0"""
    if cap <= 0 or done_today >= cap:
        return 0
    now = (now or datetime.now(JST)).astimezone(JST)
    if now.hour < ACTIVE_START:
        return 0
    minutes_left = 24 * 60 - (now.hour * 60 + now.minute)
    runs_left = max(1, minutes_left // max(RUN_INTERVAL_MIN, 1))
    return math.ceil((cap - done_today) / runs_left / max(RUN_YIELD, 0.1))


def behind_boost(cap: int, done_today: int, base_per_run: int, now: datetime | None = None) -> int:
    """遅れているときに、この回だけ足す本数（0〜BOOST_MAX）"""
    return max(0, min(BOOST_MAX, needed_per_run(cap, done_today, now) - base_per_run))


def by_hour(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> dict[int, tuple[int, int]]:
    """今日の時間ごとの (作った本数, いま公開中の本数)。読者像外の話題も含む（実際に出た本数を見るため）"""
    now = now or datetime.now(JST)
    out: dict[int, list[int]] = {}
    for at, v in _today_entries(state, now):
        row = out.setdefault(at.hour, [0, 0])
        row[0] += 1
        row[1] += is_live(v["slug"], articles_dir)
    return {h: (c, l) for h, (c, l) in sorted(out.items())}


def hour_line(state: dict, now: datetime | None = None, articles_dir: Path | None = None) -> str:
    rows = by_hour(state, now, articles_dir)
    if not rows:
        return "まだなし"
    return " ".join(f"{h:02d}時 {c}/{l}" for h, (c, l) in rows.items())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--days", type=int, default=1, help="何日分を表示するか（今日から遡る）")
    parser.add_argument("--cap", type=int, default=int(os.environ.get("WEB_DAILY_CAP", "40") or 40), help="1日の上限（表示用）")
    args = parser.parse_args()
    state = json.loads(STATE_PATH.read_text("utf-8")) if STATE_PATH.exists() else {}
    now = datetime.now(JST)
    for back in range(args.days - 1, -1, -1):
        day = now - timedelta(days=back)
        rows = by_hour(state, day)
        made = sum(c for c, _ in rows.values())
        live = sum(l for _, l in rows.values())
        print(f"{day:%Y-%m-%d}（作った {made} 本 / いま公開中 {live} 本）")
        for h in range(24):
            c, l = rows.get(h, (0, 0))
            print(f"  {h:02d}時 {c:3d} / {l:3d} {'#' * l}{'.' * (c - l)}")
    done = live_today(state, now)
    allow, by_cap, by_pace = run_allowance(args.cap, done, now)
    print(f"いまの配分: 上限 {args.cap} / 上限に数える本数 {done} / この時刻までの配分 {allowed_by(args.cap, now)} → この回に作れる {max(0, allow)} 本")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
