#!/usr/bin/env python3
"""同じ疑問に答える重複の記事を、いちばん強い1本（代表）にまとめる（2026-11-30 オーナー「逆効果なことは止めて」。一度きりの作業）。

forensic の点検（年金生活者支援給付金・児童手当・ドコモが4本ずつ、Amazon ブラックフライデーの日程が3本）で、同じ公式ページから
角度だけ変えた記事が並び、Google の評価を下げたとみた。まとめ方:
  - 代表は、検索・外からの訪問・Search Console の表示が多く、中身がいちばんそろった記事（一覧 data/merge_duplicates_20261130.json で手で決めた）
  - 重複の記事は代表へ 301（scripts/retire_articles.py の apply。content/retired.json の redirect。cloudflare/worker.ts が返す）。
    検索に表示があった記事（content/search_protected.json ほか。台帳 A46）と、転送先の名前の照合（search_protected.redirect_ok）に
    通らない記事は、消さずに canonical を代表へ向けて noindex（duplicateOf。lib/indexing.ts）にする
  - オーナーが決めた「質問ごとの答えのページ」（docs/owner_rules.md の持ち主と役割のページ）と、検索に出す短い記事の承認の一覧は、まとめない
  - 重複の記事にしかない事実は、代表と同じ公式ページを出典にした章だけ、代表の本文に1章ずつ足す（品質の門で新しい不合格が増えたら足さない）。
    代表が手でだけ直す記事（Muse・editorial。台帳 A59）や持ち主のページなら足さない（表を写さない）。
    足したときだけ更新日時を進める（scripts/updated_at.py の touch_updated・kind facts）。まとめただけでは dateModified を動かさない
  - 公開から14日を超えて離れた記事どうしはまとめない
索引の凍結（scripts/index_freeze.py）の外の、オーナー承認の一度きりの作業。

  python3 scripts/merge_duplicates.py                 # 何をするかを表示するだけ
  python3 scripts/merge_duplicates.py --apply         # まとめる
"""
from __future__ import annotations

import argparse
import copy
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

ARTICLES = ROOT / "content" / "articles"
SPEC = ROOT / "data" / "merge_duplicates_20261130.json"
JST = timezone(timedelta(hours=9))
WINDOW = timedelta(days=14)
MAX_SECTIONS_PER_KEEPER = 3
# 足さない章（どの記事にもある型の章・元の記事への案内）
GENERIC_HEADING = re.compile(r"まとめ|よくある|関連|出典|公式|問い合わせ|窓口|今日|すぐ|サイソクの見方|まだ分からない|わからない|分からない|"
                             r"元の記事|全体|注意|ポイント|確かめ方|判断の目安|いま分かって|発表の内容|時点|確認したい")
NUM_RE = re.compile(r"\d[\d,，.．]*(?:円|万|億|件|台|個|人|名|日|月|年|時|分|%|％|倍|ポイント|歳|回|口座|GB)?")
INSERT_BEFORE = re.compile(r"^## (?:サイソクの見方|問い合わせ|出典|公式|関連|まとめ|まだ分からない)", re.M)


def load(slug: str) -> dict | None:
    path = ARTICLES / f"{slug}.json"
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None


def when(record: dict) -> datetime | None:
    for key in ("generatedAt", "publishedAt"):
        try:
            value = datetime.fromisoformat(str(record.get(key)).replace("Z", "+00:00"))
            return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            continue
    return None


def sections(body: str) -> list[tuple[str, str]]:
    """[(見出し, 章の全文)]。最初の見出しより前（リード）は含めない"""
    parts = re.split(r"(?m)^(?=## )", body or "")
    out = []
    for part in parts:
        if part.startswith("## "):
            heading = part.split("\n", 1)[0][3:].strip()
            out.append((heading, part.rstrip() + "\n"))
    return out


def numbers(text: str) -> set[str]:
    return {re.sub(r"[,，]", "", m.group(0)) for m in NUM_RE.finditer(text or "") if len(re.sub(r"\D", "", m.group(0))) >= 2}


