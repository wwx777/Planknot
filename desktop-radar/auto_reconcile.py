#!/usr/bin/env python3
"""Safe auto-archive + zero-token-gated Codex reconciliation for Planknot.

Workflow:
1. Run deterministic `todoctl.auto_archive` (completed tasks older than N days).
2. Run `reconcile_check.detect_changes` across Codex SQLite, Antigravity transcripts, and task source records.
3. If no changes (and not --force), exit immediately with 0 AI tokens spent.
4. Otherwise call local `codex exec --sandbox read-only --ephemeral --output-schema ...` to propose
   grounded updates to EXISTING tasks only, plus optional new-item suggestions written to suggestions.md.
5. Apply validated existing-task updates atomically via `todoctl`, advance reconcile state, and log status.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import reconcile_check
import todoctl


ROOT = Path(__file__).resolve().parent
SCHEMA = ROOT / "templates" / "reconcile-output.schema.json"
ACTOR = "Planknot Auto-Reconcile"


def reconcile_dir_for(store: Path) -> Path:
    d = store.parent.parent / "reconcile"
    d.mkdir(parents=True, exist_ok=True)
    return d


def status_path_for(store: Path) -> Path:
    return reconcile_dir_for(store) / "last_run.json"


def write_status(store: Path, payload: dict[str, Any]) -> None:
    path = status_path_for(store)
    tmp = path.with_suffix(".next")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def read_status(store: Path) -> dict[str, Any]:
    path = status_path_for(store)
    if not path.is_file():
        return {"state": "never", "message": "尚未运行自动对账"}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"state": "unknown", "message": "无法读取上次对账记录"}


def codex_binary() -> str:
    nvm_candidates = sorted(Path.home().glob(".nvm/versions/node/*/bin/codex"), reverse=True)
    for candidate in (
        shutil.which("codex"),
        *(str(p) for p in nvm_candidates),
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
        "/Applications/Codex.app/Contents/Resources/codex",
    ):
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    raise RuntimeError("未找到本机 codex CLI，无法执行 AI 对账。")


def build_prompt(tasks: list[dict[str, Any]], changes: dict[str, Any]) -> str:
    compact_tasks = [
        {
            "id": t["id"],
            "title": t.get("title", ""),
            "cat": t.get("cat", ""),
            "lane": t.get("lane", ""),
            "completed": bool(t.get("completed")),
            "detail": str(t.get("detail") or "")[:160],
            "due": t.get("due", ""),
            "source": t.get("source", ""),
        }
        for t in tasks
        if not t.get("archived") and t.get("kind") != "board"
    ]

    source_excerpts: list[dict[str, str]] = []
    for item in changes.get("staleSources", [])[:6]:
        try:
            text = Path(item["source"]).read_text(encoding="utf-8", errors="ignore")
            source_excerpts.append(
                {
                    "taskId": item["taskId"],
                    "title": item["title"],
                    "tail": text[-1800:],
                }
            )
        except OSError:
            continue

    payload = {
        "activeTasks": compact_tasks[:80],
        "staleSourceExcerpts": source_excerpts,
        "recentAiSessions": changes.get("recentSessions", [])[:20],
    }

    return (
        "你是 Planknot 看板自动对账助手。请严格依据下面提供的已有任务、主记录片段和最近 AI 会话摘要，输出符合 JSON Schema 的对账结果。\n"
        "硬性规则：\n"
        "1. `updates` 只能包含 `activeTasks` 中已存在的 `id`，绝不编造新 id，绝不把没有明确证据的任务标为 `complete: true`。\n"
        "2. 只有当会话或主记录明确体现了某条已有任务的新进展、状态变化或完成时，才放入 `updates`；没有变化的任务不要输出。\n"
        "3. `detail` 只写当前状态和下一步（60字内，无变化则留空字符串 \"\"）；`note` 写一条简短时间线进展（无则留空 \"\"）；`lane` 无变化留空 \"\"。\n"
        "4. 疑似持续性新事项放到 `suggestions`（不要塞进 `updates`），一次性问答/闲聊/小修不要放进 `suggestions`。\n"
        "5. `summary` 用一句中文概括本次对账结论。\n\n"
        + json.dumps(payload, ensure_ascii=False)
    )


def apply_updates(store: Path, updates: list[dict[str, Any]], dry_run: bool = False) -> list[str]:
    if not updates:
        return []
    data = todoctl.load_store(store)
    existing = {t["id"]: t for t in data.get("tasks", []) if not t.get("archived")}
    applied: list[str] = []

    for upd in updates:
        tid = str(upd.get("id") or "").strip()
        if tid not in existing:
            continue
        task = existing[tid]
        detail = str(upd.get("detail") or "").strip()
        note = str(upd.get("note") or "").strip()
        lane = str(upd.get("lane") or "").strip()
        complete = bool(upd.get("complete"))

        if not any([detail, note, lane, complete]):
            continue
        applied.append(tid)
        if dry_run:
            continue

        if detail or (lane and lane in todoctl.LANES):
            cmd = [sys.executable, str(ROOT / "todoctl.py"), "--store", str(store), "--by", ACTOR, "update", tid]
            if detail:
                cmd += ["--detail", detail]
            if lane and lane in todoctl.LANES:
                cmd += ["--lane", lane]
            subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        if note:
            subprocess.run(
                [sys.executable, str(ROOT / "todoctl.py"), "--store", str(store), "--by", ACTOR, "note", tid, "--text", note],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

        if complete and not task.get("completed"):
            subprocess.run(
                [sys.executable, str(ROOT / "todoctl.py"), "--store", str(store), "--by", ACTOR, "complete", tid],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

    return applied


def write_suggestions(rec_dir: Path, suggestions: list[dict[str, Any]], checked_at: str) -> None:
    if not suggestions:
        return
    path = rec_dir / "suggestions.md"
    lines = [f"# AI 对账新事项建议 · {checked_at}", ""]
    for item in suggestions:
        due = f"（DDL: {item['due']}）" if item.get("due") else ""
        lines.append(f"- [{item.get('category') or '工具'}] **{item['title']}**{due} — {item.get('detail', '')}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_reconcile(
    store: Path,
    archive_days: int = 7,
    dry_run: bool = False,
    force: bool = False,
) -> dict[str, Any]:
    rec_dir = reconcile_dir_for(store)
    state_path = rec_dir / "state.json"
    pending_path = rec_dir / "pending.md"

    started_at = todoctl.now_iso()
    if not dry_run:
        write_status(store, {"state": "running", "startedAt": started_at, "message": "正在自动归档与对账…"})

    try:
        arch = todoctl.auto_archive(store, actor=ACTOR, days=archive_days, dry_run=dry_run)
        changes = reconcile_check.detect_changes(store=store, state_path=state_path)

        if not changes["hasChanges"] and not force:
            result = {
                "state": "succeeded",
                "startedAt": started_at,
                "finishedAt": todoctl.now_iso(),
                "archivedCount": arch["archivedCount"],
                "updatedCount": 0,
                "suggestionsCount": 0,
                "message": f"自动归档 {arch['archivedCount']} 项，无新会话或主记录变化" if arch["archivedCount"] else "无新变化",
            }
            if not dry_run:
                reconcile_check.save_state(changes["checkedTs"], state_path=state_path)
                write_status(store, result)
            return result

        if not dry_run and changes["hasChanges"]:
            pending_path.write_text(reconcile_check.render_markdown_report(changes), encoding="utf-8")

        tasks = todoctl.load_store(store).get("tasks", [])
        prompt = build_prompt(tasks, changes)
        binary = codex_binary()

        env = dict(os.environ)
        env.pop("CODEX_THREAD_ID", None)
        with tempfile.TemporaryDirectory(prefix="planknot-reconcile-") as tmpdir:
            out_file = Path(tmpdir) / "result.json"
            proc = subprocess.run(
                [
                    binary,
                    "exec",
                    "--sandbox",
                    "read-only",
                    "--skip-git-repo-check",
                    "--ephemeral",
                    "-C",
                    tmpdir,
                    "--output-schema",
                    str(SCHEMA),
                    "--output-last-message",
                    str(out_file),
                    "-",
                ],
                input=prompt,
                text=True,
                capture_output=True,
                env=env,
                timeout=180,
            )
            if proc.returncode != 0 or not out_file.is_file():
                raise RuntimeError(f"Codex 对账执行失败 (exit={proc.returncode})")
            parsed = json.loads(out_file.read_text(encoding="utf-8"))

        applied_ids = apply_updates(store, parsed.get("updates", []), dry_run=dry_run)
        suggestions = parsed.get("suggestions", [])
        if not dry_run:
            write_suggestions(rec_dir, suggestions, changes["checkedAt"])
            reconcile_check.save_state(changes["checkedTs"], state_path=state_path)

        summary = str(parsed.get("summary") or "").strip() or f"更新 {len(applied_ids)} 项，归档 {arch['archivedCount']} 项"
        result = {
            "state": "succeeded",
            "startedAt": started_at,
            "finishedAt": todoctl.now_iso(),
            "archivedCount": arch["archivedCount"],
            "updatedCount": len(applied_ids),
            "updatedIds": applied_ids,
            "suggestionsCount": len(suggestions),
            "message": summary,
            "dryRun": dry_run,
        }
        if not dry_run:
            write_status(store, result)
            todoctl.refresh_widget(store)
        return result
    except Exception as exc:
        err = {
            "state": "failed",
            "startedAt": started_at,
            "finishedAt": todoctl.now_iso(),
            "message": str(exc)[:300],
        }
        if not dry_run:
            write_status(store, err)
        return err


def start_background(store: Path, archive_days: int = 7, force: bool = False) -> dict[str, Any]:
    rec_dir = reconcile_dir_for(store)
    log_path = rec_dir / "auto-reconcile.log"
    cmd = [
        sys.executable,
        str(Path(__file__).resolve()),
        "--store",
        str(store),
        "run",
        "--archive-days",
        str(archive_days),
    ]
    if force:
        cmd.append("--force")
    with log_path.open("a", encoding="utf-8") as log:
        subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    payload = {"state": "running", "startedAt": todoctl.now_iso(), "message": "已在后台启动自动对账与归档"}
    write_status(store, payload)
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, default=todoctl.DEFAULT_STORE)
    parser.add_argument("command", choices=["run", "start", "status"])
    parser.add_argument("--archive-days", type=int, default=7)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    store = args.store.expanduser().resolve()

    if args.command == "status":
        print(json.dumps(read_status(store), ensure_ascii=False))
        return 0
    if args.command == "start":
        print(json.dumps(start_background(store, archive_days=args.archive_days, force=args.force), ensure_ascii=False))
        return 0
    res = run_reconcile(store, archive_days=args.archive_days, dry_run=args.dry_run, force=args.force)
    print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get("state") == "succeeded" else 1


if __name__ == "__main__":
    sys.exit(main())
