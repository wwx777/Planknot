"""Verify widget refresh after ordinary CLI writes and migrated store lookup."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location('refresh_cli', ROOT / 'todoctl.py')
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)

class WidgetRefreshTests(unittest.TestCase):
    def test_ordinary_update_requests_refresh(self):
        store = Path(tempfile.mkdtemp(prefix='widget-refresh-')) / 'tasks.json'
        store.write_text(json.dumps({'schemaVersion':1,'revision':0,'tasks':[
            {'id':'T','title':'test','cat':'工具','lane':'进行中','completed':False,
             'due':'未设置','risk':''}]}))
        with patch.object(sys, 'argv', ['todoctl', '--store', str(store), 'update', 'T', '--detail', 'changed']), patch.object(cli, 'refresh_widget') as refresh, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(), 0)
            refresh.assert_called_once_with(store.resolve())

    def test_migrated_runtime_app_is_found(self):
        root = Path(tempfile.mkdtemp(prefix='widget-runtime-'))
        checkout = root / 'checkout' / 'desktop-radar'
        runtime = root / 'runtime' / 'desktop-radar'
        checkout.mkdir(parents=True)
        (runtime / 'store').mkdir(parents=True)
        store = runtime / 'store' / 'tasks.json'
        store.write_text('{}')
        (checkout / 'store').symlink_to(runtime / 'store')
        app = runtime / 'native' / 'Planknot.app'
        app.mkdir(parents=True)
        with patch.object(cli, 'ROOT', checkout), patch.object(cli, 'DEFAULT_STORE', checkout / 'store' / 'tasks.json'), patch.object(cli.sys, 'platform', 'darwin'), patch.object(cli.subprocess, 'run') as run:
            cli.refresh_widget(store)
            self.assertEqual(Path(run.call_args.args[0][3]).resolve(), app.resolve())
            run.assert_called_once()

    def test_isolated_store_never_opens_app(self):
        with patch.object(cli.sys, 'platform', 'darwin'), patch.object(cli.subprocess, 'run') as run:
            cli.refresh_widget(Path('/tmp/isolated-widget-store.json'))
            run.assert_not_called()
