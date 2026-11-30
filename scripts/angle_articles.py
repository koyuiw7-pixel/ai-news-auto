"""
大きなニュースを、別の角度（別の疑問・別の読者）から記事にする。

同じ内容の言い換えは重複と見なされるので、角度ごとに「答える疑問」と「読者」を変え、
使う事実は公式の発表（と、うちの過去記事）だけに限る。元の記事へのリンクも必ず入れる。

使い方:
  .venv/bin/python scripts/angle_articles.py --base <元記事slug> --source <URL> [--source <URL>...] --angle "見出しの方向|狙う疑問|読者" ...
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import archive  # noqa: E402
import feeds  # noqa: E402
import llm  # noqa: E402
import main as m  # noqa: E402
import deep_dive  # noqa: E402
import quality  # noqa: E402
import web_articles as w  # noqa: E402
from genres import AI  # noqa: E402

ANGLE_NOTE = """
# 今回の記事の角度（必ず守る）
すでに当サイトには、この発表全体を解説した記事「{base_title}」（/articles/{base_slug}）があります。
今回はそれとは別に、次の角度だけに絞った記事を書いてください。全体の解説を繰り返さないこと。
- 記事の方向: {direction}
- この記事が答える疑問: {question}
- 想定する読者: {reader}
- title と seo_title は、この疑問がそのまま検索されたときに見つかる言い方にする（元記事と同じ題名にしない）。
- 本文の冒頭近くで、全体の解説は元記事へ、と一文で案内し、[{base_title}](/articles/{base_slug}) へリンクする。
- 使う事実は、下の一次情報と、渡された過去記事の内容だけ。書かれていないことは「公式発表には記載がありません」と書く。
"""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--source", action="append", required=True)
    parser.add_argument("--angle", action="append", required=True, help="方向|疑問|読者")
    parser.add_argument("--tier", default="quality")
    parser.add_argument("--allow-same-source", action="store_true",
                        help="同じ公式の出典の記事が直近14日にあっても作る（手で確かめたときだけ。scripts/dedupe.py SAME_SOURCE_DAYS）")
    args = parser.parse_args()
    llm._load_env_local()  # noqa: SLF001

    base = json.loads((m.ARTICLES_DIR / f"{args.base}.json").read_text("utf-8"))
    # 2026-11-30 オーナー: 同じ公式の出典ページの記事が直近14日にあれば、別の角度の記事を足さない（元の記事に足す。deep_dive と同じ門）
    import dedupe  # noqa: PLC0415

    if not args.allow_same_source and (hit := dedupe.recent_same_source(list(args.source[:1]) + sorted(dedupe.record_urls(base)))):
        print(f"[skip] 同じ公式の出典の記事（{hit}）が直近{dedupe.SAME_SOURCE_DAYS}日にあるので、角度の記事は作りません（元の記事に足してください）")
        return 0
    pages = []
    for url in args.source:
        page = feeds.fetch_article_text(url)
        pages.append((url, page))
        print(f"[source] {url} {len(page['text'])}字")
    text = "\n\n".join(f"【出典: {p['title'] or url}（{url}）】\n{p['text']}" for url, p in pages)

    arch = archive.Archive()
    related = [r for r in arch.related(base["title"], text[:3000], genre_slug="ai") if r["slug"] != args.base]
    base_row = {"slug": args.base, "title": base["title"]}
    context = archive.prompt_block(related)

    for spec in args.angle:
        direction, question, reader = (spec.split("|") + ["", "", ""])[:3]
        # 同じ元記事に同じ役割（今日やること・対象の確かめ方など）のページを2本作らない（SEO A17。deep_dive と同じ門）
        role = deep_dive.query_role(f"{direction} {question}")
        if why := deep_dive.sibling_problem("", role, base, deep_dive.all_articles()):
            print(f"[skip] {direction[:30]}: {why}")
            continue
        item = {
            "id": f"angle-{args.base}-{abs(hash(spec)) % 10**8}",
            "url": pages[0][0],
            "title": pages[0][1]["title"] or base["videoTitle"],
            "source_name": base.get("sourceName") or base["channel"],
            "source_slug": base.get("channelSlug") or "openai-news",
            "published_at": datetime.fromisoformat(base["publishedAt"]),
            "image": base.get("thumbnail"),
            "newsType": "explainer",  # 別の切り口の解説（scripts/news_types.py の型）
        }
        voice_key, voice_text = m.pick_voice()
        system = f"{m.SYSTEM_INSTRUCTION_BASE}\n\n{AI.persona}\n\n{w.WEB_SOURCE_NOTE}\n\n## 今回の語り口\n{voice_text}"
        note = ANGLE_NOTE.format(base_title=base["title"], base_slug=args.base, direction=direction, question=question, reader=reader)
        prompt = w.build_prompt(item, text, context + note)
        problems: list[str] = []
        for attempt in (1, 2):
            full = prompt + (quality.feedback_block(problems) if problems else "")
            data, model_name = llm.generate_json(system, full, w.WEB_SCHEMA, temperature=0.6, max_output_tokens=32768, tier=args.tier)
            record = w.build_web_record(item, data, {"image": base.get("thumbnail")}, model_name, voice_key)
            record = w.attach_related(record, data, related + [base_row])
            # 元記事へのリンクは必ず残す
            record["relatedSlugs"] = list(dict.fromkeys([args.base] + record.get("relatedSlugs", [])))
            # 意図して角度を変えた解説（scripts/story.py が重複にしない。ニュース用サイトマップには載せない）
            record["angleOf"] = args.base
            # 記事の8つの基準（scripts/quality_bar.py）: 足りない点を1回だけ手直しし、下の事実確認を通す
            w.quality_bar.ensure(record, text, archive.check_block(related), log=print)
            verdict = quality.evaluate(record, text, "ai", archive.check_block(related))
            print(f"[gate] {direction[:20]} 試行{attempt} accepted={verdict.get('ok')} score={verdict.get('score')} {verdict.get('problems', [])[:2]}")
            if verdict.get("soft"):
                # 読みやすさだけ基準外: 文を分ける書き直しを1回。だめでも元の原稿で受理する
                polished, info = quality.polish(record, text, "ai", archive.check_block(related))
                print(f"[read] {verdict.get('readability')} → {info.get('readability') if polished else info}")
                if polished is not None:
                    record, verdict = polished, info
            blocked = w.publish_blocked(record)  # 検索に出せない記事は公開しない（公開前の門）
            if blocked:
                verdict = {"ok": False, "problems": [f"公開前の門: {w.indexnow.PUBLISH_FEEDBACK[blocked]}"]}
            if (verdict.get("ok") or verdict.get("soft")) and (hold := w.quality_bar.hold_reason(record, verdict=verdict)):
                print(f"[bar] 出さない: {hold}")
                break
            if verdict.get("ok") or verdict.get("soft"):
                if why := deep_dive.sibling_problem(record.get("title") or "", role, base, deep_dive.all_articles()):
                    print(f"[skip] {record.get('title')}: {why}")
                    break
                record["qualityScore"] = verdict.get("score")
                if role:
                    record["queryRole"] = role
                path = m.write_article(record)
                print(f"[OK] {path.name} {record['title']} / {record['seoTitle']} / {len(record['body'])}字 読みやすさ={verdict.get('readability')}")
                break
            problems = verdict.get("problems", [])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