def unique_section(dup: dict, keeper: dict, used: list[str]) -> tuple[str, str] | None:
    """代表に無い事実（数字）がいちばん多い、同じ出典の章（無ければ None）"""
    import dedupe  # noqa: PLC0415

    if not (dedupe.record_urls(dup) & dedupe.record_urls(keeper)):
        return None
    have = numbers(str(keeper.get("body") or "") + " " + " ".join(used))
    heads = [dedupe.bigrams(h) for h, _ in sections(str(keeper.get("body") or ""))]
    # 先にほかの重複の記事から足すと決めた章と同じ話の章は足さない（同じ計算式を2回並べない）
    picked = [dedupe.bigrams(t.split("\n", 1)[0]) for t in used]
    best = None
    for heading, text in sections(str(dup.get("body") or "")):
        if GENERIC_HEADING.search(heading):
            continue
        if any(dedupe.jaccard(dedupe.bigrams(heading), h) >= 0.5 for h in heads):
            continue
        if any(dedupe.jaccard(dedupe.bigrams("## " + heading), h) >= 0.3 for h in picked):
            continue
        found = numbers(text)
        new = found - have
        # 新しい数字が2つ以上で、章の数字の3分の1以上が代表に無いものだけ（同じ計算式・同じ表の言い換えは足さない）
        if len(new) >= 2 and len(new) * 3 >= len(found) and (best is None or len(new) > best[0]):
            best = (len(new), heading, text)
    if not best:
        return None
    text = best[2]
    # 元の記事・代表への案内のリンクは外す（代表の本文に入るので）
    text = re.sub(r"\[([^\]]+)\]\(/articles/[a-z0-9-]+\)", r"\1", text)
    return best[1], text


def insert_section(body: str, text: str) -> str:
    m = INSERT_BEFORE.search(body)
    if m:
        return body[: m.start()] + text.rstrip() + "\n\n" + body[m.start():]
    return body.rstrip() + "\n\n" + text.rstrip() + "\n"


def owner_designated() -> dict[str, str]:
    """まとめないページ {slug: 理由}。オーナーが決めた「質問ごとの答えのページ」（docs/owner_rules.md。持ち主と役割のページ）と、
    検索に出す短い記事として承認した一覧（content/noindex_short_exempt.json）"""
    out: dict[str, str] = {}
    try:
        ledger = (ROOT / "docs" / "owner_rules.md").read_text("utf-8")
        part = ledger.split("## 質問ごとの答えのページ", 1)[1].split("\n## ", 1)[0]
        for slug in re.findall(r"`/articles/([a-z0-9-]+)`", part):
            out[slug] = "オーナーが決めた質問ごとの答えのページ（docs/owner_rules.md）"
    except (OSError, IndexError):
        pass
    try:
        # お金のページの行き先・記事の組（lib/money-pages.ts）
        money = (ROOT / "lib" / "money-pages.ts").read_text("utf-8")
        named = re.findall(r"/articles/([a-z0-9-]+)", money)
        for group in re.findall(r"articles:\s*\[([^\]]*)\]", money):
            named += re.findall(r'"([a-z0-9-]+)"', group)
        for slug in named:
            out.setdefault(slug, "お金のページの行き先にしている記事（lib/money-pages.ts）")
    except OSError:
        pass
    try:
        for slug in json.loads((ROOT / "content" / "noindex_short_exempt.json").read_text("utf-8")).get("slugs") or []:
            out.setdefault(slug, "検索に出す短い記事としてオーナーが承認した記事（noindex_short_exempt.json）")
    except (OSError, ValueError):
        pass
    return out


def hand_edited(record: dict) -> bool:
    """手でだけ直す記事（Muse の記事・editorial。台帳 A59）。自動で章を足さない"""
    return record.get("writer") == "muse" or record.get("refreshMode") == "editorial"


