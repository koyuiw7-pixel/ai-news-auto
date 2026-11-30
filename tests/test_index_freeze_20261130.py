"""2026-11-30 オーナー「逆効果なことは止めて」: 索引・URL の凍結（2026-12-28 まで）・公開済みの記事の書き直しの停止（48時間を過ぎた記事）・
同じ公式の出典／同じ話題の記事を14日の間は作らない、の門（scripts/index_freeze.py・scripts/dedupe.py）"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import dedupe  # noqa: E402
import index_freeze  # noqa: E402

JST = timezone(timedelta(hours=9))
IN_FREEZE = datetime(2026, 12, 1, 12, tzinfo=JST)
AFTER = datetime(2026, 12, 29, 0, 1, tzinfo=JST)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


class FreezeGateTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict(os.environ, {index_freeze.OVERRIDE_ENV: ""})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_window(self):
        self.assertTrue(index_freeze.frozen(IN_FREEZE))
        self.assertTrue(index_freeze.frozen(datetime(2026, 12, 28, 23, 0, tzinfo=JST)))
        self.assertFalse(index_freeze.frozen(AFTER))

    def test_allow_logs_and_blocks(self):
        lines = []
        self.assertFalse(index_freeze.allow("job", "index", now=IN_FREEZE, out=lines.append))
        self.assertIn("[freeze] job", lines[0])
        self.assertIn("2026-12-28", lines[0])
        self.assertIn("--override-freeze", lines[0])

    def test_override_flag_and_env(self):
        lines = []
        self.assertTrue(index_freeze.allow("job", "index", override=True, now=IN_FREEZE, out=lines.append))
        self.assertIn("手での実行", lines[0])
        with mock.patch.dict(os.environ, {index_freeze.OVERRIDE_ENV: "1"}):
            self.assertTrue(index_freeze.allow("job", "rewrite", now=IN_FREEZE, out=lambda _m: None))
        self.assertTrue(index_freeze.allow("job", "index", now=AFTER, out=lambda _m: None))

    def test_rewrite_only_within_48h(self):
        fresh = {"generatedAt": iso(IN_FREEZE - timedelta(hours=47))}
        old = {"generatedAt": iso(IN_FREEZE - timedelta(hours=49))}
        self.assertTrue(index_freeze.rewrite_allowed(fresh, IN_FREEZE))
        self.assertFalse(index_freeze.rewrite_allowed(old, IN_FREEZE))
        self.assertFalse(index_freeze.rewrite_allowed({}, IN_FREEZE))
        self.assertTrue(index_freeze.rewrite_allowed(old, IN_FREEZE, override=True))
        self.assertTrue(index_freeze.rewrite_allowed(old, AFTER))
        kept = index_freeze.keep_rewritable("x", [fresh, old], IN_FREEZE, out=lambda _m: None)
        self.assertEqual(kept, [fresh])


def run_script(*args: str) -> subprocess.CompletedProcess:
    env = {**os.environ, index_freeze.OVERRIDE_ENV: "", "AFF_STATS_TOKEN": ""}
    return subprocess.run([sys.executable, *args], cwd=ROOT, capture_output=True, text=True, env=env, timeout=120)


@unittest.skipUnless(index_freeze.frozen(), "凍結の期間（2026-12-28 まで）だけ確かめる")
class ScheduledJobsAreFrozenTest(unittest.TestCase):
    """自動の仕事は、何も書かずに [freeze] の1行を出して終わる（今の一覧は変えない）"""

    @staticmethod
    def snapshot(paths):
        import hashlib  # noqa: PLC0415

        out = {}
        for rel in paths:
            path = ROOT / rel
            files = [path] if path.is_file() else sorted(path.rglob("*.json")) if path.exists() else []
            for f in files:
                out[str(f)] = hashlib.sha1(f.read_bytes()).hexdigest()
        return out

    def assert_unchanged(self, paths, *args):
        before = self.snapshot(paths)
        proc = run_script(*args)
        self.assertEqual(proc.returncode, 0, proc.stderr[-800:])
        self.assertIn("[freeze]", proc.stdout)
        self.assertEqual(self.snapshot(paths), before)

    def test_prune_noindex_write(self):
        self.assert_unchanged(["content/noindex_pruned.json"], "scripts/prune_noindex.py", "--write")

    def test_retire_notice_apply(self):
        self.assert_unchanged(["content/retired.json", "content/articles"], "scripts/retire_articles.py", "--notice", "--apply")

    def test_retire_noindex_apply(self):
        self.assert_unchanged(["content/retired.json", "content/articles"], "scripts/retire_articles.py", "--noindex", "--apply")

    def test_search_refresh_weekly(self):
        self.assert_unchanged(["content/articles", "state/search_refresh.json"],
                              "scripts/search_refresh.py", "--apply", "--weekly", "--max", "5")

    def test_genre_focus_retire_replaced(self):
        import genre_focus  # noqa: PLC0415

        plan = {"old-article": {"title": "古い記事", "redirect": "", "replacedBy": "new-article"}}
        out = StringIO()
        with mock.patch.object(genre_focus, "replacement_plan", return_value=plan), \
                mock.patch.dict(os.environ, {index_freeze.OVERRIDE_ENV: ""}), \
                mock.patch("retire_articles.apply") as apply, redirect_stdout(out):
            genre_focus.retire_replaced(apply_changes=True)
        apply.assert_not_called()
        self.assertIn("[freeze] genre_focus", out.getvalue())


@unittest.skipUnless(index_freeze.frozen(), "凍結の期間（2026-12-28 まで）だけ確かめる")
class RewritersTest(unittest.TestCase):
    def test_gpt_review_lookback_is_48h(self):
        import gpt_review  # noqa: PLC0415

        # gpt_review._scripts_path は Mac の作業用の写し（~/.saisoku-gptreview/repo/scripts）も sys.path に足す。ほかのテストに響かないよう戻す
        saved = list(sys.path)
        self.addCleanup(lambda: sys.path.__setitem__(slice(None), saved))

        with mock.patch.dict(os.environ, {index_freeze.OVERRIDE_ENV: ""}):
            self.assertEqual(gpt_review.lookback_hours(IN_FREEZE), 48)
            self.assertEqual(gpt_review.lookback_hours(AFTER), gpt_review.LOOKBACK_HOURS)
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / "content" / "articles").mkdir(parents=True)
                now = datetime.now(timezone.utc)
                for slug, hours in (("fresh", 30), ("old", 60)):
                    (root / "content" / "articles" / f"{slug}.json").write_text(json.dumps({
                        "slug": slug, "generatedAt": iso(now - timedelta(hours=hours)), "sourceUrl": "https://example.go.jp/a",
                    }), "utf-8")
                picked = [p.stem for p, _ in gpt_review.candidates(root, {"items": {}}, now, 10)]
        self.assertEqual(picked, ["fresh"])

    def test_rewriters_use_the_shared_gate(self):
        for name, needle in (("rewrite_types.py", "keep_rewritable"), ("thicken_short.py", "keep_rewritable"),
                             ("section_polish.py", "rewrite_allowed"), ("search_refresh.py", "index_freeze.allow"),
                             ("prune_noindex.py", "index_freeze.allow"), ("retire_articles.py", "index_freeze.allow"),
                             ("genre_focus.py", "index_freeze.allow"), ("gpt_review.py", "rewrite_allowed")):
            text = (ROOT / "scripts" / name).read_text("utf-8")
            self.assertIn(needle, text, name)
            self.assertIn("--override-freeze" if name != "gpt_review.py" else "OVERRIDE_ENV", text, name)


class SameSourceDedupeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        patcher = mock.patch.object(dedupe, "ARTICLES_DIR", self.dir)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, slug, days_ago, **fields):
        when = datetime.now(timezone.utc) - timedelta(days=days_ago)
        (self.dir / f"{slug}.json").write_text(json.dumps({"slug": slug, "title": slug, "generatedAt": iso(when), **fields}), "utf-8")

    def test_same_official_url_within_14_days(self):
        self.write("pension-support-benefit-old-age-eligibility", 10,
                   sourceUrl="https://www.nenkin.go.jp/service/jukyu/seido/sonota-kyufu/shienkyufukin/rourei.html")
        self.assertEqual(dedupe.recent_same_source(["https://www.nenkin.go.jp/service/jukyu/seido/sonota-kyufu/shienkyufukin/rourei.html?x=1"]),
                         "pension-support-benefit-old-age-eligibility")
        self.assertIsNone(dedupe.recent_same_source(["https://www.nenkin.go.jp/other.html"]))

    def test_older_than_14_days_and_roundups_do_not_block(self):
        self.write("old", 15, sourceUrl="https://example.go.jp/a")
        self.write("matome", 1, sourceUrl="https://example.go.jp/b", type="roundup")
        self.assertIsNone(dedupe.recent_same_source(["https://example.go.jp/a"]))
        self.assertIsNone(dedupe.recent_same_source(["https://example.go.jp/b"]))

    def test_followup_sources_count(self):
        self.write("docomo-leak", 3, sourceUrl="https://a.example/1", updates=[{"sourceUrl": "https://a.example/2"}])
        self.assertEqual(dedupe.recent_same_source(["https://a.example/2"]), "docomo-leak")

    def test_same_topic_slug(self):
        self.write("amazon-black-friday-2026-schedule", 12)
        self.assertEqual(dedupe.same_topic_slug("amazon-black-friday-2026-schedule-muse-6ec", "muse-6ec"),
                         "amazon-black-friday-2026-schedule")
        self.assertIsNone(dedupe.same_topic_slug("amazon-black-friday-2026-schedule-muse-6ec", "muse-abc"))
        self.write("old-topic", 20)
        self.assertIsNone(dedupe.same_topic_slug("old-topic-muse-123", "muse-123"))

    def test_muse_rejects_same_source_but_lets_followups_through(self):
        import muse_articles  # noqa: PLC0415

        self.write("child-allowance-december-payment", 5, title="12月の児童手当は10月分・11月分の2か月分",
                   sourceUrl="https://www.cfa.go.jp/policies/kokoseido/jidouteate/annai")
        draft = {"title": "児童手当の申請は出生から15日以内　申請先と必要書類",
                 "sources": [{"url": "https://www.cfa.go.jp/policies/kokoseido/jidouteate/annai"}]}
        why = muse_articles.same_source_recent(draft)
        self.assertIn("child-allowance-december-payment", why)
        self.assertIn("追記", why)
        with mock.patch("story.Recent") as recent:
            recent.return_value.match.return_value = None
            self.assertTrue(muse_articles.duplicate_of(draft, "20261130-お金-児童手当の申請.md"))
            followup = {**draft, "title": "【続報】児童手当の申請、オンラインでも"}
            with mock.patch.object(muse_articles, "is_followup", return_value=True):
                self.assertIsNone(muse_articles.duplicate_of(followup, "20261130-続報-児童手当.md"))

    def test_muse_topic_key(self):
        import muse_articles  # noqa: PLC0415

        name = "20261127-お金-Amazonブラックフライデー確定日程.md"
        self.write("amazon-black-friday-2026-schedule", 12)
        record = {"slug": "amazon-black-friday-2026-schedule-" + muse_articles.file_id(name)[:8]}
        self.assertIn("amazon-black-friday-2026-schedule", muse_articles.same_topic_recent(record, name))

    def test_deep_dive_skips_base_with_recent_same_source(self):
        import deep_dive  # noqa: PLC0415

        self.write("base", 2, sourceUrl="https://www.nenkin.go.jp/x.html")
        base = json.loads((self.dir / "base.json").read_text("utf-8"))
        out = StringIO()
        with redirect_stdout(out):
            todo = deep_dive.plan([(base, 50)], {"base": base}, {"attempts": {}}, {"base": "対象 確認 条件 要件 基準 家族 配偶者"})
        self.assertEqual(todo, [])
        self.assertIn("深掘りの記事は作りません", out.getvalue())

    def test_web_articles_compares_urls_for_14_days(self):
        text = (ROOT / "scripts" / "web_articles.py").read_text("utf-8")
        self.assertIn("recent.urls |= dedupe.load_recent(dedupe.SAME_SOURCE_DAYS).urls", text)


if __name__ == "__main__":
    unittest.main()


class MergeDuplicatesTest(unittest.TestCase):
    """重複の記事の一度きりのまとめ（scripts/merge_duplicates.py・data/merge_duplicates_20261130.json）"""

    def test_merged_pages_redirect_to_a_live_keeper(self):
        spec = json.loads((ROOT / "data" / "merge_duplicates_20261130.json").read_text("utf-8"))["clusters"]
        retired = json.loads((ROOT / "content" / "retired.json").read_text("utf-8"))["articles"]
        for keeper, dups in spec.items():
            self.assertTrue((ROOT / "content" / "articles" / f"{keeper}.json").exists(), keeper)
            for slug in dups:
                if slug in retired:
                    self.assertEqual(retired[slug].get("redirect"), keeper, slug)
                    self.assertFalse((ROOT / "content" / "articles" / f"{slug}.json").exists(), slug)
                else:
                    # 消さずに残した記事（検索に表示があった・14日を超えて離れた）は canonical を代表（か同じ組の代表）へ
                    data = json.loads((ROOT / "content" / "articles" / f"{slug}.json").read_text("utf-8"))
                    self.assertEqual(data.get("duplicateOf"), keeper, slug)

    def test_unique_section_needs_same_source_and_new_numbers(self):
        import merge_duplicates as md  # noqa: PLC0415

        keeper = {"sourceUrl": "https://example.go.jp/a", "body": "リード\n\n## 対象\n\n月1万5,000円です。\n"}
        dup = {"sourceUrl": "https://example.go.jp/a", "body": "リード\n\n## 対象\n\n月1万5,000円。\n\n## 送付先\n\n〒654-0143、電話078-291-5952です。\n"
                                                                "\n## まとめ\n\n12月10日と11月30日。\n"}
        heading, text = md.unique_section(dup, keeper, [])
        self.assertEqual(heading, "送付先")
        self.assertIsNone(md.unique_section({**dup, "sourceUrl": "https://other.example/b"}, keeper, []))
        body = md.insert_section("リード\n\n## 本文\n\nx\n\n## サイソクの見方\n\ny\n", text)
        self.assertLess(body.index("## 送付先"), body.index("## サイソクの見方"))
