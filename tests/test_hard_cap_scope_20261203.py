"""2026-12-03 オーナー承認（台帳 A81）: 自動の記事は暮らしとお金の話だけ・合計で1日30本まで。外部への通信なし。

- 合計30本には axisPass・まとめ・動画も数える。安全とお金の急ぎの話（safetyLane）は S41・A75 のとおり数えない（12/3 戻し）
- 数えないのは Muse（人の手の記事）・チームが指示した fast_url（ordered）・命にかかわる災害の速報だけ
- 範囲の外（スポーツ・エンタメ・AI・科学など、家計のお金・注意・安全の話でないもの）は、AXIS_TOPIC_GATE の設定に関係なく作らない
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import pacing  # noqa: E402
import your_number  # noqa: E402

NOW = datetime(2026, 12, 3, 12, tzinfo=pacing.JST)


def state_with(folder: Path, entries: list[dict], articles: list[dict] | None = None) -> dict:
    state = {"processed_web": {}}
    for n, entry in enumerate(entries):
        slug = f"s{n}"
        article = (articles or [{}] * len(entries))[n] or {"title": "x"}
        (folder / f"{slug}.json").write_text(json.dumps(article), "utf-8")
        state["processed_web"][slug] = {"slug": slug, "at": NOW.isoformat(), **entry}
    return state


class HardCap(unittest.TestCase):
    def test_exempt_lanes_now_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            entries = [{"axisPass": True}] * 15 + [{"safetyLane": True}] * 10 + [{"writer": "roundup"}] * 5 + [{}] * 10
            state = state_with(folder, entries)
            self.assertEqual(30, pacing.auto_today(state, NOW, folder))
            self.assertTrue(pacing.hard_full(state, NOW, folder))
            self.assertTrue(pacing.routine_full(state, NOW, folder))
            self.assertFalse(pacing.axis_room(state, NOW, folder))

    def test_manual_and_disaster_not_counted(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            entries = [{}] * 29 + [{"writer": "muse"}, {"ordered": True}, {}]
            articles = [{}] * 29 + [{}, {}, {"disaster": True}]
            state = state_with(folder, entries, articles)
            self.assertEqual(29, pacing.auto_today(state, NOW, folder))
            self.assertFalse(pacing.hard_full(state, NOW, folder))

    def test_variable_only_lowers(self):
        with patch.dict(os.environ, {"AUTO_HARD_DAILY_CAP": "80"}):
            self.assertEqual(30, pacing.hard_cap())
        with patch.dict(os.environ, {"AUTO_HARD_DAILY_CAP": "25"}):
            self.assertEqual(25, pacing.hard_cap())
        with patch.dict(os.environ, {"AUTO_HARD_DAILY_CAP": ""}):
            self.assertEqual(30, pacing.hard_cap())


class Scope(unittest.TestCase):
    def test_off_axis_sections_blocked(self):
        for title, section in [("日本代表、W杯予選で勝利　後半に2得点", "sports"),
                               ("人気アニメの劇場版、来夏公開へ", "entertainment"),
                               ("新しいAIモデルを公開、推論が2倍速く", "ai"),
                               ("新素材の研究成果を発表", "science")]:
            self.assertEqual(your_number.SCOPE_REASON, your_number.scope_reason({"title": title, "section": section}), title)

    def test_money_and_alerts_kept(self):
        for title, section in [("児童手当の支給日が変わります", "public"),
                               ("電気ケトルを自主回収　対象の型番を確認", "lifestyle"),
                               ("サッカー観戦チケットが値上げ　1月から500円高く", "sports"),
                               ("生成AIサービスで個人情報が流出のおそれ", "ai"),
                               ("携帯各社で通信障害　つながりにくい状態", "tech-gadget")]:
            self.assertIsNone(your_number.scope_reason({"title": title, "section": section}), title)

    def test_hard_off_blocked_anywhere(self):
        self.assertTrue(your_number.scope_reason({"title": "職員の募集について", "section": "public"}))

    def test_wiring(self):
        web = (ROOT / "scripts" / "web_articles.py").read_text("utf-8")
        self.assertIn("your_number.scope_reason({**item", web)  # 公開の直前（over_cap_hold）
        self.assertIn("your_number.scope_reason(cand)", web)  # 生成の前（_pick）
        self.assertIn("pacing.hard_full(state)", web)
        ledger = (ROOT / "docs" / "owner_rules.md").read_text("utf-8")
        self.assertIn("| A81 |", ledger)


if __name__ == "__main__":
    unittest.main()


class SafetyStaysUncappedTest(unittest.TestCase):
    def test_safety_lane_never_counts(self):
        self.assertTrue(pacing.hard_exempt({"safetyLane": True}, {}))
        self.assertFalse(pacing.hard_exempt({"axisPass": True}, {}))
