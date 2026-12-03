"""2026-12-03 オーナー承認（台帳 A81）: 中身の変わらない「日付だけの更新」をしない。外部への通信なし。

- 「予定の◯日を過ぎました。…変更や延期の案内はありません」は確認のメモ（kind "check"）。更新履歴に残すが updatedAt は動かさない
- 事実の種類で呼ばれても、「変わっていない」の決まり文句なら確認のメモにする
- updatedAt が変わってよいのは、題名・要約・本文・事実の欄が変わったときだけ（scripts/date_only_check.py の date_only）
- 公開中の記事ぜんぶで、確認のメモの日時が更新日時になっている記事は 0 本
"""
from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import date_only_check  # noqa: E402
import updated_at  # noqa: E402

NOTE = "予定の11月6日を過ぎました。11月10日時点の公式ページでは、日付の変更や延期の案内はありません"


class NoteKind(unittest.TestCase):
    def test_check_never_stamps(self):
        rec = {"updatedAt": "2026-11-01T00:00:00+00:00"}
        self.assertFalse(updated_at.touch_updated(rec, "check", at="2026-11-10T03:00:00+00:00", title=NOTE))
        self.assertEqual("2026-11-01T00:00:00+00:00", rec["updatedAt"])
        self.assertEqual("check", rec["updates"][-1]["kind"])

    def test_boilerplate_followup_is_downgraded(self):
        rec = {}
        self.assertFalse(updated_at.touch_updated(rec, "followup", at="2026-11-10T03:00:00+00:00", title=NOTE))
        self.assertNotIn("updatedAt", rec)
        self.assertEqual("check", rec["updates"][-1]["kind"])

    def test_real_followup_still_stamps(self):
        rec = {}
        self.assertTrue(updated_at.touch_updated(rec, "followup", at="2026-11-10T03:00:00+00:00", title="施行日が12月1日に延期されました"))
        self.assertEqual("2026-11-10T03:00:00+00:00", rec["updatedAt"])


class DateOnly(unittest.TestCase):
    def test_date_only_detects_bump_without_content(self):
        old = {"title": "a", "body": "b", "updatedAt": "x"}
        self.assertTrue(date_only_check.date_only(old, {**old, "updatedAt": "y"}))
        self.assertTrue(date_only_check.date_only(old, {**old, "updatedAt": "y", "easy": "かんたん版", "seoTitle": "題名"}))
        self.assertFalse(date_only_check.date_only(old, {**old, "updatedAt": "y", "body": "b2"}))
        self.assertFalse(date_only_check.date_only(old, {**old, "updatedAt": "y", "todaySteps": ["申請する"]}))
        self.assertFalse(date_only_check.date_only(old, {**old, "easy": "かんたん版"}))  # updatedAt は変わっていない

    def test_scan_flags_note_dated_update(self):
        rec = {"updatedAt": "t1", "updates": [{"at": "t1", "kind": "followup", "title": NOTE}]}
        self.assertEqual(2, len(date_only_check.scan_problems(rec)))
        ok = {"updatedAt": "t0", "updates": [{"at": "t0", "kind": "facts", "title": "公式の資料をもとに追記"},
                                             {"at": "t1", "kind": "check", "title": NOTE}]}
        self.assertEqual([], date_only_check.scan_problems(ok))

    def test_all_articles_clean(self):
        found = date_only_check.scan(ROOT / "content" / "articles")
        self.assertEqual({}, found, "確認のメモで更新日時が進んでいる記事（python3 scripts/date_only_check.py）")

    def test_stale_words_uses_check(self):
        src = (ROOT / "scripts" / "stale_words.py").read_text("utf-8")
        self.assertIn('updated_at.touch_updated(record, "check"', src)
        self.assertNotIn('updated_at.touch_updated(record, "followup", at=checked', src)

    def test_display_ignores_check_notes(self):
        idx = (ROOT / "lib" / "article-index.mjs").read_text("utf-8")
        self.assertIn('parsed.updates.some((u) => u?.kind !== "check")', idx)

    def test_workflow_guard_before_commit(self):
        wf = (ROOT / ".github" / "workflows" / "section_backfill.yml").read_text("utf-8")
        self.assertIn("python scripts/date_only_check.py --diff HEAD --fix", wf)


if __name__ == "__main__":
    unittest.main()