def plan(spec: dict) -> dict:
    import search_protected  # noqa: PLC0415

    protected = search_protected.protected_slugs()
    owner = owner_designated()
    out = {"redirect": {}, "canonical": {}, "skipped": [], "sections": {}}
    for keeper_slug, dups in spec["clusters"].items():
        keeper = load(keeper_slug)
        if not keeper:
            out["skipped"].append((keeper_slug, "代表の記事が無い"))
            continue
        keeper_when = when(keeper)
        used: list[str] = []
        for slug in dups:
            dup = load(slug)
            if not dup:
                out["skipped"].append((slug, "記事が無い（取り下げ済み）"))
                continue
            if slug in owner:
                out["skipped"].append((slug, owner[slug]))
                continue
            dup_when = when(dup)
            if not keeper_when or not dup_when or abs(keeper_when - dup_when) > WINDOW:
                out["skipped"].append((slug, f"代表 {keeper_slug} と公開が14日を超えて離れている"))
                continue
            if (keeper_slug not in owner and not hand_edited(keeper)
                    and len(out["sections"].get(keeper_slug, [])) < MAX_SECTIONS_PER_KEEPER
                    and (sec := unique_section(dup, keeper, used))):
                out["sections"].setdefault(keeper_slug, []).append({"from": slug, "heading": sec[0], "text": sec[1]})
                used.append(sec[1])
            ok, missing = search_protected.redirect_ok(str(dup.get("title") or ""), keeper, search_protected.query_of(slug))
            if slug in protected:
                out["canonical"][slug] = (keeper_slug, "検索に表示があった記事（消さずに canonical を代表へ）")
            elif not ok:
                out["canonical"][slug] = (keeper_slug, f"転送先に名前が無い（{'・'.join(missing)}）ので canonical を代表へ")
            else:
                out["redirect"][slug] = keeper_slug
    return out


def apply_sections(result: dict, now: datetime) -> list[str]:
    import quality  # noqa: PLC0415
    import updated_at  # noqa: PLC0415

    done = []
    for keeper_slug, rows in result["sections"].items():
        path = ARTICLES / f"{keeper_slug}.json"
        before = json.loads(path.read_text("utf-8"))
        after = copy.deepcopy(before)
        added = []
        for row in rows:
            trial = copy.deepcopy(after)
            trial["body"] = insert_section(str(trial.get("body") or ""), row["text"])
            if problems := quality.added_problems(after, trial):
                print(f"[merge] {keeper_slug}: 「{row['heading']}」は門に落ちたので足さない（{problems[0][:80]}）")
                continue
            after = trial
            added.append(row)
        if not added:
            continue
        stamp = now.isoformat(timespec="seconds")
        after["mergedFrom"] = [*(after.get("mergedFrom") or []),
                               *({"slug": r["from"], "heading": r["heading"], "at": stamp} for r in added)]
        updated_at.touch_updated(after, "facts", at=stamp,
                                 title="同じ話題の記事の内容（" + "・".join(f"「{r['heading']}」" for r in added) + "）をこの記事にまとめました",
                                 source_url=str(after.get("sourceUrl") or "") if str(after.get("sourceUrl") or "").startswith("https://") else "",
                                 source_name=str(after.get("sourceName") or ""))
        path.write_text(json.dumps(after, ensure_ascii=False, indent=2) + "\n", "utf-8")
        done.append(f"{keeper_slug}: " + " / ".join(f"{r['heading']}（{r['from']}）" for r in added))
    return done


def apply_canonical(result: dict) -> int:
    n = 0
    for slug, (keeper_slug, _why) in result["canonical"].items():
        path = ARTICLES / f"{slug}.json"
        data = json.loads(path.read_text("utf-8"))
        if data.get("duplicateOf") == keeper_slug:
            continue
        data["duplicateOf"] = keeper_slug
        # duplicateReason は付けない（手で付けた印。scripts/story.py の付け直しで外れない）
        data.pop("duplicateReason", None)
        data["mergedInto"] = keeper_slug
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
        n += 1
    return n


