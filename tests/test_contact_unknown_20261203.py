"""2026-12-03 オーナー承認（台帳 A82）: 記事の門の機械の点検3つ。外部への通信なし。

a. 読者が動く記事で、報道向けの窓口（広報部・報道関係者・press@）を読者の窓口にしない（読者向けのお知らせのページに置きかえる）
b. 出典が一覧のページ（サイトのトップ・お知らせの一覧・消費者庁のリコール情報の検索のページ）なら個別のページが要る
c. 「## まだ分からないこと」は、価格・時期などの「未発表」を並べただけなら出さない（生成も表示も同じ規則）
"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import contact_gate as c  # noqa: E402
import quality  # noqa: E402
import section_gate  # noqa: E402

NOTICE = "https://www.nagatanien.co.jp/a.php?id=2126"


def rec(**kw):
    base = {"title": "永谷園、お茶づけなど42品を値上げ　2027年2月1日納品分から", "genreSlug": "lifestyle",
            "sourceUrl": NOTICE, "sourceName": "株式会社永谷園「商品価格改定に関するお知らせ」（2026年11月16日）",
            "body": "## 何が変わる？\n\n42品の価格が上がります。価格改定についての問い合わせ先は、永谷園の広報室です。電話番号は03（5401）7665です。\n",
            "officialDesk": [{"name": "株式会社永谷園 広報室", "url": NOTICE, "source": NOTICE, "phone": "03 （5401 ）7665"}]}
    base.update(kw)
    return base


class PressContact(unittest.TestCase):
    def test_press_desk_replaced_by_notice(self):
        r = rec()
        self.assertTrue(c.problems(r))
        c.repair(r)
        self.assertEqual([{"name": "株式会社永谷園「商品価格改定に関するお知らせ」（読者向けのお知らせ）", "url": NOTICE, "source": NOTICE}],
                         r["officialDesk"])
        self.assertNotIn("広報室", r["body"])
        self.assertNotIn("5401", r["body"])
        self.assertIn("42品の価格が上がります。", r["body"])
        self.assertEqual([], c.problems(r))

    def test_consumer_desk_kept(self):
        r = rec(officialDesk=[{"name": "感染症・予防接種相談窓口", "url": NOTICE, "note": "報道関係者以外の方は、この窓口で承ります。"}],
                body="## 窓口\n\n商品についての問い合わせは、お客様サービス室（電話0120-047228）が窓口です。\n")
        before = json.dumps(r, ensure_ascii=False)
        c.repair(r)
        self.assertEqual(before, json.dumps(r, ensure_ascii=False))

    def test_press_desk_dropped_when_consumer_desk_exists(self):
        r = rec(officialDesk=[{"name": "お客様相談室", "url": NOTICE}, {"name": "広報部", "url": NOTICE, "email": "press@example.co.jp"}])
        c.repair_desks(r)
        self.assertEqual(["お客様相談室"], [d["name"] for d in r["officialDesk"]])

    def test_not_consumer_article_untouched(self):
        r = rec(title="新社長の就任について", genreSlug="business", body="問い合わせ先は広報部です。\n")
        self.assertEqual([], c.repair_body(r))

    def test_press_line_next_to_consumer_line(self):
        r = rec(body="値段について知りたいときは、お客様サービス室（電話 0120-047228）が窓口です。報道関係の問い合わせは、広報IR部広報室（電話 03-5978-8110）です。\n",
                officialDesk=[])
        c.repair_body(r)
        self.assertEqual("値段について知りたいときは、お客様サービス室（電話 0120-047228）が窓口です。\n", r["body"])


class ListPages(unittest.TestCase):
    def test_list_pages(self):
        for url in ("https://www.recall.caa.go.jp/index.php", "https://www.recall.caa.go.jp/result/index.php", "https://www.keisei.co.jp/news/",
                    "https://zaim.net/", "https://www.mhlw.go.jp/index.html", "https://global.honda/en/newsroom/"):
            self.assertTrue(c.is_list_page(url), url)
        for url in ("https://www.recall.caa.go.jp/result/detail.php?rcl=00000036299", "https://www.riken.jp/press/2026/20261109_2/index.html",
                    NOTICE, "https://bellface.co.jp/news/8238/", "https://www.mhlw.go.jp/content/001770872.pdf"):
            self.assertFalse(c.is_list_page(url), url)

    def test_index_source_repaired_or_rejected(self):
        r = {"title": "x", "sourceUrl": "https://global.honda/en/newsroom/",
             "sources": [{"url": "https://global.honda/en/newsroom/news/2026/c261110aeng.html"}]}
        c.repair(r)
        self.assertEqual("https://global.honda/en/newsroom/news/2026/c261110aeng.html", r["sourceUrl"])
        bad = {"title": "x", "sourceUrl": "https://www.recall.caa.go.jp/index.php"}
        self.assertTrue(c.problems(bad))
        self.assertTrue(any("一覧のページ" in p for p in quality.every_path_problems({**bad, "body": "本文", "easy": "本文"})))


class UnknownSection(unittest.TestCase):
    def test_generic_only_hidden(self):
        md = "## まだ分からないこと\n\n- 日本での提供時期は、まだ発表されていません。\n- Vera CPUラックの価格はまだ発表されていません。\n"
        self.assertTrue(section_gate.unknown_section_empty(md.split("\n", 1)[1]))
        self.assertEqual(["まだ分からないこと"], section_gate.clean_markdown(md, keep_index_headings=True)[1]["hidden"])

    def test_reader_action_or_next_step_kept(self):
        for content in ("- 返金の金額と、返金までにかかる期間はまだ発表されていません。\n",
                        "- 件数は第3報で示される予定です。\n",
                        "- 価格はまだ発表されていません。\n- 公式の回収情報は、厚生労働省のページで確認できます。\n",
                        "| 項目 | 状況 |\n| --- | --- |\n| 価格 | 未発表 |\n"):
            self.assertFalse(section_gate.unknown_section_empty(content), content)

    def test_meta_lines_do_not_count(self):
        self.assertTrue(section_gate.unknown_section_empty("- 9月分の具体的な数値は、今回の抜粋では確認できません。\n"))

    def test_display_has_same_rule(self):
        ts = (ROOT / "lib" / "article-sections.ts").read_text("utf-8")
        self.assertIn("unknownSectionEmpty(cleaned)", ts)
        names = [case["name"] for case in json.loads((ROOT / "tests" / "fixtures" / "section_gate_cases.json").read_text("utf-8"))]
        self.assertIn("unknown-section-only-generic:body", names)


if __name__ == "__main__":
    unittest.main()
