import json
import os
import sqlite3
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ai_sessions  # noqa: E402


def _create_mock_codex_dbs(codex_dir: Path, now_ts: float) -> None:
    state_db = codex_dir / "state_5.sqlite"
    conn = sqlite3.connect(state_db)
    conn.execute(
        """
        CREATE TABLE threads (
            id TEXT PRIMARY KEY,
            rollout_path TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            source TEXT NOT NULL,
            model_provider TEXT NOT NULL,
            cwd TEXT NOT NULL,
            title TEXT NOT NULL,
            sandbox_policy TEXT NOT NULL,
            approval_mode TEXT NOT NULL,
            tokens_used INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            git_branch TEXT,
            first_user_message TEXT NOT NULL DEFAULT '',
            model TEXT,
            updated_at_ms INTEGER,
            preview TEXT NOT NULL DEFAULT '',
            recency_at_ms INTEGER NOT NULL DEFAULT 0,
            name TEXT,
            originator TEXT,
            attached_thread_parent_id TEXT
        )
        """
    )
    now_i = int(now_ts)
    now_ms = int(now_ts * 1000)
    rows = [
        ("t-running", "", now_i - 60, now_i - 20, "cli", "openai", "/Users/u/Workspace/Planknot", "Fix radar", "ws", "on", 1200, 0, "main", "Fix radar", "gpt-5", now_ms - 20_000, "preview", now_ms - 20_000, "Radar fix", "cli", None),
        ("t-done", "", now_i - 300, now_i - 90, "vscode", "openai", "/Users/u/Workspace/05-Research", "Paper draft", "ws", "on", 3400, 0, "feat/eval", "Draft intro", "gpt-5", now_ms - 90_000, "old preview", now_ms - 90_000, None, "vscode", None),
        ("t-subagent", "", now_i - 50, now_i - 10, "cli", "openai", "/Users/u/Workspace/Planknot", "Subagent", "ws", "on", 100, 0, "main", "Sub", "gpt-5", now_ms - 10_000, "", now_ms - 10_000, None, "cli", "t-running"),
        ("t-archived", "", now_i - 50, now_i - 10, "cli", "openai", "/Users/u/Workspace/Planknot", "Archived", "ws", "on", 100, 1, "main", "Arch", "gpt-5", now_ms - 10_000, "", now_ms - 10_000, None, "cli", None),
    ]
    conn.executemany(
        "INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        rows,
    )
    conn.commit()
    conn.close()

    (codex_dir / "session_index.jsonl").write_text(
        json.dumps({"id": "t-done", "thread_name": "论文引言润色", "updated_at": "2026-12-19T11:00:00Z"}) + "\n",
        encoding="utf-8",
    )

    hist_db = codex_dir / "thread_history_1.sqlite"
    hconn = sqlite3.connect(hist_db)
    hconn.execute(
        """
        CREATE TABLE thread_turns (
            thread_id TEXT NOT NULL,
            turn_id TEXT NOT NULL,
            rollout_ordinal INTEGER NOT NULL,
            status TEXT NOT NULL,
            final_agent_item_id TEXT,
            PRIMARY KEY (thread_id, turn_id)
        )
        """
    )
    hconn.execute(
        """
        CREATE TABLE thread_items (
            thread_id TEXT NOT NULL,
            turn_id TEXT NOT NULL,
            item_id TEXT NOT NULL,
            rollout_ordinal INTEGER NOT NULL,
            created_at_ms INTEGER NOT NULL,
            item_json TEXT NOT NULL,
            item_type TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (thread_id, turn_id, item_id)
        )
        """
    )
    hconn.execute("INSERT INTO thread_turns VALUES ('t-running', 'turn-1', 1, 'inProgress', NULL)")
    hconn.execute("INSERT INTO thread_turns VALUES ('t-done', 'turn-1', 1, 'completed', 'item-final')")
    hconn.execute(
        "INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            "t-done",
            "turn-1",
            "item-u1",
            1,
            now_ms - 120_000,
            json.dumps({"type": "userMessage", "content": [{"type": "text", "text": "帮我改一下引言"}]}),
            "userMessage",
        ),
    )
    hconn.execute(
        "INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            "t-done",
            "turn-1",
            "item-commentary",
            2,
            now_ms - 100_000,
            json.dumps({"type": "agentMessage", "phase": "commentary", "text": "正在检查文件..."}),
            "agentMessage",
        ),
    )
    hconn.execute(
        "INSERT INTO thread_items VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            "t-done",
            "turn-1",
            "item-final",
            3,
            now_ms - 90_000,
            json.dumps({"type": "agentMessage", "phase": "final_answer", "text": "## 修改完成\n- 压缩了第一段\n- 补齐引用"}),
            "agentMessage",
        ),
    )
    hconn.commit()
    hconn.close()


