#!/usr/bin/env python3
"""中身の変わらない「更新日時だけの更新」を見つける・戻す（2026-12-03 台帳 A81。Google: 中身を大きく変えずに日付だけ変えない）。

記事の updatedAt（構造化データの dateModified・サイトマップの lastmod）を進めてよいのは、題名・要約・本文・事実の欄
（CONTENT_FIELDS）が変わったときだけ。「予定の◯日を過ぎました。…変更や延期の案内はありません」のような確認のメモは
更新履歴に残してよいが、更新日時は動かさない（scripts/updated_at.py の kind="check"）。

  python3 scripts/date_only_check.py                    # 記事ぜんぶを点検（確認のメモで更新日時が進んでいる記事）。あれば終了コード 1
  python3 scripts/date_only_check.py --diff HEAD        # HEAD から作業ツリーまでに、中身が変わらず updatedAt だけ変わった記事
  python3 scripts/date_only_check.py --diff HEAD --fix  # その updatedAt を元に戻す（ワークフローのコミットの前に使う）
  python3 scripts/date_only_check.py --history 14       # 直近14日のコミットで updatedAt が変わった回数と、そのうち中身の変わらない回数
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import updated_at  # noqa: E402

ARTICLES = "content/articles"
# 変わったら更新日時を進めてよい欄（題名・要約・本文・事実の欄）。かんたん版・SEO の題名・SNS の文・画像は入れない
CONTENT_FIELDS = (
    "title", "lede", "description", "summaryLine", "body", "highlights", "timetable", "faq", "insight", "officialDesk",
    "todaySteps", "todayActions", "cause", "worries", "decisionGuide", "figures", "charts", "yourNumber", "factSources",
    "rivals", "keyFigure", "pricingCompare",
)


def content_of(record: dict | None) -> dict:
    record = record or {}
    return {key: record.get(key) for key in CONTENT_FIELDS}


def date_only(old: dict | None, new: dict | None) -> bool:
    """updatedAt が変わったのに、題名・要約・本文・事実の欄が変わっていないか"""
    if not old or not new:
        return False
    return old.get("updatedAt") != new.get("updatedAt") and content_of(old) == content_of(new)


def scan_problems(record: dict) -> list[str]:
    """記事ひとつの点検: 確認のメモの日時で updatedAt が進んでいる・「変わっていない」の決まり文句が事実の種類で残っている"""
    out = []
    updates = record.get("updates") or []
    notes = [u for u in updates if updated_at.is_note_only(u)]
    for u in notes:
        if u.get("kind") not in updated_at.NOTE_KINDS:
            out.append(f"確認のメモが kind={u.get('kind')} で残っている（{str(u.get('title'))[:40]}）")
    at = record.get("updatedAt")
    if at and any(u.get("at") == at for u in notes) and not any(u.get("at") == at for u in updates if not updated_at.is_note_only(u)):
        out.append(f"更新日時 {at} が確認のメモの日時（中身は変わっていない）")
    return out


def scan(folder: Path) -> dict[str, list[str]]:
    found = {}
    for path in sorted(folder.glob("*.json")):
        try:
            record = json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            continue
        if problems := scan_problems(record):
            found[path.stem] = problems
    return found


def _git(*args: str) -> str:
    return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, check=False).stdout


def _blob(rev: str, path: str) -> dict | None:
    out = subprocess.run(["git", "-C", str(ROOT), "show", f"{rev}:{path}"], capture_output=True, check=False)
    if out.returncode != 0:
        return None
    try:
        return json.loads(out.stdout.decode("utf-8"))
    except ValueError:
        return None


def diff(rev: str, fix: bool) -> list[str]:
    names = [n for n in _git("diff", "--name-only", rev, "--", ARTICLES).splitlines() if n.endswith(".json")]
    bad = []
    for name in names:
        path = ROOT / name
        if not path.exists():
            continue
        new = json.loads(path.read_text("utf-8"))
        old = _blob(rev, name)
        if not date_only(old, new):
            continue
        bad.append(Path(name).stem)
        if fix:
            if old.get("updatedAt"):
                new["updatedAt"] = old["updatedAt"]
            else:
                new.pop("updatedAt", None)
            path.write_text(json.dumps(new, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return bad


def history(days: int) -> tuple[int, int, list[str]]:
    """直近 days 日のコミットで updatedAt が変わった回数と、そのうち中身が変わらなかった回数"""
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    commits = _git("log", f"--since={since}", "--format=%H", "HEAD", "--", ARTICLES).split()
    changed = same = 0
    examples = []
    for commit in commits:
        names = [n for n in _git("diff-tree", "--no-commit-id", "-r", "--name-only", f"{commit}^", commit, "--", ARTICLES).splitlines()
                 if n.endswith(".json")]
        for name in names:
            old, new = _blob(f"{commit}^", name), _blob(commit, name)
            if not old or not new or old.get("updatedAt") == new.get("updatedAt"):
                continue
            changed += 1
            if content_of(old) == content_of(new):
                same += 1
                if len(examples) < 5:
                    examples.append(f"{commit[:9]} {Path(name).stem}")
    return changed, same, examples


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--diff", metavar="REV")
    ap.add_argument("--fix", action="store_true")
    ap.add_argument("--history", type=int, metavar="DAYS")
    args = ap.parse_args()
    if args.history:
        changed, same, examples = history(args.history)
        print(f"[date-only] 直近{args.history}日: updatedAt が変わった {changed} 回のうち、中身が変わらなかった {same} 回")
        for line in examples:
            print(f"  {line}")
        return 0
    if args.diff:
        bad = diff(args.diff, args.fix)
        print(f"[date-only] 中身が変わらず更新日時だけ変わった記事: {len(bad)} 本{'（元に戻した）' if args.fix and bad else ''}")
        for slug in bad[:20]:
            print(f"  {slug}")
        return 0 if (args.fix or not bad) else 1
    found = scan(ROOT / ARTICLES)
    print(f"[date-only] 確認のメモで更新日時が進んでいる記事: {len(found)} 本")
    for slug, problems in list(found.items())[:20]:
        print(f"  {slug}: {problems[0]}")
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
