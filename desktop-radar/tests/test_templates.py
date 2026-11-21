"""Template SDK invariants, isolated stores only."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import board_templates as schema
import template_agent as agent
import todoctl


class Templates(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix='planknot-template-test-'))
        self.store = self.root/'tasks.json'
        self.store.write_text(json.dumps({'schemaVersion':1,'revision':0,'tasks':[]}))
        self.plan = json.loads((agent.PRESETS/'travel.json').read_text())
        self.plan['items'] = [{'title':'参观公园','detail':'建议 · 待确认','customValues':{'day':2,'startTime':'09:30','location':'公园'}}]

    def call(self, *args, ok=True):
        result = subprocess.run([sys.executable,str(agent.ROOT/'todoctl.py'),'--store',str(self.store),*args],capture_output=True,text=True)
        self.assertEqual(result.returncode,0 if ok else 1,result.stderr)
        return json.loads(result.stdout if ok else result.stderr)

    def test_atomic_install_and_idempotent_retry(self):
        first=agent.install(self.store,self.plan,'TRIP')
        self.assertEqual(first['revision'],1)
        data=todoctl.load_store(self.store)
        self.assertEqual(len(data['tasks']),2)
        self.assertEqual(data['tasks'][1]['customValues']['day'],2)
        self.assertFalse(data['tasks'][1]['completed'])
        self.assertEqual(agent.install(self.store,self.plan,'TRIP'),first)

    def test_rejected_items_leave_no_partial_board(self):
        self.plan['items'][0]['customValues']['day']='not a number'
        before=self.store.read_bytes()
        with self.assertRaises(ValueError):agent.install(self.store,self.plan)
        self.assertEqual(self.store.read_bytes(),before)

    def test_edit_values_survives_ordinary_edits_and_invalid_migration_rolls_back(self):
        agent.install(self.store,self.plan,'TRIP')
        self.call('update','TRIP-1','--detail','用户确认的说明')
        self.assertEqual(todoctl.load_store(self.store)['tasks'][1]['customValues']['day'],2)
        self.call('update','TRIP-1','--values-json','{"day":3,"startTime":"10:00"}')
        definition=copy.deepcopy(self.plan['template'])
        definition['fields'][0]['type']='checkbox'
        before=self.store.read_bytes()
        self.call('update','TRIP','--template-json',json.dumps(definition),ok=False)
        self.assertEqual(self.store.read_bytes(),before)

    def test_reuse_template_does_not_copy_private_items(self):
        agent.install(self.store,self.plan,'TRIP')
        result=agent.preset(self.store,'board:TRIP','另一个行程','生活')
        data=todoctl.load_store(self.store)
        self.assertFalse(any(t.get('project')==result['boardId'] for t in data['tasks']))
        self.assertEqual(data['tasks'][-1]['template'],self.plan['template'])

    def test_unknown_fields_nonfinite_numbers_and_bad_urls_are_rejected(self):
        for values in [{'unknown':'x'},{'day':True},{'day':float('nan')},{'startTime':'25:00'},{'booking':'编造选项'}]:
            with self.subTest(values=values),self.assertRaises(ValueError):schema.validate_values(self.plan['template'],values)
        definition=copy.deepcopy(self.plan['template'])
        definition['fields'].append({'key':'link','label':'链接','type':'url','options':[]})
        with self.assertRaises(ValueError):schema.validate_values(definition,{'link':'javascript:alert(1)'})

    def test_preset_application_and_catalog_remain_compatible(self):
        result=agent.preset(self.store,'application','我的申请','科研')
        board=todoctl.task_by_id(todoctl.load_store(self.store),result['boardId'])
        self.assertEqual(board['boardType'],'application')
        self.assertIn('travel',[t['id'] for t in agent.catalog(self.store)])

    def test_worker_failure_persists_state_without_creating_tasks(self):
        job='a'*32
        folder=agent.job_path(self.store,job)
        folder.mkdir(parents=True)
        (folder/'request.json').write_text(json.dumps({'request':'生成行程','title':'旅行','category':'生活','codex':'/fake/codex'}))
        agent.write_status(folder,{'jobId':job,'state':'running'})
        with patch.object(agent.subprocess,'run',return_value=subprocess.CompletedProcess([],1)):
            state=agent.worker(self.store,job)
        self.assertEqual(state['state'],'failed')
        self.assertEqual(todoctl.load_store(self.store)['tasks'],[])

    def test_worker_validates_output_and_installs_suggestions(self):
        job='b'*32
        folder=agent.job_path(self.store,job)
        folder.mkdir(parents=True)
        (folder/'request.json').write_text(json.dumps({'request':'生成行程','title':'旅行','category':'生活','codex':'/fake/codex'}))
        agent.write_status(folder,{'jobId':job,'state':'running'})
        output={'title':'旅行','template':self.plan['template'],'items':[{'title':'公园','detail':'散步','values':[{'key':'day','value':'2'}]}]}
        def run(*args,**kwargs):
            (folder/'result.json').write_text(json.dumps(output))
            return subprocess.CompletedProcess([],0)
        with patch.object(agent.subprocess,'run',side_effect=run):
            state=agent.worker(self.store,job)
        self.assertEqual(state['state'],'succeeded')
        child=todoctl.load_store(self.store)['tasks'][1]
        self.assertEqual(child['customValues']['day'],2)
        self.assertIn('AI 建议',child['detail'])


if __name__=='__main__':unittest.main()