def test_scan_codex_sqlite_filters_subagents_and_reads_status(tmp_path: Path) -> None:
    now_ts = time.time()
    _create_mock_codex_dbs(tmp_path, now_ts)

    sessions, meta = ai_sessions.scan_codex(limit=10, now_ts=now_ts, today_start_ts=now_ts - 3600, codex_dir=tmp_path)
    assert meta["source"] == "sqlite"
    ids = [s["id"] for s in sessions]
    assert ids == ["t-running", "t-done"]

    by_id = {s["id"]: s for s in sessions}
    assert by_id["t-running"]["status"] == "running"
    assert by_id["t-running"]["title"] == "Radar fix"
    assert by_id["t-running"]["branch"] == "main"
    assert by_id["t-done"]["status"] == "waiting"
    assert by_id["t-done"]["title"] == "论文引言润色"
    assert by_id["t-done"]["branch"] == "feat/eval"
    assert "修改完成" in by_id["t-done"]["lastSnippet"]


def test_load_codex_detail_skips_commentary_when_final_answer_exists(tmp_path: Path) -> None:
    now_ts = time.time()
    _create_mock_codex_dbs(tmp_path, now_ts)

    detail = ai_sessions.load_session_detail("codex:t-done", codex_dir=tmp_path)
    assert detail["provider"] == "codex"
    assert detail["latestReply"]["role"] == "assistant"
    assert "修改完成" in detail["latestReply"]["text"]
    texts = [m["text"] for m in detail["messages"]]
    assert not any("正在检查文件" in t for t in texts)
    assert len(detail["messages"]) == 2


def test_scan_antigravity_and_detail_guard(tmp_path: Path) -> None:
    now_ts = time.time()
    conv_dir = tmp_path / "conv-123" / ".system_generated" / "logs"
    conv_dir.mkdir(parents=True)
    tr = conv_dir / "transcript.jsonl"
    tr.write_text(
        "\n".join(
            [
                json.dumps({"type": "USER_INPUT", "content": "<USER_REQUEST>检查 /Users/u/Workspace/05-Research/paper.tex</USER_REQUEST>", "created_at": "2026-12-19T11:00:00Z"}),
                json.dumps({"type": "PLANNER_RESPONSE", "status": "DONE", "content": "**已修复** 三个公式排版。", "created_at": "2026-12-19T11:01:00Z"}),
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    os.utime(tr, (now_ts - 60, now_ts - 60))

    sessions, _ = ai_sessions.scan_antigravity(limit=10, now_ts=now_ts, today_start_ts=now_ts - 3600, brain_dir=tmp_path)
    assert len(sessions) == 1
    assert sessions[0]["status"] == "waiting"
    assert sessions[0]["workspace"] == "05-Research"
    assert "已修复" in sessions[0]["lastSnippet"]

    detail = ai_sessions.load_session_detail("antigravity:conv-123", brain_dir=tmp_path)
    assert detail["latestReply"]["text"] == "**已修复** 三个公式排版。"

    traversal = ai_sessions.load_session_detail("antigravity:../etc", brain_dir=tmp_path)
    assert traversal["messages"] == []
