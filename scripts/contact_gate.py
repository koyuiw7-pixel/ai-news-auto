#!/usr/bin/env python3
"""読者の窓口と出典の URL の機械の点検（2026-12-03 台帳 A83。Google のコア更新の前の点検で見つかった3つのうちの2つ）。

1. 報道向けの窓口を読者の窓口にしない（repair_contacts）
   値上げ・回収・給付など読者が動く記事で、公式の窓口（officialDesk）や本文の「問い合わせ先」が会社の広報部・報道関係者向けの窓口
   （広報室・報道関係者・press@・media relations）になっていたら、読者向けのお知らせのページ（記事の出典の URL）に置きかえ、
   本文の広報の電話番号の文は外す。広報部は報道機関の窓口で、読者の問い合わせ先ではないため（読者には「お客様相談室」か告知のページ）。
2. 出典が一覧のページ（サイトのトップ・お知らせの一覧・消費者庁のリコール情報の検索のページなど）なら直す（index_source_problems）
   同じサイトの個別のページが資料にあればそれに置きかえる。無ければ不合格（個別のページの URL が要る）。
   どの経路の記事も quality.every_path_problems で確かめ、article_style.autofix・depth_fields.apply_fields で直す。

  python3 scripts/contact_gate.py --stats     # 公開中の記事で、報道向けの窓口・一覧のページの出典の数
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
ARTICLES_DIR = ROOT / "content" / "articles"

# 報道向けの窓口の名前（窓口の名前・メールで見る。注意書きの「報道関係者以外の方は」は読者向けなので見ない）
PRESS_NAME_RE = re.compile(
    r"広報(?:部|室|課|担当|グループ|センター|窓口|・IR)|報道(?:関係|機関)|プレス(?:窓口|担当|お問い合わせ|ルーム|センター)|"
    r"メディア(?:窓口|対応|リレーション)|media\s*relations|press\s*(?:office|contact)|IR(?:室|部|担当)", re.I)
PRESS_MAIL_RE = re.compile(r"\b(?:press|pr|media|koho|kouhou|ir)(?:[-_.][a-z]+)?@", re.I)
# 読者の窓口の名前（広報の名前が付いていても、これがあれば読者向け）
CONSUMER_DESK_RE = re.compile(r"お客様|お客さま|消費者|相談室|相談窓口|コールセンター|カスタマー|サポート|専用ダイヤル|受付窓口|問い合わせ窓口|お問い合わせ窓口")
# 本文の「問い合わせ先は広報室です」の文
BODY_ASK_RE = re.compile(r"問い合わせ|問合せ|連絡先|窓口")
PHONE_ONLY_RE = re.compile(r"^(?:電話(?:番号)?|TEL|メール(?:アドレス)?)(?:は|：|:)[^。]{0,40}(?:です)?。?$")


def press_desk(entry: dict) -> bool:
    name = str(entry.get("name") or "")
    if CONSUMER_DESK_RE.search(name):
        return False
    mail = " ".join(str(entry.get(k) or "") for k in ("email", "mail", "contact"))
    return bool(PRESS_NAME_RE.search(name) or PRESS_MAIL_RE.search(mail))


def consumer_action(record: dict) -> bool:
    """読者が動く記事か（暮らしのお金・制度・注意・安全の話か、今日やることがある記事）"""
    if record.get("todaySteps") or record.get("todayActions"):
        return True
    try:
        import your_number  # noqa: PLC0415

        return bool(your_number.topic_kind(str(record.get("title") or ""), str(record.get("lede") or ""),
                                           section=str(record.get("genreSlug") or "")))
    except Exception:  # noqa: BLE001
        return False


# --------------------------------------------------------------------------- #
# 一覧のページ
# --------------------------------------------------------------------------- #
LIST_DIRS = {"news", "press", "topics", "info", "information", "whatsnew", "recall", "release", "releases", "newsrelease",
             "newsroom", "notice", "notices", "oshirase", "list", "search", "ir"}
INDEX_FILE_RE = re.compile(r"^(?:index|top|default|list|search)\.(?:php|html?|aspx?|jsp)$", re.I)


def is_list_page(url: str) -> bool:
    """サイトのトップ・お知らせの一覧・検索のページか（個別の記事・告知のページでないか）"""
    try:
        p = urlparse(str(url or "").strip())
    except ValueError:
        return False
    if p.scheme not in ("http", "https") or not p.netloc:
        return False
    host = p.netloc.lower().removeprefix("www.")
    path = p.path or "/"
    if host == "recall.caa.go.jp":
        # 消費者庁のリコール情報: 個別のページは result/detail.php?rcl=…。それ以外（トップ・検索）は一覧
        return not ("detail.php" in path and "rcl=" in (p.query or ""))
    if p.query:
        return False
    parts = [x for x in path.split("/") if x]
    if parts and INDEX_FILE_RE.match(parts[-1]):
        parts = parts[:-1]
    elif parts and not path.endswith("/"):
        return False  # ファイル名やページ名で終わる＝個別のページ
    if not parts:
        return True  # サイトのトップ
    return len(parts) <= 2 and parts[-1].lower() in LIST_DIRS


def _candidates(record: dict) -> list[str]:
    urls = []
    for key in ("sources", "factSources", "pressSources"):
        for row in record.get(key) or []:
            if isinstance(row, dict):
                urls.append(str(row.get("url") or row.get("sourceUrl") or ""))
    for desk in record.get("officialDesk") or []:
        if isinstance(desk, dict):
            urls += [str(desk.get("source") or ""), str(desk.get("url") or "")]
    return [u for u in urls if u.startswith("http")]


def _host(url: str) -> str:
    return urlparse(url).netloc.lower().removeprefix("www.")


def repair_source(record: dict) -> str | None:
    """出典が一覧のページなら、同じサイトの個別のページ（資料にあるもの）に置きかえる。直した内容（無ければ None）"""
    url = str(record.get("sourceUrl") or "")
    if not is_list_page(url):
        return None
    for cand in _candidates(record):
        if _host(cand) == _host(url) and not is_list_page(cand):
            record["sourceUrl"] = cand
            return f"出典を一覧のページから個別のページにした（{url} → {cand}）"
    return None


def index_source_problems(record: dict) -> list[str]:
    url = str(record.get("sourceUrl") or "")
    if record.get("type") == "roundup" or not is_list_page(url):
        return []
    return [f"出典が一覧のページ（{url[:80]}）。個別の告知・発表のページの URL が要る（台帳 A83）"]


# --------------------------------------------------------------------------- #
# 報道向けの窓口
# --------------------------------------------------------------------------- #
def _notice_name(record: dict) -> str:
    name = re.split(r"（|\(", str(record.get("sourceName") or ""), maxsplit=1)[0].strip()
    return f"{name}（読者向けのお知らせ）" if name else "公式のお知らせ"


def repair_desks(record: dict) -> list[str]:
    desks = record.get("officialDesk")
    if not isinstance(desks, list) or not desks or not consumer_action(record):
        return []
    press = [d for d in desks if isinstance(d, dict) and press_desk(d)]
    if not press:
        return []
    others = [d for d in desks if not (isinstance(d, dict) and press_desk(d))]
    if others:
        record["officialDesk"] = others
        return [f"報道向けの窓口 {len(press)}件を外した（読者の窓口 {len(others)}件を残す）"]
    notice = str(record.get("sourceUrl") or "")
    first = press[0]
    url = str(first.get("url") or "")
    if not url or is_list_page(url):
        url = notice
    if not url or is_list_page(url):
        record.pop("officialDesk", None)
        return ["報道向けの窓口を外した（読者向けのお知らせのページが無い）"]
    entry = {"name": _notice_name(record), "url": url, "source": str(first.get("source") or url)}
    for key in ("howTo",):
        if first.get(key):
            entry[key] = first[key]
    record["officialDesk"] = [entry]
    return [f"報道向けの窓口（{str(first.get('name'))[:30]}）を読者向けのお知らせのページにした"]


def repair_body(record: dict) -> list[str]:
    """本文の「問い合わせ先は〇〇の広報室です。電話番号は…です。」を外す（読者が動く記事だけ。見出しの行は触らない）"""
    if not consumer_action(record) or record.get("writer") == "muse":
        return []  # Muse（人の手の原稿）の本文は変えない（窓口の欄だけ直す）
    changes = []
    for key in ("body", "easy"):
        text = record.get(key)
        if not isinstance(text, str) or not PRESS_NAME_RE.search(text):
            continue
        out_lines = []
        removed = 0
        for line in text.split("\n"):
            if line.lstrip().startswith("#") or line.lstrip().startswith("|") or not PRESS_NAME_RE.search(line):
                out_lines.append(line)
                continue
            sentences = [s for s in re.split(r"(?<=。)", line) if s]
            kept, drop_next = [], False
            for s in sentences:
                bare = s.strip()
                if drop_next and PHONE_ONLY_RE.match(bare):
                    removed += 1
                    drop_next = False
                    continue
                drop_next = False
                if BODY_ASK_RE.search(bare) and PRESS_NAME_RE.search(bare) and not CONSUMER_DESK_RE.search(bare):
                    removed += 1
                    drop_next = True
                    continue
                kept.append(s)
            new = "".join(kept)
            if new.strip() or not line.strip():
                out_lines.append(new)
            elif re.match(r"^\s*(?:[-*+]|\d+[.)])\s", line):
                continue  # 箇条書きの行ごと外す
        if removed:
            record[key] = re.sub(r"\n{3,}", "\n\n", "\n".join(out_lines))
            changes.append(f"{key}: 報道向けの問い合わせ先の文 {removed}文を外した")
    return changes


def repair(record: dict) -> list[str]:
    """直せるものを直す（article_style.autofix・depth_fields.apply_fields から）"""
    changes = repair_desks(record) + repair_body(record)
    if note := repair_source(record):
        changes.append(note)
    return changes


def press_contact_problems(record: dict) -> list[str]:
    if not consumer_action(record):
        return []
    if any(isinstance(d, dict) and press_desk(d) for d in record.get("officialDesk") or []):
        return ["読者の窓口が報道向けの窓口（広報部・報道関係者）。読者向けのお知らせのページか相談窓口にする（台帳 A83）"]
    return []


def problems(record: dict) -> list[str]:
    """どの経路の記事にも当てる不合格（quality.every_path_problems）"""
    return index_source_problems(record) + press_contact_problems(record)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stats", action="store_true")
    args = ap.parse_args()
    if not args.stats:
        ap.print_help()
        return 0
    press = body = index = 0
    for path in sorted(ARTICLES_DIR.glob("*.json")):
        record = json.loads(path.read_text("utf-8"))
        press += bool(press_contact_problems(record))
        index += bool(index_source_problems(record))
        body += bool(repair_body(json.loads(json.dumps(record))))
    print(f"[contact] 報道向けの窓口 {press} 本 / 本文の報道向けの問い合わせ先 {body} 本 / 出典が一覧のページ {index} 本")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