def clear_keeper_marks(spec: dict) -> list[str]:
    """代表の記事に重複の印（duplicateOf）が残っていたら外す（canonical が互いを向かないように）"""
    out = []
    for keeper_slug in spec["clusters"]:
        path = ARTICLES / f"{keeper_slug}.json"
        data = load(keeper_slug)
        if data and data.get("duplicateOf"):
            out.append(f"{keeper_slug}（前の印 {data['duplicateOf']}）")
            data.pop("duplicateOf", None)
            data.pop("duplicateReason", None)
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return out


def repoint_duplicates(redirects: dict[str, str]) -> int:
    """301 にした記事を canonical の先（duplicateOf）にしていた記事を、その代表へ付け替える（canonical が 301 を向かないように）"""
    n = 0
    for path in sorted(ARTICLES.glob("*.json")):
        data = json.loads(path.read_text("utf-8"))
        target = data.get("duplicateOf")
        if target in redirects and redirects[target] != data.get("slug"):
            data["duplicateOf"] = redirects[target]
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
            n += 1
    return n


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--spec", type=Path, default=SPEC)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    spec = json.loads(args.spec.read_text("utf-8"))
    result = plan(spec)
    print(f"[merge] 代表 {len(spec['clusters'])} 本・301 {len(result['redirect'])} 本・canonical {len(result['canonical'])} 本・"
          f"見送り {len(result['skipped'])} 本・足す章 {sum(len(v) for v in result['sections'].values())}")
    for slug, keeper in sorted(result["redirect"].items()):
        print(f"  301 {slug} → {keeper}")
    for slug, (keeper, why) in sorted(result["canonical"].items()):
        print(f"  canonical {slug} → {keeper}（{why}）")
    for slug, why in result["skipped"]:
        print(f"  見送り {slug}: {why}")
    for keeper, rows in result["sections"].items():
        for r in rows:
            print(f"  章を足す {keeper} ←「{r['heading']}」（{r['from']}）")
    if not args.apply:
        return 0
    now = datetime.now(JST)
    print("[merge] 代表の印を外す: " + (", ".join(clear_keeper_marks(spec)) or "なし"))
    for line in apply_sections(result, now):
        print(f"[merge] 章を足した: {line}")
    print(f"[merge] canonical を付けた: {apply_canonical(result)} 本")
    import retire_articles  # noqa: PLC0415

    retired = {}
    for slug, keeper in result["redirect"].items():
        dup = load(slug) or {}
        entry = {"reason": "duplicate", "redirect": keeper, "title": dup.get("title", ""), "channel": dup.get("channelSlug", ""),
                 "note": "同じ疑問に答える重複の記事。代表の記事へ 301 でまとめた（2026-11-30 オーナー「逆効果なことは止めて」・scripts/merge_duplicates.py）"}
        if dup.get("sourceUrl"):
            entry["sourceUrl"] = dup["sourceUrl"]
        # 同じ出典から作り直さない、は代表が受け持つので、出典は止めない（続報は代表に足す）
        entry["blockSource"] = False
        retired[slug] = entry
    if retired:
        stats = retire_articles.apply(retired, datetime.now(timezone.utc))
        again = retire_articles.apply({}, datetime.now(timezone.utc))
        stats["second_pass"] = again["articles_rewritten"] + again["data_rewritten"]
        print(f"[merge] 301 にした: {json.dumps(stats, ensure_ascii=False)}")
        print(f"[merge] 重複の印の付け替え: {repoint_duplicates(result['redirect'])} 本")
        store = json.loads((ROOT / "content" / "retired.json").read_text("utf-8"))["articles"]
        lost = [s for s in retired if not store.get(s, {}).get("redirect")]
        if lost:
            print(f"[merge] 注意: 転送先が外れて 410 になった: {', '.join(lost)}")
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
