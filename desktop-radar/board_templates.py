"""Versioned, declarative board extension API. No generated code is executed."""
from datetime import date, time
import math
import re
from urllib.parse import urlsplit

FIELD_TYPES = {'text', 'longtext', 'number', 'date', 'time', 'select', 'checkbox', 'url'}


def validate_template(template):
    if not isinstance(template, dict) or template.get('schemaVersion') != 1:
        raise ValueError('template schemaVersion must be 1')
    if not isinstance(template.get('id'), str) or not re.fullmatch(r'[a-z][a-z0-9-]{0,63}', template['id']):
        raise ValueError('template id must be a lowercase slug')
    for key in ('name', 'description', 'agentInstructions'):
        if not isinstance(template.get(key), str) or len(template[key]) > (6000 if key == 'agentInstructions' else 1000):
            raise ValueError('invalid template '+key)
    if not template['name'].strip():
        raise ValueError('template needs a name')
    if template.get('layout') not in ('board', 'table', 'itinerary', 'timeline'):
        raise ValueError('unsupported template layout')
    fields = template.get('fields')
    if not isinstance(fields, list) or not 1 <= len(fields) <= 20:
        raise ValueError('template needs 1–20 fields')
    keys = set()
    for field in fields:
        if not isinstance(field, dict) or not isinstance(field.get('key'), str) or not re.fullmatch(r'[a-z][A-Za-z0-9_]{0,39}', field['key']) or field['key'] in keys:
            raise ValueError('field keys must be unique identifiers')
        keys.add(field['key'])
        if not isinstance(field.get('label'), str) or not field['label'].strip() or len(field['label']) > 80 or field.get('type') not in FIELD_TYPES:
            raise ValueError('invalid field label or type')
        options = field.get('options', [])
        if not isinstance(options, list) or len(options) > 50 or any(not isinstance(v, str) or not v.strip() or len(v) > 100 for v in options) or len(set(options)) != len(options):
            raise ValueError('invalid field options')
        if field['type'] == 'select' and not options:
            raise ValueError('select needs options')
    for key in ('groupBy', 'sortBy'):
        if template.get(key, '') and template[key] not in keys:
            raise ValueError(key+' must reference a field')
    return template


def validate_values(template, values):
    if not isinstance(values, dict):
        raise ValueError('customValues must be an object')
    fields = {f['key']: f for f in template['fields']}
    if set(values) - set(fields):
        raise ValueError('unknown custom field')
    for key, value in values.items():
        field = fields[key]
        kind = field['type']
        if value == '' or value is None:
            continue
        if kind == 'number':
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(key+' must be a finite number')
        elif kind == 'checkbox':
            if not isinstance(value, bool):
                raise ValueError(key+' must be boolean')
        else:
            if not isinstance(value, str) or len(value) > 6000:
                raise ValueError(key+' must be text (max 6000 characters)')
            if kind == 'select' and value not in field['options']:
                raise ValueError(key+' has invalid option')
            if kind == 'date':
                date.fromisoformat(value)
            if kind == 'time':
                if not re.fullmatch(r'\d{2}:\d{2}', value):
                    raise ValueError(key+' must be HH:MM')
                time.fromisoformat(value)
            if kind == 'url':
                url = urlsplit(value)
                if url.scheme != 'https' or not url.hostname or url.username or url.password:
                    raise ValueError(key+' must be an https URL without credentials')


def validate_task_templates(tasks):
    boards = {t['id']: t for t in tasks if t.get('kind') == 'board'}
    for task in tasks:
        if 'template' in task:
            if task.get('kind') != 'board' or task.get('boardType') == 'application':
                raise ValueError('custom templates belong to project boards')
            validate_template(task['template'])
        if 'customValues' in task:
            board = boards.get(task.get('project'), {})
            if not board.get('template'):
                raise ValueError('customValues require a template board')
            validate_values(board['template'], task['customValues'])
