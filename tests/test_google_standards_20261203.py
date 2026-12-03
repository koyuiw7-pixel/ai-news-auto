"""2026-12-03 オーナー承認「OK、全部今すぐやって」: Google の基準に合わせる直し（台帳 A80）。

- 検索に出さない記事: app-notes（アプリストアのページ）・nothing-listed（題名が「掲載なし」）・thin（content/noindex_thin.json）
- 守る記事（Search Console の表示がある記事）は一覧に入れない
- ノワールの1つ目の PR は本文の最初の段落の後ろ
- 企業・製品と同じ名前のタグ・/companies/other・タグの最低本数・行事・人物の構造化データ・表紙の写真・企業ページの本数
ネットワークは使わない。
"""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import indexnow  # noqa: E402
import search_protected  # noqa: E402

THIN = json.loads((ROOT / "content" / "noindex_thin.json").read_text("utf-8"))


def read(rel: str) -> str:
    return (ROOT / rel).read_text("utf-8")


class ThinNoindexTest(unittest.TestCase):
    good = {"slug": "x-not-listed", "title": "児童手当の支給額が変わる", "genreSlug": "public", "body": "あ" * 3000,
            "sourceUrl": "https://www.cfa.go.jp/policies/a"}

    def test_app_store_and_nothing_listed(self):
        self.assertIsNone(indexnow.noindex_reason(self.good))
        self.assertEqual(indexnow.noindex_reason({**self.good, "sourceUrl": "https://apps.apple.com/jp/app/id1496547207"}), "app-notes")
        self.assertEqual(indexnow.noindex_reason({**self.good, "sourceUrl": "https://play.google.com/store/apps/details?id=a.b"}), "app-notes")
        self.assertEqual(indexnow.noindex_reason({**self.good, "title": "財務省の備蓄食品　現在は提供情報の掲載なし"}), "nothing-listed")
        # App Store の記事一覧・ポッドキャストのページ、「公表なし」の題名は外さない（中身のある記事がある）
        self.assertIsNone(indexnow.noindex_reason({**self.good, "sourceUrl": "https://itunes.apple.com/jp/podcast/id1391532381"}))
        self.assertIsNone(indexnow.noindex_reason({**self.good, "title": "Honda RN0の価格は公表なし"}))

    def test_list_shape_and_reason(self):
        slugs = THIN["slugs"]
        self.assertEqual(slugs, sorted(set(slugs)))
        self.assertEqual(indexnow.THIN, frozenset(slugs))
        self.assertEqual(set(slugs), {s for v in THIN["rules"].values() for s in v})
        self.assertEqual(indexnow.noindex_reason({**self.good, "slug": THIN["rules"]["no-anchor"][0]}), "thin")
        # 慎重に: 一度に外すのは少数（オーナー承認のとき 9本。400本を超えるなら規則を見直す）
        self.assertLess(len(slugs), 400)

    def test_search_readers_are_never_listed(self):
        protected = search_protected.protected_slugs(impressions90=search_protected.IMPRESSIONS90)
        self.assertEqual(sorted(set(THIN["slugs"]) & protected), [])

    def test_exempt_skips_dynamic_rules(self):
        slug = "exempt-sample"
        orig = indexnow.THIN_EXEMPT
        try:
            indexnow.THIN_EXEMPT = frozenset({slug})
            rec = {**self.good, "slug": slug, "sourceUrl": "https://apps.apple.com/jp/app/id1"}
            self.assertIsNone(indexnow.noindex_reason(rec))
        finally:
            indexnow.THIN_EXEMPT = orig

    def test_site_reads_the_same_rules(self):
        ts = read("lib/indexing.ts")
        self.assertIn('import thin from "../content/noindex_thin.json";', ts)
        self.assertIn('if (isAppStoreSourced(article)) return "app-notes";', ts)
        self.assertIn('if (isNothingListed(article)) return "nothing-listed";', ts)
        self.assertIn('if (THIN.has(article.slug)) return "thin";', ts)
        rules = json.loads(read("lib/index-rules.json"))
        self.assertEqual(rules["appStoreUrl"]["source"], indexnow.APP_STORE_URL_RE.pattern)
        self.assertEqual(rules["nothingListed"]["source"], indexnow.NOTHING_LISTED_RE.pattern)
        for reason in ("app-notes", "nothing-listed", "thin"):
            self.assertIn(reason, indexnow.NOINDEX_LABELS)


