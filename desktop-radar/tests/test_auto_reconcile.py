import json
import os
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import auto_reconcile  # noqa: E402
import reconcile_check  # noqa: E402
import todoctl  # noqa: E402


def _make_store(tmp_path: Path) -> Path:
    store = tmp_path / "store" / "tasks.json"
    store.parent.mkdir(parents=True, exist_ok=True)
    paris = ZoneInfo("Europe/Paris")
    old_iso = (datetime.now(paris) - timedelta(days=10)).isoformat(timespec="seconds")
    fresh_iso = (datetime.now(paris) - timedelta(days=1)).isoformat(timespec="seconds")
    data = {
        "schemaVersion": 1,
        "revision": 1,
        "tasks": [
            {
                "id": "T-OLD-DONE",
                "title": "旧的已完成任务",
                "cat": "工具",
                "kind": "task",
                "lane": "已完成",
                "completed": True,
                "archived": False,
                "detail": "done",
                "due": "未设置",
                "source": "",
                "updatedAt": old_iso,
                "updatedBy": "test",
                "timeline": [],
            },
            {
                "id": "T-NEW-DONE",
                "title": "昨天的已完成任务",
                "cat": "工具",
                "kind": "task",
                "lane": "已完成",
                "completed": True,
                "archived": False,
                "detail": "done",
                "due": "未设置",
                "source": "",
                "updatedAt": fresh_iso,
                "updatedBy": "test",
                "timeline": [],
            },
            {
                "id": "T-OPEN",
                "title": "进行中的研究任务",
                "cat": "科研",
                "kind": "task",
                "lane": "进行中",
                "completed": False,
                "archived": False,
                "detail": "旧进展",
                "due": "未设置",
                "source": "",
                "updatedAt": old_iso,
                "updatedBy": "test",
                "timeline": [],
            },
        ],
        "alerts": [],
    }
    store.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return store


def test_auto_archive_only_archives_old_completed(tmp_path: Path) -> None:
    store = _make_store(tmp_path)
    res = todoctl.auto_archive(store, actor="test", days=7)
    assert res["archivedCount"] == 1
    assert res["archivedIds"] == ["T-OLD-DONE"]

    tasks = {t["id"]: t for t in todoctl.load_store(store)["tasks"]}
    assert tasks["T-OLD-DONE"]["archived"] is True
    assert tasks["T-NEW-DONE"]["archived"] is False
    assert tasks["T-OPEN"]["archived"] is False


def test_detect_changes_picks_up_stale_source(tmp_path: Path) -> None:
    store = _make_store(tmp_path)
    src = tmp_path / "research.md"
    src.write_text("# 最新实验\n结果已出\n", encoding="utf-8")
    now_ts = time.time()
    os.utime(src, (now_ts - 10, now_ts - 10))

    data = todoctl.load_store(store)
    for t in data["tasks"]:
        if t["id"] == "T-OPEN":
            t["source"] = str(src)
    store.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    empty_dir = tmp_path / "empty"
    empty_dir.mkdir()
    res = reconcile_check.detect_changes(
        store=store,
        state_path=tmp_path / "state.json",
        since_override=now_ts - 300,
        codex_dir=empty_dir,
        brain_dir=empty_dir,
    )
    assert res["hasChanges"] is True
    assert len(res["staleSources"]) == 1
    assert res["staleSources"][0]["taskId"] == "T-OPEN"


def test_apply_updates_only_touches_existing_tasks(tmp_path: Path) -> None:
    store = _make_store(tmp_path)
    applied = auto_reconcile.apply_updates(
        store,
        [
            {"id": "T-OPEN", "detail": "实验跑完，准备画图", "note": "已完成消融实验", "lane": "", "complete": False},
            {"id": "NON-EXISTENT", "detail": "fake", "note": "", "lane": "", "complete": True},
        ],
    )
    assert applied == ["T-OPEN"]
    tasks = {t["id"]: t for t in todoctl.load_store(store)["tasks"]}
    assert tasks["T-OPEN"]["detail"] == "实验跑完，准备画图"
    assert any("已完成消融实验" in e["title"] for e in tasks["T-OPEN"]["timeline"])
