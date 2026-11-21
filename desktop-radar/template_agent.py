#!/usr/bin/env python3
"""Local Codex adapter + atomic template installation. CLI is also the agent SDK."""
import argparse
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

import todoctl
from board_templates import validate_template, validate_values

ROOT = Path(__file__).resolve().parent
PRESETS = ROOT / 'templates'


def read_json(path):
    return json.loads(Path(path).read_text())


def install(store, plan, identifier=None):
    """One locked revision for board + all items; failed validation writes nothing."""
    title = plan.get('title')
    if not isinstance(title, str) or not title.strip() or len(title) > 160:
        raise ValueError('板块名称须为 1–160 字')
    template = plan.get('template')
    if template is not None:
        validate_template(template)
    items = plan.get('items', [])
    if not isinstance(items, list) or len(items) > 80:
        raise ValueError('一次最多生成 80 个条目')
    category = plan.get('category', '工具')
    if category not in todoctl.load_categories(store):
        raise ValueError('请选择已有分类')
    board_id = identifier or 'DIY-' + uuid.uuid4().hex[:12].upper()
    with todoctl.locked_store(store):
        data = todoctl.load_store(store)
        if any(t['id'] == board_id for t in data['tasks']):
            return {'boardId': board_id, 'revision': data['revision']}
        stamp = todoctl.now_iso()
        def base(task_id, name, detail=''):
            return {'id': task_id, 'title': name, 'cat': category, 'kind': 'task',
                    'lane': '待核实', 'completed': False, 'detail': detail, 'due': '未设置',
                    'source': '', 'updatedAt': stamp, 'updatedBy': 'Planknot Templates',
                    'timeline': [{'at': stamp, 'kind': 'status', 'title': '从模板创建 · 待核实'}]}
        board = base(board_id, title.strip(), plan.get('description', ''))
        board.update(kind='board', boardType=plan.get('boardType', 'project'))
        if template is not None:
            board['template'] = copy.deepcopy(template)
        created = [board]
        for index, item in enumerate(items):
            if not isinstance(item, dict) or not isinstance(item.get('title'), str) or not item['title'].strip() or len(item['title']) > 160:
                raise ValueError('条目须有名称')
            detail = item.get('detail', '')
            if not isinstance(detail, str) or len(detail) > 6000:
                raise ValueError('条目说明过长')
            child = base(board_id+'-'+str(index+1), item['title'], detail)
            child['project'] = board_id
            if template is not None:
                values = item.get('customValues', {})
                validate_values(template, values)
                child['customValues'] = values
            created.append(child)
        data['tasks'].extend(created)
        data['revision'] += 1
        data['updatedAt'] = stamp
        todoctl.write_store(store, data, actor='Planknot Templates', action='install-template',
                            task_id=board_id, before=None, after={'created': created})
    return {'boardId': board_id, 'revision': data['revision']}


def catalog(store):
    result = [{'id': p.stem, 'name': read_json(p)['title']} for p in sorted(PRESETS.glob('*.json')) if not p.name.endswith('.schema.json')]
    seen = set()
    for board in todoctl.load_store(store)['tasks']:
        template = board.get('template')
        if template and template['id'] not in seen and not board.get('archived'):
            result.append({'id': 'board:'+board['id'], 'name': template['name']+' · 我的模板'})
            seen.add(template['id'])
    return result


def preset(store, key, title, category):
    if key.startswith('board:'):
        board = todoctl.task_by_id(todoctl.load_store(store), key[6:])
        if not board.get('template'):
            raise ValueError('这个板块没有可复用模板')
        plan = {'template': board['template'], 'description': board['template']['description'], 'items': []}
    else:
        if key not in {'application', 'travel', 'project'}:
            raise ValueError('未知模板')
        plan = read_json(PRESETS / (key+'.json'))
    plan.update(title=title or plan.get('title', '新板块'), category=category)
    return install(store, plan)


def codex_path():
    for candidate in [shutil.which('codex'), '/opt/homebrew/bin/codex', '/usr/local/bin/codex', '/Applications/Codex.app/Contents/Resources/codex']:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    raise ValueError('未找到 Codex CLI。请先安装 Codex CLI 并运行 codex login，然后重试。')


def job_path(store, job):
    if len(job) != 32 or any(c not in '0123456789abcdef' for c in job):
        raise ValueError('invalid job id')
    return store.parent / 'template-jobs' / job


def status(store, job):
    folder = job_path(store, job)
    state = read_json(folder/'status.json')
    if state.get('state') == 'running' and state.get('startedAt'):
        started = datetime.fromisoformat(state['startedAt'])
        if (datetime.now(ZoneInfo('Europe/Paris'))-started).total_seconds() > 360:
            state.update(state='failed', message='模板任务未正常返回。请检查本机 Codex 后重试。')
            write_status(folder, state)
    return state


def write_status(folder, state):
    path = folder / 'status.json'
    pending = folder / 'status.pending'
    pending.write_text(json.dumps(state, ensure_ascii=False))
    os.replace(pending, path)