class PlacementTest(unittest.TestCase):
    def test_first_pr_after_first_paragraph(self):
        noir = read("components/noir/NoirArticle.tsx")
        self.assertIn("splitAfterFirstParagraph(body.top)", noir)
        self.assertLess(noir.index("{!coverOnTop && <CoverFigure"), noir.index("html={lead}"))
        self.assertLess(noir.index("html={lead}"), noir.index("{slots.adEarly"))
        self.assertLess(noir.index("{slots.adEarly"), noir.index("html={topRest}"))
        self.assertIn("export function splitAfterFirstParagraph", read("lib/markdown.ts"))

    def test_mobile_pr_cap_on_classic_layout(self):
        page = read("app/articles/[slug]/page.tsx")
        self.assertIn("const showEndRanking = mobilePrCount < 3;", page)
        self.assertIn("{offer && showEndRanking && (", page)
        # ノワールは本文の列の PR が3つまで（変えない）
        self.assertIn("adBlocks.slice(0, 3)", read("components/noir/noirArticlePage.tsx"))

    def test_cover_not_lazy(self):
        self.assertIn('loading={priority ? undefined : "eager"}', read("components/noir/NoirArticle.tsx"))
        self.assertRegex(read("app/articles/[slug]/page.tsx"), r'alt=""\s*loading="eager"')
        self.assertIn('props.loading === "eager"', read("components/Thumb.tsx"))


class ListingTest(unittest.TestCase):
    def test_tag_twins_and_other_company(self):
        twins = read("lib/tag-twins.ts")
        self.assertIn("isListedProduct(slug)", twins)
        self.assertIn("companyPageSlugs(articles).has(slug)", twins)
        self.assertIn("!listingTwinOfTag(tag.slug)", read("lib/sitemap.ts"))
        self.assertIn("company.slug !== OTHER.slug && isListingIndexable(", read("lib/sitemap.ts"))
        self.assertIn('slug === "other" ? { robots: { index: false, follow: true } }', read("app/companies/[company]/view.tsx"))

    def test_tag_minimum_and_company_page_size(self):
        ts = read("lib/indexing.ts")
        self.assertIn("export const MIN_TAG_LIVE = 10;", ts)
        self.assertIn("export const MIN_LISTING_LIVE = 5;", ts)
        self.assertIn("export const COMPANY_PAGE_SIZE = 20;", read("app/companies/[company]/view.tsx"))
        self.assertNotRegex(read("app/companies/[company]/page/[n]/page.tsx"), r"\.length, 100\)")

    def test_events_and_people(self):
        ev = read("lib/events.ts")
        self.assertIn("export const EVENT_INDEX_LEAD_DAYS = 30;", ev)
        self.assertIn("if (eventArticles(event).length > 0) return true;", ev)
        people = read("app/people/[slug]/page.tsx")
        self.assertNotIn('"ProfilePage"', people)
        self.assertIn('"@type": "WebPage"', people)
        self.assertRegex(people, r'about: \{\s*"@type": "Person"')

    def test_keynotes_are_japanese(self):
        data = json.loads(read("content/events.json"))
        english = [(e["slug"], k["title"]) for e in data["events"] for k in e.get("keynotes") or []
                   if not re.search(r"[ぁ-んァ-ン一-龥]", k.get("title") or "")]
        self.assertEqual(english, [])


if __name__ == "__main__":
    unittest.main()
