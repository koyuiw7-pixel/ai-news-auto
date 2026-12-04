"""不動産のレーンの一次情報（2026-12-04 追加）。国交省の住宅局・不動産・建設経済局の発表の振り分けと、一覧の見出しの整え方"""
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import feeds
import research_firms


def _item(id, title, url):
    return {"id": id, "title": title, "summary": "", "content": "", "published_at": datetime.now(timezone.utc),
            "url": url, "priority": 1}


class RealEstateSourcesTest(unittest.TestCase):
    def test_new_feeds_are_real_estate_lane(self):
        for slug in ("mlit-housing", "fudousan-keizai", "jhf-flat35", "tokyo-kantei", "athome"):
            self.assertEqual(feeds.FEEDS_BY_SLUG[slug]["section"], "real-estate", slug)
        slugs = [f["slug"] for f in feeds.BROAD_FEEDS]
        # 同じ RDF を mlit-press より先に読む（住宅・土地の発表を不動産のレーンが先に取る）
        self.assertLess(slugs.index("mlit-housing"), slugs.index("mlit-press"))

    def test_research_firms_are_reported_as_research(self):
        self.assertEqual(research_firms.channels().get("fudousan-keizai"), "不動産経済研究所")
        self.assertEqual(research_firms.channels().get("tokyo-kantei"), "東京カンテイ")

    def test_mlit_housing_takes_only_housing_bureau_topics(self):
        rdf = [
            _item("a", "令和8年都道府県地価調査の結果", "https://www.mlit.go.jp/report/press/tochi_fudousan_kensetsugyo04_hh_000001.html"),
            _item("b", "海外安全対策セミナー開催", "https://www.mlit.go.jp/report/press/tochi_fudousan_kensetsugyo03_hh_000002.html"),
            _item("c", "リコールの届出について", "https://www.mlit.go.jp/report/press/jidosha08_hh_005906.html"),
        ]
        housing, press = feeds.FEEDS_BY_SLUG["mlit-housing"], feeds.FEEDS_BY_SLUG["mlit-press"]
        with patch.object(feeds, "parse_feed", side_effect=lambda f: [dict(i, source_slug=f["slug"]) for i in rdf]):
            got = {i["id"]: i["source_slug"] for i in feeds.collect(3, {}, [housing, press])}
        self.assertEqual(got, {"a": "mlit-housing", "b": "mlit-press", "c": "mlit-press"})

    def test_title_strip_re(self):
        page = ('<ul><li><a href="/files/topics/8801_ext_20_0.pdf"><span>記者発表</span> <span>2026年12月04日</span>'
                ' <span>中古住宅購入・借換応援キャンペーン</span></a></li>'
                '<li><a href="https://www.flat35.com/business/index.html">お知らせ 2026年12月01日 サポートニュース</a></li></ul>').encode()
        items = feeds.parse_html_list(feeds.FEEDS_BY_SLUG["jhf-flat35"], page)
        self.assertEqual([i["title"] for i in items], ["中古住宅購入・借換応援キャンペーン"])


if __name__ == "__main__":
    unittest.main()
