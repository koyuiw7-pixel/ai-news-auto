#!/usr/bin/env python3
"""読者の手がかりが無い薄い記事を検索から外す一覧（content/noindex_thin.json）を作り直す。

2026-12-03 オーナー承認「OK、全部今すぐやって」（12月のコアアップデートの前の Google の基準の点検）。
記事は消さない。公開したまま・一覧や内部リンクからは読める。検索に出さない（robots noindex・サイトマップ・
ニュース用サイトマップ・IndexNow・サイト内検索から外れる）だけ。広告は今までどおり出す。
元に戻すときは slug を一覧から消すだけ（または記事 JSON に "indexable": true）。

一覧に入れる記事（今は検索に出している記事のうち、どれか）:
  no-anchor        … 次の3つがどれも無い記事
                     ① 公式の出典の URL（官公庁・自治体 *.go.jp・*.lg.jp・日本銀行などと、会社・団体の自社サイトの発表のページ。
                        scripts/images.py の official_host・own_site_source と同じ判定）
                     ② 読者にとっての具体的な日付（期限・開始・受付・発売などの言葉のそばの「12月25日」「2026年1月」など）
                     ③ 窓口・手続きの道筋（公式窓口の欄 officialDesk・手順の欄 todaySteps、本文の「窓口・問い合わせ・申請・手続き」など）
  app-notes        … アプリストアのページ（App Store・Google Play）の更新内容の書き直し（noindex の理由 app-notes と同じ。新しい記事は自動で外れる）
  nothing-listed   … 題名が「掲載なし」の、まだ何も載っていないことを伝えるだけの記事（noindex の理由 nothing-listed と同じ）
入れない記事（読まれている・使われている記事は外さない。scripts/prune_noindex.py と同じ守り）:
  - Search Console の表示・クリックがあった記事（content/search_protected.json・search_positions.json・search_impressions90.json・
    noindex_short_exempt.json）
  - サイトが目立つ所からリンクしているお金のページ（prune_noindex.LINK_SOURCES に slug が書いてある記事）
  - まとめ（type: roundup）・比較や選び方の記事（kind あり）・手で検索の扱いを決めた記事（indexable）
  - 既にほかの理由で検索に出していない記事
app-notes・nothing-listed に当たるが上の守りで外さない記事は "exempt" に書く（サイトと IndexNow が読む）。

  python3 scripts/thin_noindex.py                   # 数と例だけ表示
  python3 scripts/thin_noindex.py --write --override-freeze   # content/noindex_thin.json を書く（12/28 までの索引の凍結中は --override-freeze が要る）
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.parse
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

ARTICLES = ROOT / "content" / "articles"
OUT = ROOT / "content" / "noindex_thin.json"
JST = timezone(timedelta(hours=9))

URL_RE = re.compile(r"https?://[^\s)\]<>」』）]+")
DATE_RE = re.compile(r"\d{1,2}月\d{1,2}日|\d{4}年\d{1,2}月|\d{4}[/-]\d{1,2}[/-]\d{1,2}|令和\d+年")
DEADLINE_RE = re.compile(r"期限|締め?切|まで|から|開始|受付|申し?込|施行|適用|発売|提供開始")
CONTACT_RE = re.compile(r"窓口|問い?合わ?せ|電話|コールセンター|相談|申請|申し?込|手続き|届け?出|公式サイト|公式ページ|サポートページ|ダウンロード")
DEPTH_KEYS = ("officialDesk", "factSources", "insight", "todaySteps", "sources", "museSources", "worries", "decisionGuide")


def _host(url: str) -> str:
    return urllib.parse.urlsplit(url or "").netloc.lower().split(":")[0].removeprefix("www.")


def urls_of(record: dict) -> list[str]:
    out = [record.get("sourceUrl"), record.get("officialSourceUrl")]
    for key in DEPTH_KEYS:
        value = record.get(key)
        rows = value if isinstance(value, list) else [value] if isinstance(value, dict) else []
        for row in rows:
            if isinstance(row, dict):
                out += [row.get("url"), row.get("source")]
            elif isinstance(row, str):
                out.append(row)
    cause = record.get("cause")
    if isinstance(cause, dict):
        out.append(cause.get("source"))
    out += URL_RE.findall(str(record.get("body") or ""))
    return [u for u in out if isinstance(u, str) and u.startswith("http")]


def has_official(record: dict) -> bool:
    import images  # noqa: PLC0415

    for url in urls_of(record):
        if images.official_host(_host(url)):
            return True
        probe = {"sourceUrl": url, "channelSlug": record.get("channelSlug"), "title": record.get("title"),
                 "channel": record.get("channel"), "sourceName": record.get("sourceName")}
        if images.own_site_source(probe):
            return True
    return False


def has_reader_date(record: dict) -> bool:
    text = " ".join([str(record.get("lede") or ""), str(record.get("body") or ""), " ".join(map(str, record.get("todayActions") or []))])
    for m in DATE_RE.finditer(text):
        if DEADLINE_RE.search(text[max(0, m.start() - 20):m.end() + 20]):
            return True
    return False


def has_route(record: dict) -> bool:
    if any(isinstance(x, dict) and (x.get("url") or x.get("phone")) for x in record.get("officialDesk") or []):
        return True
    if record.get("todaySteps"):
        return True
    return bool(CONTACT_RE.search(f"{record.get('body') or ''}{record.get('lede') or ''}"))


def rule_of(record: dict) -> str | None:
    import indexnow  # noqa: PLC0415

    if indexnow.app_store_source(record):
        return "app-notes"
    if indexnow.nothing_listed(record):
        return "nothing-listed"
    if not (has_official(record) or has_reader_date(record) or has_route(record)):
        return "no-anchor"
    return None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--override-freeze", action="store_true", help="2026-12-28 までの索引の凍結（scripts/index_freeze.py）を手で外す")
    args = parser.parse_args()
    if args.write:
        import index_freeze  # noqa: PLC0415

        if not index_freeze.allow("thin_noindex --write", "index", override=args.override_freeze):
            return 0

    import indexnow  # noqa: PLC0415
    from prune_noindex import KEEP, linked_text, search_signal_slugs  # noqa: PLC0415

    signals = search_signal_slugs()
    links = linked_text()
    records = []
    for path in sorted(ARTICLES.glob("*.json")):
        try:
            records.append(json.loads(path.read_text("utf-8")))
        except (OSError, ValueError):
            continue
    dups = indexnow.duplicate_slugs(records)
    rows: dict[str, list[dict]] = defaultdict(list)
    exempt: list[str] = []
    kept: dict[str, list[str]] = defaultdict(list)
    for record in records:
        slug = record.get("slug") or ""
        if not slug or record.get("type") == "roundup" or record.get("kind") or isinstance(record.get("indexable"), bool):
            continue
        rule = rule_of(record)
        if rule is None:
            continue
        protected = slug in signals or slug in KEEP or re.search(rf"(?<![a-z0-9-]){re.escape(slug)}(?![a-z0-9-])", links)
        if protected:
            kept[rule].append(slug)
            if rule in ("app-notes", "nothing-listed"):
                exempt.append(slug)
            continue
        # 既にほかの理由で検索に出していない記事は一覧に入れない（理由を重ねない）
        other = indexnow.noindex_reason(record, dups)
        if other is not None and other not in ("app-notes", "nothing-listed", "thin"):
            continue
        rows[rule].append({"slug": slug, "title": record.get("title") or ""})

    total = sum(len(v) for v in rows.values())
    print(f"一覧に入れる {total} 本（守ったので入れない {sum(len(v) for v in kept.values())} 本）")
    for rule, items in rows.items():
        print(f"== {rule}: {len(items)} 本")
        for item in items[:10]:
            print(f"   {item['slug']}  {item['title'][:50]}")
    for rule, items in kept.items():
        print(f"-- 守った（{rule}）: {', '.join(items[:10])}")
    if not args.write:
        return 0
    data = {
        "_note": ("2026-12-03 オーナー承認「OK、全部今すぐやって」（Google の基準の点検）。読者の手がかり（公式の出典・具体的な日付・窓口や手続き）が"
                  "どれも無い記事などを、記事は消さず公開したまま検索に出さない（robots noindex・サイトマップ・ニュース用サイトマップ・IndexNow から外す）。"
                  "広告は出す。作り直しは scripts/thin_noindex.py --write。元に戻すときは slug を消すだけ。読む所: lib/indexing.ts（noindexReason の thin）・"
                  "scripts/indexnow.py（noindex_reason）。exempt は app-notes・nothing-listed の規則から外す記事（検索に表示があった記事など）"),
        "decidedAt": datetime.now(JST).isoformat(timespec="seconds"),
        "criteria": "no-anchor・app-notes・nothing-listed（scripts/thin_noindex.py の説明）。Search Console の表示がある記事・目立つ所からリンクしたお金のページ・まとめ・比較は入れない",
        "rules": {rule: sorted(r["slug"] for r in items) for rule, items in sorted(rows.items())},
        "slugs": sorted(r["slug"] for items in rows.values() for r in items),
        "exempt": sorted(set(exempt)),
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"書きました: {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
