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


class RoundupDates(unittest.TestCase):
    def test_rebuild_keeps_first_publish_date(self):
        import roundup  # noqa: PLC0415

        old = {"slug": "x-matome", "generatedAt": "2026-11-15T06:15:06+00:00", "publishedAt": "2026-11-11T06:03:40+00:00",
               "title": "まとめ", "body": "古い本文", "sources": [{"slug": "a"}]}
        new = {"slug": "x-matome", "generatedAt": "2026-12-03T00:00:00+00:00", "publishedAt": "2026-12-02T00:00:00+00:00",
               "title": "まとめ", "body": "新しい本文"}
        roundup.carry_dates(new, old, [{"slug": "a"}, {"slug": "b"}])
        self.assertEqual(old["generatedAt"], new["generatedAt"])
        self.assertEqual(old["publishedAt"], new["publishedAt"])
        self.assertTrue(new["updatedAt"] > old["generatedAt"])
        self.assertEqual("新しい記事1本を加えて、まとめを書き直しました", new["updates"][-1]["title"])

    def test_rebuild_without_content_change_keeps_updated_at(self):
        import roundup  # noqa: PLC0415

        old = {"generatedAt": "g0", "publishedAt": "p0", "updatedAt": "u0", "title": "まとめ", "body": "同じ"}
        new = {"generatedAt": "g1", "publishedAt": "p1", "title": "まとめ", "body": "同じ", "easy": "かんたん版"}
        roundup.carry_dates(new, old, [])
        self.assertEqual(("g0", "p0", "u0"), (new["generatedAt"], new["publishedAt"], new["updatedAt"]))
        self.assertNotIn("updates", new)

    def test_new_roundup_untouched(self):
        import roundup  # noqa: PLC0415

        rec = {"generatedAt": "g1"}
        self.assertEqual({"generatedAt": "g1"}, roundup.carry_dates(rec, None, []))


if __name__ == "__main__":
    unittest.main()
