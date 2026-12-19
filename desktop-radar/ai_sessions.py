#!/usr/bin/env python3
"""Read-only scanner for local Antigravity & Codex sessions and Gemini App status.

Outputs a single JSON document to stdout for the Planknot AI Radar panel & Menu Bar.
Supports fast metadata listing (default) and on-demand detail loading (--detail).
Never modifies any external session files, databases, or credentials.
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sqlite3
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


USER_REQUEST_RE = re.compile(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", re.DOTALL)
WHITESPACE_RE = re.compile(r"\s+")
WORKSPACE_PATH_RE = re.compile(r"/Users/[^/\s\"']+/((?:Workspace|CodexWorkspace)/[^/\s\"']+)")
GENERIC_USER_PATH_RE = re.compile(r"/Users/[^/\s\"']+/([^/\s\"'.][^/\s\"']*/[^/\s\"']+)")
SKIP_USER_PREFIXES = (
    "# AGENTS.md",
    "<environment_context>",
    "<INSTRUCTIONS>",
    "<permissions",
    "<collaboration_mode>",
    "<app-context>",
)


def now_local() -> datetime:
    return datetime.now().astimezone()


def iso_from_ts(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone().isoformat(timespec="seconds")


def clean_preview_text(text: str, limit: int = 1600) -> str:
    raw = str(text or "").strip()
    m = USER_REQUEST_RE.search(raw)
    if m:
        raw = m.group(1).strip()
    raw = re.sub(r"\n{3,}", "\n\n", raw)
    if len(raw) <= limit:
        return raw
    return raw[: max(0, limit - 1)].rstrip() + "…"


def short_hhmm(ts_val: Any) -> str:
    if isinstance(ts_val, (int, float)) and ts_val > 1_000_000_000:
        ts = float(ts_val) / 1000.0 if ts_val > 10_000_000_000 else float(ts_val)
        return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone().strftime("%H:%M")
    if isinstance(ts_val, str) and ts_val:
        try:
            dt = datetime.fromisoformat(ts_val.replace("Z", "+00:00")).astimezone()
            return dt.strftime("%H:%M")
        except Exception:
            return ""
    return ""


FILLER_PREFIX_RE = re.compile(
    r"^(?:你好[，,！!。\s]*|请问[，,\s]*|请帮我|请先帮我|请先|可以帮我|能不能帮我|帮我先|帮我|我想要|我想把|我想|现在|再给我|麻烦帮我|麻烦)\s*"
)


def compact_topic_title(text: str, limit: int = 34) -> str:
    s = clean_text(text, limit=160)
    s = re.sub(r"/Users/[^\s]+/([^/\s]+)", r"\1", s)
    for _ in range(2):
        s2 = FILLER_PREFIX_RE.sub("", s).strip()
        if s2 == s or len(s2) < 4:
            break
        s = s2
    if len(s) > limit:
        for sep in ("。", "？", "?", "！", "!", "；", ";", "，", ","):
            idx = s.find(sep)
            if 8 <= idx <= limit:
                s = s[:idx].strip()
                break
    return clean_text(s, limit=limit)


def clean_text(text: str, limit: int = 84) -> str:
    cleaned = WHITESPACE_RE.sub(" ", str(text or "")).strip()
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: max(0, limit - 1)].rstrip() + "…"


def strip_markdown_inline(text: str) -> str:
    s = str(text or "")
    s = re.sub(r"```[\s\S]*?```", " ", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"[#>*_~]+", " ", s)
    return s


def summarize_snippet(text: str, limit: int = 110) -> str:
    raw = clean_preview_text(text, limit=600)
    return clean_text(strip_markdown_inline(raw), limit=limit)


def read_head_lines(path: Path, max_lines: int = 12, max_bytes: int = 32768) -> list[str]:
    lines: list[str] = []
    try:
        with path.open("rb") as f:
            raw = f.read(max_bytes)
        for line in raw.decode("utf-8", errors="ignore").splitlines():
            if line.strip():
                lines.append(line)
                if len(lines) >= max_lines:
                    break
    except OSError:
        return []
    return lines


def read_tail_lines(path: Path, max_bytes: int = 131072) -> list[str]:
    try:
        size = path.stat().st_size
        with path.open("rb") as f:
            if size > max_bytes:
                f.seek(size - max_bytes)
                raw = f.read(max_bytes)
                nl = raw.find(b"\n")
                if nl != -1:
                    raw = raw[nl + 1 :]
            else:
                raw = f.read()
        return [ln for ln in raw.decode("utf-8", errors="ignore").splitlines() if ln.strip()]
    except OSError:
        return []


def open_sqlite_ro(path: Path) -> sqlite3.Connection | None:
    if not path.is_file():
        return None
    try:
        uri = f"file:{path.as_posix()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=0.8)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON;")
        return conn
    except sqlite3.Error:
        return None


def running_app_names() -> set[str]:
    try:
        out = subprocess.check_output(["ps", "-axo", "comm="], text=True, stderr=subprocess.DEVNULL)
        return {line.strip() for line in out.splitlines() if line.strip()}
    except Exception:
        return set()


def is_app_running(commands: set[str], markers: tuple[str, ...]) -> bool:
    for cmd in commands:
        for marker in markers:
            if marker in cmd:
                return True
    return False


def format_reset_time(val: Any) -> str:
    if isinstance(val, (int, float)) and val > 1_000_000_000:
        return datetime.fromtimestamp(float(val), tz=timezone.utc).astimezone().strftime("%m-%d %H:%M")
    if isinstance(val, str) and val.strip():
        return val.strip()
    return ""


def extract_workspace_from_blob(blob: str) -> tuple[str, str]:
    wm = WORKSPACE_PATH_RE.search(blob)
    if wm:
        return wm.group(0), os.path.basename(wm.group(1))
    gm = GENERIC_USER_PATH_RE.search(blob)
    if gm:
        rel = gm.group(1)
        if not rel.startswith(("Library/", "Applications/", ".gemini/", ".codex/")):
            return gm.group(0), os.path.basename(rel)
    return "", ""


def load_codex_titles(codex_dir: Path) -> dict[str, str]:
    titles: dict[str, str] = {}
    global_state = codex_dir / ".codex-global-state.json"
    if global_state.is_file():
        try:
            gs = json.loads(global_state.read_text(encoding="utf-8", errors="ignore"))
            tt = gs.get("thread-titles")
            if isinstance(tt, dict) and isinstance(tt.get("titles"), dict):
                for k, v in tt["titles"].items():
                    if isinstance(v, str) and v.strip():
                        titles[str(k)] = v.strip()
        except Exception:
            pass

    index_path = codex_dir / "session_index.jsonl"
    if index_path.is_file():
        for ln in read_tail_lines(index_path, max_bytes=262144):
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            sid = str(obj.get("id") or "").strip()
            name = str(obj.get("thread_name") or "").strip()
            if sid and name:
                titles[sid] = name
    return titles


def extract_codex_quota_from_rollouts(codex_dir: Path, candidate_paths: list[str] | None = None) -> dict[str, Any]:
    paths: list[Path] = []
    seen: set[str] = set()
    for raw in candidate_paths or []:
        if raw and raw not in seen:
            p = Path(raw)
            if p.is_file():
                paths.append(p)
                seen.add(raw)
    if len(paths) < 4:
        pattern = str(codex_dir / "sessions" / "**" / "*.jsonl")
        entries: list[tuple[float, Path]] = []
        for fpath in glob.glob(pattern, recursive=True):
            if fpath in seen:
                continue
            p = Path(fpath)
            try:
                entries.append((p.stat().st_mtime, p))
            except OSError:
                continue
        entries.sort(key=lambda x: x[0], reverse=True)
        for _, p in entries[:6]:
            paths.append(p)

    latest_quota: dict[str, Any] | None = None
    for path in paths[:6]:
        for ln in reversed(read_tail_lines(path, max_bytes=98304)):
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            if obj.get("type") == "event_msg":
                payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
                if payload.get("type") == "token_count":
                    rl = payload.get("rate_limits")
                    if isinstance(rl, dict) and (rl.get("primary") or rl.get("secondary")):
                        latest_quota = {
                            "capturedAt": str(obj.get("timestamp") or ""),
                            "primary": rl.get("primary"),
                            "secondary": rl.get("secondary"),
                        }
                        break
        if latest_quota:
            break

    if not latest_quota:
        return {
            "available": False,
            "summary": "",
            "detail": "",
            "primaryRemaining": None,
            "secondaryRemaining": None,
        }

    parts: list[str] = []
    prim_rem: int | None = None
    sec_rem: int | None = None
    prim = latest_quota.get("primary")
    sec = latest_quota.get("secondary")
    if isinstance(prim, dict) and prim.get("used_percent") is not None:
        prim_rem = max(0, 100 - int(round(float(prim["used_percent"]))))
        rst = format_reset_time(prim.get("resets_at"))
        parts.append(f"5h 剩 {prim_rem}%" + (f" ({rst})" if rst else ""))
    if isinstance(sec, dict) and sec.get("used_percent") is not None:
        sec_rem = max(0, 100 - int(round(float(sec["used_percent"]))))
        rst = format_reset_time(sec.get("resets_at"))
        parts.append(f"周剩 {sec_rem}%" + (f" ({rst})" if rst else ""))
    return {
        "available": bool(parts),
        "summary": " · ".join(parts),
        "detail": f"最近快照：{latest_quota.get('capturedAt', '')}",
        "primaryRemaining": prim_rem,
        "secondaryRemaining": sec_rem,
    }


def extract_codex_item_text(item_type: str, item_json: str) -> tuple[str, str]:
    """Return (text, phase) for a thread_items row."""
    try:
        obj = json.loads(item_json)
    except (json.JSONDecodeError, TypeError):
        return "", ""
    if item_type == "agentMessage":
        return str(obj.get("text") or "").strip(), str(obj.get("phase") or "")
    if item_type == "userMessage":
        content = obj.get("content")
        if isinstance(content, list):
            parts: list[str] = []
            for part in content:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    txt = part["text"].strip()
                    if txt and not txt.startswith(SKIP_USER_PREFIXES):
                        parts.append(txt)
            return "\n".join(parts).strip(), ""
    return "", ""


def scan_codex_sqlite(
    codex_dir: Path,
    limit: int,
    now_ts: float,
    today_start_ts: float,
) -> tuple[list[dict[str, Any]], dict[str, Any]] | None:
    state_db = codex_dir / "state_5.sqlite"
    conn = open_sqlite_ro(state_db)
    if conn is None:
        return None

    titles_map = load_codex_titles(codex_dir)
    sessions_out: list[dict[str, Any]] = []
    rollout_candidates: list[str] = []
    today_tokens = 0

    try:
        cur = conn.execute(
            """
            SELECT id, rollout_path, updated_at, updated_at_ms, recency_at_ms,
                   cwd, title, name, preview, first_user_message, model,
                   tokens_used, git_branch, originator, source
            FROM threads
            WHERE archived = 0
              AND attached_thread_parent_id IS NULL
            ORDER BY COALESCE(NULLIF(recency_at_ms, 0), updated_at_ms, updated_at * 1000) DESC
            LIMIT ?
            """,
            (max(limit * 2, 24),),
        )
        rows = cur.fetchall()
        today_row = conn.execute(
            "SELECT COALESCE(SUM(tokens_used), 0) FROM threads WHERE updated_at >= ?",
            (int(today_start_ts),),
        ).fetchone()
        if today_row:
            today_tokens = int(today_row[0] or 0)
    except sqlite3.Error:
        conn.close()
        return None
    finally:
        conn.close()

    hist_conn = open_sqlite_ro(codex_dir / "thread_history_1.sqlite")
    try:
        for r in rows:
            sid = str(r["id"] or "").strip()
            if not sid:
                continue
            rollout_path = str(r["rollout_path"] or "")
            if rollout_path:
                rollout_candidates.append(rollout_path)

            recency_ms = int(r["recency_at_ms"] or 0)
            updated_ms = int(r["updated_at_ms"] or 0)
            updated_sec = int(r["updated_at"] or 0)
            ts_ms = max(recency_ms, updated_ms, updated_sec * 1000)
            mtime = ts_ms / 1000.0 if ts_ms > 0 else now_ts
            age = max(0, int(now_ts - mtime))

            cwd = str(r["cwd"] or "")
            workspace = os.path.basename(cwd.rstrip("/")) if cwd else ""
            raw_title = (
                titles_map.get(sid)
                or str(r["name"] or "").strip()
                or str(r["title"] or "").strip()
                or str(r["first_user_message"] or "").strip()
                or str(r["preview"] or "").strip()
            )
            if not raw_title:
                continue
            title = compact_topic_title(raw_title, 34)

            turn_status = ""
            last_snippet = ""
            if hist_conn is not None:
                try:
                    trow = hist_conn.execute(
                        """
                        SELECT turn_id, status, final_agent_item_id
                        FROM thread_turns
                        WHERE thread_id = ?
                        ORDER BY rollout_ordinal DESC
                        LIMIT 1
                        """,
                        (sid,),
                    ).fetchone()
                    if trow:
                        turn_status = str(trow["status"] or "")
                        final_item_id = trow["final_agent_item_id"]
                        if final_item_id:
                            irow = hist_conn.execute(
                                """
                                SELECT item_json FROM thread_items
                                WHERE thread_id = ? AND turn_id = ? AND item_id = ?
                                LIMIT 1
                                """,
                                (sid, trow["turn_id"], final_item_id),
                            ).fetchone()
                            if irow:
                                txt, _ = extract_codex_item_text("agentMessage", irow["item_json"])
                                if txt:
                                    last_snippet = summarize_snippet(txt, 110)
                    if not last_snippet:
                        irow = hist_conn.execute(
                            """
                            SELECT item_json FROM thread_items
                            WHERE thread_id = ? AND item_type = 'agentMessage'
                            ORDER BY rollout_ordinal DESC
                            LIMIT 1
                            """,
                            (sid,),
                        ).fetchone()
                        if irow:
                            txt, _ = extract_codex_item_text("agentMessage", irow["item_json"])
                            if txt:
                                last_snippet = summarize_snippet(txt, 110)
                except sqlite3.Error:
                    pass

            if not last_snippet and r["preview"]:
                last_snippet = summarize_snippet(str(r["preview"]), 110)

            if turn_status == "inProgress" and age <= 900:
                status = "running"
                status_label = "运行中"
            elif turn_status == "failed" and age <= 3600:
                status = "waiting"
                status_label = "执行异常"
            elif age <= 1800:
                status = "waiting"
                status_label = "已完成"
            else:
                status = "idle"
                status_label = "最近活跃"

            sessions_out.append(
                {
                    "id": sid,
                    "provider": "codex",
                    "providerName": "Codex",
                    "title": title,
                    "workspace": workspace,
                    "cwd": cwd,
                    "branch": str(r["git_branch"] or ""),
                    "originator": str(r["originator"] or r["source"] or ""),
                    "model": str(r["model"] or ""),
                    "status": status,
                    "statusLabel": status_label,
                    "updatedAt": iso_from_ts(mtime),
                    "updatedTs": mtime,
                    "ageSeconds": age,
                    "lastSnippet": last_snippet,
                    "totalTokens": int(r["tokens_used"] or 0),
                    "launch": {
                        "bundleId": "com.openai.codex",
                        "appPath": "/Applications/ChatGPT.app",
                        "deepLink": f"codex://threads/{sid}",
                        "workspacePath": cwd,
                        "copyText": title,
                    },
                }
            )
            if len(sessions_out) >= limit:
                break
    finally:
        if hist_conn is not None:
            hist_conn.close()

    quota_summary = extract_codex_quota_from_rollouts(codex_dir, rollout_candidates)
    meta = {
        "todayTokens": {"input": today_tokens, "output": 0, "cached": 0},
        "quota": quota_summary,
        "source": "sqlite",
    }
    return sessions_out, meta


def scan_codex_jsonl(
    codex_dir: Path,
    limit: int,
    now_ts: float,
    today_start_ts: float,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    sessions_out: list[dict[str, Any]] = []
    titles_map = load_codex_titles(codex_dir)

    pattern = str(codex_dir / "sessions" / "**" / "*.jsonl")
    file_entries: list[tuple[float, Path]] = []
    for fpath in glob.glob(pattern, recursive=True):
        p = Path(fpath)
        try:
            file_entries.append((p.stat().st_mtime, p))
        except OSError:
            continue
    file_entries.sort(key=lambda x: x[0], reverse=True)

    today_input = 0
    today_output = 0
    today_cached = 0

    for mtime, path in file_entries[: max(limit, 16)]:
        head = read_head_lines(path, max_lines=80, max_bytes=524288)
        tail = read_tail_lines(path, max_bytes=131072)

        session_id = ""
        cwd = ""
        originator = ""
        fallback_title = ""

        for ln in head:
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            otype = obj.get("type")
            payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
            if otype == "session_meta":
                session_id = str(payload.get("session_id") or payload.get("id") or "")
                cwd = str(payload.get("cwd") or "")
                originator = str(payload.get("originator") or payload.get("source") or "")
            elif not fallback_title and otype == "event_msg" and payload.get("type") == "user_message":
                msg = payload.get("message") or payload.get("text") or ""
                if isinstance(msg, str) and msg.strip():
                    fallback_title = clean_text(msg, 72)
            elif not fallback_title and otype == "response_item" and payload.get("role") == "user":
                content = payload.get("content")
                if isinstance(content, list):
                    for part in content:
                        if isinstance(part, dict) and isinstance(part.get("text"), str):
                            txt = part["text"].strip()
                            if txt and not txt.startswith(SKIP_USER_PREFIXES):
                                fallback_title = clean_text(txt, 72)
                                break

        if not session_id:
            session_id = path.stem

        last_type = ""
        last_payload_type = ""
        last_snippet = ""
        total_tokens = 0
        session_input = 0
        session_output = 0
        session_cached = 0
        model_name = ""

        for ln in reversed(tail):
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            otype = str(obj.get("type") or "")
            payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
            ptype = str(payload.get("type") or "")

            if not last_type:
                last_type = otype
                last_payload_type = ptype
            if not model_name and isinstance(payload.get("model"), str):
                model_name = payload["model"]

            if not last_snippet:
                if otype == "response_item" and payload.get("role") == "assistant":
                    content = payload.get("content")
                    if isinstance(content, list):
                        for part in content:
                            if isinstance(part, dict) and isinstance(part.get("text"), str) and part["text"].strip():
                                last_snippet = summarize_snippet(part["text"], 110)
                                break
                elif otype == "event_msg" and ptype == "agent_message":
                    msg = payload.get("message") or ""
                    if isinstance(msg, str) and msg.strip():
                        last_snippet = summarize_snippet(msg, 110)

            if otype == "event_msg" and ptype == "token_count" and total_tokens == 0:
                info = payload.get("info") if isinstance(payload.get("info"), dict) else {}
                usage = info.get("total_token_usage") if isinstance(info.get("total_token_usage"), dict) else {}
                if usage:
                    total_tokens = int(usage.get("total_tokens") or 0)
                    session_input = int(usage.get("input_tokens") or 0)
                    session_output = int(usage.get("output_tokens") or 0)
                    session_cached = int(usage.get("cached_input_tokens") or 0)

        if mtime >= today_start_ts:
            today_input += session_input
            today_output += session_output
            today_cached += session_cached

        age = max(0, int(now_ts - mtime))
        is_finished = last_type == "event_msg" and last_payload_type in {"task_complete", "turn_aborted"}
        if not is_finished and age <= 180:
            status = "running"
            status_label = "运行中"
        elif age <= 1800:
            status = "waiting"
            status_label = "已完成"
        else:
            status = "idle"
            status_label = "最近活跃"

        title = clean_text(titles_map.get(session_id) or fallback_title or f"Codex 会话 {session_id[:8]}", 76)
        workspace = os.path.basename(cwd.rstrip("/")) if cwd else ""

        if len(sessions_out) < limit:
            sessions_out.append(
                {
                    "id": session_id,
                    "provider": "codex",
                    "providerName": "Codex",
                    "title": title,
                    "workspace": workspace,
                    "cwd": cwd,
                    "branch": "",
                    "originator": originator,
                    "model": model_name,
                    "status": status,
                    "statusLabel": status_label,
                    "updatedAt": iso_from_ts(mtime),
                    "updatedTs": mtime,
                    "ageSeconds": age,
                    "lastSnippet": last_snippet,
                    "totalTokens": total_tokens,
                    "launch": {
                        "bundleId": "com.openai.codex",
                        "appPath": "/Applications/ChatGPT.app",
                        "deepLink": f"codex://threads/{session_id}" if session_id else "",
                        "workspacePath": cwd,
                        "copyText": title,
                    },
                }
            )

    quota_summary = extract_codex_quota_from_rollouts(codex_dir)
    meta = {
        "todayTokens": {"input": today_input, "output": today_output, "cached": today_cached},
        "quota": quota_summary,
        "source": "jsonl",
    }
    return sessions_out, meta


def scan_codex(
    limit: int,
    now_ts: float,
    today_start_ts: float,
    codex_dir: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    base = codex_dir or (Path.home() / ".codex")
    sqlite_res = scan_codex_sqlite(base, limit=limit, now_ts=now_ts, today_start_ts=today_start_ts)
    if sqlite_res is not None:
        return sqlite_res
    return scan_codex_jsonl(base, limit=limit, now_ts=now_ts, today_start_ts=today_start_ts)


def scan_antigravity(
    limit: int,
    now_ts: float,
    today_start_ts: float,
    brain_dir: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    base = brain_dir or (Path.home() / ".gemini" / "antigravity" / "brain")
    sessions_out: list[dict[str, Any]] = []
    if not base.is_dir():
        return sessions_out, {
            "todayTokens": {"input": 0, "output": 0, "cached": 0},
            "quota": {"available": False, "summary": "", "detail": ""},
        }

    entries: list[tuple[float, str, Path]] = []
    try:
        for child in base.iterdir():
            if not child.is_dir() or child.name == "tempmediaStorage":
                continue
            tr = child / ".system_generated" / "logs" / "transcript.jsonl"
            if not tr.is_file():
                continue
            try:
                entries.append((tr.stat().st_mtime, child.name, tr))
            except OSError:
                continue
    except OSError:
        pass

    entries.sort(key=lambda x: x[0], reverse=True)

    today_input = 0
    today_output = 0
    today_cached = 0

    for mtime, conv_id, tr_path in entries[: max(limit * 2, 20)]:
        head = read_head_lines(tr_path, max_lines=10, max_bytes=49152)
        tail = read_tail_lines(tr_path, max_bytes=98304)

        title = ""
        workspace = ""
        workspace_path = ""

        for ln in head:
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            if not title and obj.get("type") == "USER_INPUT":
                content = str(obj.get("content") or "")
                m = USER_REQUEST_RE.search(content)
                raw_title = m.group(1) if m else content
                title = compact_topic_title(raw_title, 34)
                workspace_path, workspace = extract_workspace_from_blob(content)
                break

        if not title:
            continue

        last_obj: dict[str, Any] | None = None
        model_name = ""
        last_snippet = ""
        session_input = 0
        session_output = 0
        session_cached = 0

        for ln in reversed(tail):
            try:
                obj = json.loads(ln)
            except json.JSONDecodeError:
                continue
            if last_obj is None:
                last_obj = obj
            if not model_name and isinstance(obj.get("model"), str):
                model_name = obj["model"]
            if not workspace:
                blob = str(obj.get("content") or "") + " " + str(obj.get("tool_calls") or "")
                workspace_path, workspace = extract_workspace_from_blob(blob)
            otype = obj.get("type")
            c = obj.get("content")
            if not last_snippet and otype == "PLANNER_RESPONSE" and isinstance(c, str) and c.strip():
                last_snippet = summarize_snippet(c, 110)

            if mtime >= today_start_ts:
                session_input += int(obj.get("input_tokens") or 0)
                session_output += int(obj.get("output_tokens") or 0)
                session_cached += int(obj.get("cache_read_tokens") or 0)

        if mtime >= today_start_ts:
            today_input += session_input
            today_output += session_output
            today_cached += session_cached

        age = max(0, int(now_ts - mtime))
        last_type = str((last_obj or {}).get("type") or "")
        last_status = str((last_obj or {}).get("status") or "")
        has_final_reply = (
            last_type == "PLANNER_RESPONSE"
            and last_status == "DONE"
            and bool(str((last_obj or {}).get("content") or "").strip())
            and not (last_obj or {}).get("tool_calls")
        )

        if not has_final_reply and age <= 180:
            status = "running"
            status_label = "运行中"
        elif age <= 1800:
            status = "waiting"
            status_label = "已完成"
        else:
            status = "idle"
            status_label = "最近活跃"

        sessions_out.append(
            {
                "id": conv_id,
                "provider": "antigravity",
                "providerName": "Antigravity",
                "title": title,
                "workspace": workspace,
                "cwd": workspace_path,
                "branch": "",
                "model": model_name,
                "status": status,
                "statusLabel": status_label,
                "updatedAt": iso_from_ts(mtime),
                "updatedTs": mtime,
                "ageSeconds": age,
                "lastSnippet": last_snippet,
                "totalTokens": session_input + session_output + session_cached,
                "launch": {
                    "bundleId": "com.google.antigravity",
                    "appPath": "/Applications/Antigravity.app",
                    "deepLink": "",
                    "workspacePath": workspace_path,
                    "copyText": title,
                },
            }
        )
        if len(sessions_out) >= limit:
            break

    meta = {
        "todayTokens": {"input": today_input, "output": today_output, "cached": today_cached},
        "quota": {"available": False, "summary": "", "detail": ""},
    }
    return sessions_out, meta


def load_codex_detail(session_id: str, codex_dir: Path | None = None) -> dict[str, Any]:
    base = codex_dir or (Path.home() / ".codex")
    messages: list[dict[str, str]] = []

    hist_conn = open_sqlite_ro(base / "thread_history_1.sqlite")
    if hist_conn is not None:
        try:
            rows = hist_conn.execute(
                """
                SELECT turn_id, item_type, item_json, created_at_ms
                FROM thread_items
                WHERE thread_id = ? AND item_type IN ('userMessage', 'agentMessage')
                ORDER BY rollout_ordinal DESC
                LIMIT 28
                """,
                (session_id,),
            ).fetchall()
            seen_final_turns: set[str] = set()
            collected: list[dict[str, str]] = []
            for r in rows:
                itype = str(r["item_type"])
                turn_id = str(r["turn_id"] or "")
                txt, phase = extract_codex_item_text(itype, r["item_json"])
                if not txt:
                    continue
                if itype == "agentMessage":
                    if phase == "commentary" and turn_id in seen_final_turns:
                        continue
                    if phase == "final_answer":
                        seen_final_turns.add(turn_id)
                role = "user" if itype == "userMessage" else "assistant"
                limit = 4000 if (role == "assistant" and not collected) else 1200
                collected.append(
                    {
                        "role": role,
                        "text": clean_preview_text(txt, limit=limit),
                        "at": short_hhmm(r["created_at_ms"]),
                    }
                )
                if len(collected) >= 8:
                    break
            messages = list(reversed(collected))
        except sqlite3.Error:
            pass
        finally:
            hist_conn.close()

    if not messages:
        rollout_path = ""
        state_conn = open_sqlite_ro(base / "state_5.sqlite")
        if state_conn is not None:
            try:
                row = state_conn.execute("SELECT rollout_path FROM threads WHERE id = ? LIMIT 1", (session_id,)).fetchone()
                if row and row["rollout_path"]:
                    rollout_path = str(row["rollout_path"])
            except sqlite3.Error:
                pass
            finally:
                state_conn.close()
        candidates = [Path(rollout_path)] if rollout_path else []
        if not candidates or not candidates[0].is_file():
            candidates = [Path(p) for p in glob.glob(str(base / "sessions" / "**" / f"*{session_id}*.jsonl"), recursive=True)]
        if candidates and candidates[0].is_file():
            collected = []
            for ln in reversed(read_tail_lines(candidates[0], max_bytes=262144)):
                try:
                    obj = json.loads(ln)
                except json.JSONDecodeError:
                    continue
                otype = str(obj.get("type") or "")
                payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
                if otype == "response_item" and payload.get("role") in {"assistant", "user"}:
                    role = str(payload["role"])
                    content = payload.get("content")
                    if isinstance(content, list):
                        for part in content:
                            if isinstance(part, dict) and isinstance(part.get("text"), str):
                                txt = part["text"].strip()
                                if not txt or txt.startswith(SKIP_USER_PREFIXES):
                                    continue
                                limit = 4000 if (role == "assistant" and not collected) else 1200
                                collected.append(
                                    {
                                        "role": role,
                                        "text": clean_preview_text(txt, limit=limit),
                                        "at": short_hhmm(obj.get("timestamp")),
                                    }
                                )
                                break
                elif otype == "event_msg" and payload.get("type") == "agent_message":
                    msg = str(payload.get("message") or "").strip()
                    if msg:
                        limit = 4000 if not collected else 1200
                        text_clean = clean_preview_text(msg, limit=limit)
                        if not collected or collected[-1]["text"] != text_clean:
                            collected.append({"role": "assistant", "text": text_clean, "at": short_hhmm(obj.get("timestamp"))})
                if len(collected) >= 8:
                    break
            messages = list(reversed(collected))

    latest_reply = next((m for m in reversed(messages) if m["role"] == "assistant"), None)
    return {"id": session_id, "provider": "codex", "latestReply": latest_reply, "messages": messages}


def load_antigravity_detail(session_id: str, brain_dir: Path | None = None) -> dict[str, Any]:
    base = brain_dir or (Path.home() / ".gemini" / "antigravity" / "brain")
    if "/" in session_id or "\\" in session_id or ".." in session_id:
        return {"id": session_id, "provider": "antigravity", "latestReply": None, "messages": []}
    tr_path = base / session_id / ".system_generated" / "logs" / "transcript.jsonl"
    if not tr_path.is_file():
        return {"id": session_id, "provider": "antigravity", "latestReply": None, "messages": []}

    collected: list[dict[str, str]] = []
    for ln in reversed(read_tail_lines(tr_path, max_bytes=262144)):
        try:
            obj = json.loads(ln)
        except json.JSONDecodeError:
            continue
        otype = obj.get("type")
        c = obj.get("content")
        if otype == "PLANNER_RESPONSE" and isinstance(c, str) and c.strip():
            limit = 4000 if not collected else 1200
            collected.append(
                {
                    "role": "assistant",
                    "text": clean_preview_text(c, limit=limit),
                    "at": short_hhmm(obj.get("created_at")),
                }
            )
        elif otype == "USER_INPUT" and isinstance(c, str) and c.strip():
            collected.append(
                {
                    "role": "user",
                    "text": clean_preview_text(c, limit=900),
                    "at": short_hhmm(obj.get("created_at")),
                }
            )
        if len(collected) >= 8:
            break

    messages = list(reversed(collected))
    latest_reply = next((m for m in reversed(messages) if m["role"] == "assistant"), None)
    return {"id": session_id, "provider": "antigravity", "latestReply": latest_reply, "messages": messages}


def load_session_detail(spec: str, codex_dir: Path | None = None, brain_dir: Path | None = None) -> dict[str, Any]:
    if ":" not in spec:
        return {"error": "无效的会话标识"}
    provider, session_id = spec.split(":", 1)
    session_id = session_id.strip()
    if not session_id or len(session_id) > 128:
        return {"error": "无效的会话 ID"}
    if provider == "codex":
        return load_codex_detail(session_id, codex_dir=codex_dir)
    if provider == "antigravity":
        return load_antigravity_detail(session_id, brain_dir=brain_dir)
    return {"error": "不支持的提供方"}


def scan_all(
    limit: int = 16,
    codex_dir: Path | None = None,
    brain_dir: Path | None = None,
) -> dict[str, Any]:
    now_dt = now_local()
    now_ts = time.time()
    today_start_ts = now_dt.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    cmds = running_app_names()

    ag_sessions, ag_meta = scan_antigravity(limit=limit, now_ts=now_ts, today_start_ts=today_start_ts, brain_dir=brain_dir)
    cx_sessions, cx_meta = scan_codex(limit=limit, now_ts=now_ts, today_start_ts=today_start_ts, codex_dir=codex_dir)

    all_sessions = ag_sessions + cx_sessions
    all_sessions.sort(key=lambda s: (0 if s["status"] == "running" else 1 if s["status"] == "waiting" else 2, -s["updatedTs"]))

    apps = [
        {
            "id": "antigravity",
            "name": "Antigravity",
            "subtitle": "Gemini Agent",
            "installed": Path("/Applications/Antigravity.app").exists(),
            "running": is_app_running(cmds, ("/Antigravity.app/", "Antigravity")),
            "bundleId": "com.google.antigravity",
            "appPath": "/Applications/Antigravity.app",
            "activeCount": sum(1 for s in ag_sessions if s["status"] == "running"),
            "waitingCount": sum(1 for s in ag_sessions if s["status"] == "waiting"),
            "recentCount": len(ag_sessions),
            "todayTokens": ag_meta["todayTokens"],
            "quota": ag_meta["quota"],
        },
        {
            "id": "codex",
            "name": "Codex",
            "subtitle": "GPT Desktop / CLI",
            "installed": Path("/Applications/ChatGPT.app").exists(),
            "running": is_app_running(cmds, ("/ChatGPT.app/", "codex-app-server", "Codex")),
            "bundleId": "com.openai.codex",
            "appPath": "/Applications/ChatGPT.app",
            "activeCount": sum(1 for s in cx_sessions if s["status"] == "running"),
            "waitingCount": sum(1 for s in cx_sessions if s["status"] == "waiting"),
            "recentCount": len(cx_sessions),
            "todayTokens": cx_meta["todayTokens"],
            "quota": cx_meta["quota"],
        },
        {
            "id": "gemini",
            "name": "Gemini",
            "subtitle": "桌面端",
            "installed": Path("/Applications/Gemini.app").exists(),
            "running": is_app_running(cmds, ("/Gemini.app/", "GeminiMacOS")),
            "bundleId": "com.google.GeminiMacOS",
            "appPath": "/Applications/Gemini.app",
            "activeCount": 0,
            "waitingCount": 0,
            "recentCount": 0,
            "todayTokens": None,
            "quota": {"available": False, "summary": "", "detail": ""},
        },
    ]

    return {
        "scannedAt": now_dt.isoformat(timespec="seconds"),
        "apps": apps,
        "sessions": all_sessions[: limit * 2],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Scan local Antigravity and Codex sessions.")
    parser.add_argument("--limit", type=int, default=16, help="Max sessions per provider")
    parser.add_argument("--detail", type=str, default="", help="Load detail messages for <provider>:<id>")
    args = parser.parse_args()
    if args.detail:
        print(json.dumps(load_session_detail(args.detail), ensure_ascii=False))
        return
    print(json.dumps(scan_all(limit=max(1, min(args.limit, 40))), ensure_ascii=False))


if __name__ == "__main__":
    main()
