#!/usr/bin/env python3
"""Zero-token change detector for the shared Planknot board.

Checks three local sources since the last committed check:
1. Task `--source` markdown records modified after the task's `updatedAt`.
2. Codex sessions (via `ai_sessions.scan_codex`, reading `state_5.sqlite` + `thread_history_1.sqlite`).
3. Antigravity sessions (via `ai_sessions.scan_antigravity`, reading `transcript.jsonl`).

Never calls an AI and never writes tasks.json.
  python3 reconcile_check.py [--store ...] [--json] [--commit]
Exit code 0 = nothing new, 10 = changes found.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import ai_sessions
import todoctl


HERE = Path(__file__).resolve().parent
WORKSPACE_ROOT = Path.home() / "Workspace"
DEFAULT_STATE = HERE / "reconcile" / "state.json"
DEFAULT_PENDING = HERE / "reconcile" / "pending.md"


def load_state(state_path: Path = DEFAULT_STATE) -> dict[str, Any]:
    try:
        return json.loads(state_path.read_text(encoding="utf-8"))
    except Exception:
        return {"last_checked": time.time() - 6 * 3600}


def save_state(last_checked: float, state_path: Path = DEFAULT_STATE) -> None:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = state_path.with_suffix(".next")
    tmp.write_text(json.dumps({"last_checked": last_checked}, ensure_ascii=False), encoding="utf-8")
    tmp.replace(state_path)


def detect_changes(
    store: Path = todoctl.DEFAULT_STORE,
    state_path: Path = DEFAULT_STATE,
    since_override: float | None = None,
    codex_dir: Path | None = None,
    brain_dir: Path | None = None,
    session_limit: int = 24,
) -> dict[str, Any]:
    state = load_state(state_path)
    since = float(since_override if since_override is not None else state.get("last_checked", time.time() - 6 * 3600))
    now_ts = time.time()
    today_start_ts = ai_sessions.now_local().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()

    data = todoctl.load_store(store)
    tasks = data.get("tasks", [])

    stale_sources: list[dict[str, Any]] = []
    for t in tasks:
        if t.get("archived"):
            continue
        src = str(t.get("source") or "").strip()
        if not src or src.startswith(("http://", "https://")):
            continue
        sp = Path(src).expanduser() if src.startswith(("/", "~")) else (HERE.parent / src)
        try:
            if not sp.is_file():
                continue
            sp_mtime = sp.stat().st_mtime
            if sp_mtime <= since:
                continue
            board_ts = datetime.fromisoformat(str(t.get("updatedAt") or "").replace("Z", "+00:00")).timestamp()
            if sp_mtime > board_ts + 5:
                stale_sources.append(
                    {
                        "taskId": t["id"],
                        "title": t.get("title", ""),
                        "source": str(sp),
                        "sourceMtime": ai_sessions.iso_from_ts(sp_mtime),
                        "boardUpdatedAt": t.get("updatedAt", ""),
                    }
                )
        except Exception:
            continue

    cx_sessions, _ = ai_sessions.scan_codex(limit=session_limit, now_ts=now_ts, today_start_ts=today_start_ts, codex_dir=codex_dir)
    ag_sessions, _ = ai_sessions.scan_antigravity(limit=session_limit, now_ts=now_ts, today_start_ts=today_start_ts, brain_dir=brain_dir)

    recent_sessions: list[dict[str, Any]] = []
    for s in cx_sessions + ag_sessions:
        if float(s.get("updatedTs") or 0) <= since:
            continue
        recent_sessions.append(
            {
                "id": s["id"],
                "provider": s["provider"],
                "providerName": s["providerName"],
                "title": s["title"],
                "workspace": s.get("workspace", ""),
                "cwd": s.get("cwd", ""),
                "status": s.get("status", ""),
                "updatedAt": s.get("updatedAt", ""),
                "lastSnippet": s.get("lastSnippet", ""),
            }
        )
    recent_sessions.sort(key=lambda x: x["updatedAt"], reverse=True)

    has_changes = bool(stale_sources or recent_sessions)
    return {
        "checkedAt": ai_sessions.iso_from_ts(now_ts),
        "checkedTs": now_ts,
        "since": ai_sessions.iso_from_ts(since),
        "sinceTs": since,
        "hasChanges": has_changes,
        "staleSources": stale_sources,
        "recentSessions": recent_sessions,
    }


def render_markdown_report(result: dict[str, Any]) -> str:
    lines = [
        f"# 待对账变化 · 生成于 {result['checkedAt']}",
        f"检查区间起点：{result['since']}",
        "",
        "## 主记录晚于看板更新的任务（优先对账）",
    ]
    if result["staleSources"]:
        for item in result["staleSources"]:
            lines.append(f"- {item['taskId']} · {item['title']} ← {item['source']}")
    else:
        lines.append("- 无")

    lines += ["", "## 区间内活跃 AI 会话（Codex + Antigravity）"]
    if result["recentSessions"]:
        for s in result["recentSessions"]:
            ws = f"[{s['workspace']}] " if s["workspace"] else ""
            snip = f" — {s['lastSnippet']}" if s["lastSnippet"] else ""
            lines.append(f"- ({s['providerName']}) {ws}{s['title']}{snip}")
    else:
        lines.append("- 无")
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--store", type=Path, default=todoctl.DEFAULT_STORE)
    ap.add_argument("--state", type=Path, default=DEFAULT_STATE)
    ap.add_argument("--pending", type=Path, default=DEFAULT_PENDING)
    ap.add_argument("--commit", action="store_true")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    result = detect_changes(store=args.store.expanduser().resolve(), state_path=args.state)
    if result["hasChanges"]:
        report = render_markdown_report(result)
        args.pending.parent.mkdir(parents=True, exist_ok=True)
        args.pending.write_text(report, encoding="utf-8")
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        else:
            print(report)
    else:
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        else:
            print("no changes since last check")

    if args.commit:
        save_state(result["checkedTs"], state_path=args.state)
    return 10 if result["hasChanges"] else 0


if __name__ == "__main__":
    sys.exit(main())