def start(store, request, title, category):
    if not 4 <= len(request.strip()) <= 12000:
        raise ValueError('请用 4–12000 字描述想要的板块')
    binary = codex_path()
    job = uuid.uuid4().hex
    folder = job_path(store, job)
    folder.mkdir(parents=True, mode=0o700)
    (folder / 'request.json').write_text(json.dumps({'request': request, 'title': title, 'category': category, 'codex': binary}, ensure_ascii=False))
    write_status(folder, {'jobId': job, 'state': 'running', 'message': 'Codex 正在设计模板…', 'startedAt': todoctl.now_iso()})
    try:
        with (folder / 'worker.log').open('a') as log:
            subprocess.Popen([sys.executable, str(Path(__file__).resolve()), '--store', str(store), 'worker', '--job', job],
                             stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    except OSError:
        write_status(folder, {'jobId': job, 'state': 'failed', 'message': '无法启动 Codex 任务，请重试。'})
        raise
    return read_json(folder / 'status.json')


def worker(store, job):
    folder = job_path(store, job)
    state = read_json(folder / 'status.json')
    try:
        request = read_json(folder / 'request.json')
        skill = (ROOT / 'skills/planknot-templates/SKILL.md').read_text()
        schema = ROOT / 'templates/agent-output.schema.json'
        prompt = skill + '\n\n当前时间：' + datetime.now(ZoneInfo('Europe/Paris')).isoformat() + '\n用户分类：' + request['category'] + '\n板块名称：' + request['title'] + '\n用户需求：\n' + request['request']
        env = dict(os.environ)
        env.pop('CODEX_THREAD_ID', None)
        with (folder / 'codex.log').open('w') as log:
            result = subprocess.run([request['codex'], 'exec', '--sandbox', 'read-only', '--skip-git-repo-check',
                                     '--ephemeral', '-C', str(folder), '--output-schema', str(schema),
                                     '--output-last-message', str(folder/'result.json'), '--json', '-'],
                                    input=prompt, text=True, stdout=log, stderr=log, env=env, timeout=240)
        if result.returncode:
            raise ValueError('Codex 执行失败。请检查 Codex 登录、模型连接或额度后重试；诊断日志保存在本机模板任务目录。')
        output = read_json(folder / 'result.json')
        template = output['template']
        validate_template(template)
        items = []
        field_types = {f['key']: f['type'] for f in template['fields']}
        for item in output['items']:
            values = {}
            for pair in item['values']:
                key, value = pair['key'], pair['value']
                if key not in field_types or key in values:
                    raise ValueError('Codex 返回了未知或重复字段，请重试')
                kind = field_types[key]
                if value != '' and kind == 'number':
                    value = float(value)
                elif value != '' and kind == 'checkbox':
                    if value not in ('true', 'false'):
                        raise ValueError('Codex 返回的勾选值无效')
                    value = value == 'true'
                values[key] = value
            items.append({'title': item['title'], 'detail': 'AI 建议 · 待确认\n'+item['detail'], 'customValues': values})
        installed = install(store, {'title': request['title'] or output['title'], 'category': request['category'],
                                     'description': template['description'], 'template': template, 'items': items}, 'AI-'+job.upper())
        state.update(state='succeeded', message='模板已生成并加入看板；AI 建议内容请确认。', **installed)
    except subprocess.TimeoutExpired:
        state.update(state='failed', message='Codex 生成超过 4 分钟，已停止。可以简化需求后重试。')
    except (OSError, ValueError, KeyError, TypeError) as error:
        state.update(state='failed', message=str(error)[:500])
    state['finishedAt'] = todoctl.now_iso()
    write_status(folder, state)
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--store', type=Path, default=todoctl.DEFAULT_STORE)
    parser.add_argument('command', choices=['catalog', 'preset', 'start', 'worker', 'status', 'install', 'validate'])
    parser.add_argument('--job', default='')
    parser.add_argument('--request', default='')
    parser.add_argument('--title', default='')
    parser.add_argument('--category', default='工具')
    parser.add_argument('--preset', default='project')
    parser.add_argument('--file', type=Path)
    args = parser.parse_args()
    store = args.store.expanduser().resolve()
    try:
        if args.command == 'catalog':
            result = {'templates': catalog(store), 'codexAvailable': bool(shutil.which('codex') or Path('/opt/homebrew/bin/codex').exists())}
        elif args.command == 'preset':
            result = preset(store, args.preset, args.title, args.category)
        elif args.command == 'start':
            result = start(store, args.request, args.title, args.category)
        elif args.command == 'worker':
            result = worker(store, args.job)
        elif args.command == 'status':
            result = status(store, args.job)
        elif args.command == 'install':
            result = install(store, read_json(args.file))
        else:
            validate_template(read_json(args.file))
            result = {'ok': True}
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(json.dumps({'error': str(error)}, ensure_ascii=False))
        return 1


if __name__ == '__main__':
    sys.exit(main())
