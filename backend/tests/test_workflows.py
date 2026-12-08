"""V5 acceptance paths against the isolated local adapter; provider calls are mocked."""
import hashlib
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
import httpx
from fastapi import HTTPException
from support import LocalCase, PASSWORD
from db import db
import storage


class WorkflowTests(LocalCase):
    def setUp(self):
        super().setUp()
        self.pid = self.ok(self.client.post('/api/projects', json={'name':'가상 팀'}))['project_id']
        self.base = f'/api/projects/{self.pid}'
        self.draft = dict(title='결과 보고서',assignee_name='가람',completion_rule='LEADER_APPROVAL',
                          subtasks=[dict(title='초안 작성',completion_criterion='본문 준비')])
        self.plan = dict(tasks=[self.draft], base_plan_version=0, base_task_revisions={},
                         project_summary='가상 평가',analysis_source='manual')
        task = self.ok(self.client.post(self.base+'/plans/approve',json=self.plan))['tasks'][0]
        self.task = self.base+'/tasks/'+str(task['task_id'])
        self.item = '/subtasks/'+str(task['subtasks'][0]['subtask_id'])
        self.invite = self.ok(self.client.post(self.base+'/invites'))['token']

    def ok(self, response):
        self.assertEqual(response.status_code, 200, response.text[:500])
        return response.json()

    def join(self, client, username, name):
        return client.post('/api/auth/register', json={'username':username,'kakao_name':name,
                          'password':PASSWORD,'invite_token':self.invite})

    def detail(self):
        return self.ok(self.client.get(self.task))

    def change(self, client, method, path, body, status=200):
        revision = self.detail()['revision']
        res = client.request(method,self.task+path,json={'expected_revision':revision,**body})
        self.assertEqual(res.status_code,status,res.text[:400])

    def upload(self, content, name='결과.txt'):
        return self.client.post(self.task+'/deliverables',files={'file':(name,content)},
                                data={'expected_revision':self.detail()['revision']})

    def test_approval_request_changes_resubmit_and_access_revocation(self):
        member = self.new_client()
        self.ok(self.join(member,'member1','가람'))
        mid = self.ok(member.get('/api/auth/status'))['user']['id']
        self.assertEqual(member.get(self.task).status_code,200)   # v9.1: '가람' is in the plan, linked at signup
        self.ok(self.client.post(self.base+'/team/unmap',json={'alias':'가람'}))
        self.assertEqual(member.get(self.task).status_code,403)
        self.ok(self.client.post(self.base+'/team/map',json={'alias':'가람','user_id':mid}))
        self.change(member,'PATCH',self.item,{'done':True})
        self.assertEqual(self.detail()['progress']['percent'],100)
        self.change(member,'POST','/submit',{},409)
        file_id=self.ok(self.upload(b'%PDF-1.4\nfictional','결과.pdf'))['id']
        download=self.task+f'/deliverables/{file_id}'
        self.assertEqual(member.get(download).content,b'%PDF-1.4\nfictional')
        self.change(member,'POST','/submit',{})
        waiting=self.detail()
        self.assertEqual(waiting['status'],'PENDING_REVIEW')
        decision={'decision':'request_changes','submission_id':waiting['latest_submission']['id']}
        self.change(member,'POST','/review',decision,403)
        self.change(self.client,'POST','/review',decision,422)
        self.change(self.client,'POST','/review',{**decision,'comment':'표 추가'})
        self.assertEqual(self.detail()['change_reason'],'표 추가')
        self.change(member,'POST','/submit',{})
        self.change(self.client,'POST','/review',{**decision,'decision':'approve'},409)
        self.change(self.client,'POST','/review',{'decision':'approve','submission_id':self.detail()['latest_submission']['id']})
        self.assertEqual(self.detail()['status'],'COMPLETED')
        self.change(member,'PATCH',self.item,{'done':False},409)
        self.change(member,'PATCH',self.item,{'done':False,'reopen':True})
        self.assertEqual(self.detail()['status'],'TODO')
        self.ok(self.client.post(self.base+'/team/unmap',json={'alias':'가람'}))
        self.assertEqual(member.get(download).status_code,403)
        self.ok(self.client.post(self.base+'/team/remove',json={'user_id':mid}))
        self.assertEqual(member.get(self.base+'/dashboard').status_code,404)

    def test_plan_conflict_preserves_ids_checks_and_files(self):
        initial=self.ok(self.client.get(self.base+'/plans/current'))
        self.change(self.client,'PATCH',self.item,{'done':True})
        file_id=self.ok(self.upload(b'draft'))['id']
        old={**self.plan,'tasks':initial['tasks'],'base_plan_version':1,'base_task_revisions':initial['base_task_revisions']}
        self.assertEqual(self.client.post(self.base+'/plans/approve',json=old).status_code,409)
        fresh=self.ok(self.client.get(self.base+'/plans/current'))
        tasks=[dict(fresh['tasks'][0],title='보고서 최종본'),dict(title='발표 자료')]
        new=dict(old,tasks=tasks,base_task_revisions=fresh['base_task_revisions'])
        saved=self.ok(self.client.post(self.base+'/plans/approve',json=new))
        self.assertEqual(saved['tasks'][0]['task_id'],initial['tasks'][0]['task_id'])
        d=self.detail()
        self.assertTrue(d['subtasks'][0]['done'])
        self.assertEqual(d['deliverables'][0]['id'],file_id)
        self.assertEqual(self.client.post(self.base+'/plans/approve',json=new).status_code,409)
        pid2=self.ok(self.client.post('/api/projects',json={'name':'두 번째 팀'}))['project_id']
        other=f'/api/projects/{pid2}'
        self.assertEqual(self.client.post(other+'/plans/approve',json=new).status_code,409)
        self.assertEqual(self.ok(self.client.get(other+'/plans/current'))['tasks'],[])
        latest=self.ok(self.client.get(self.base+'/plans/current'))
        self.ok(self.client.post(self.base+'/plans/approve',json=dict(new,base_plan_version=2,
                base_task_revisions=latest['base_task_revisions'],tasks=latest['tasks'][1:])))
        self.assertEqual(self.client.get(self.task).status_code,404)

    def test_three_completion_rules_and_weighted_progress(self):
        entries=[dict(title=f'업무 {i}',completion_rule=rule,subtasks=[
                 dict(title=f'항목 {j}',completion_criterion='확인') for j in range(n)])
                 for i,(rule,n) in enumerate([('CHECKLIST',3),('DELIVERABLE',5),('LEADER_APPROVAL',0)])]
        plan=self.ok(self.client.get(self.base+'/plans/current'))
        created=self.ok(self.client.post(self.base+'/plans/approve',json=dict(self.plan,tasks=entries,
              base_plan_version=1,base_task_revisions=plan['base_task_revisions'])))['tasks']
        for row,checks in zip(created,[3,1,0]):
            self.task=self.base+'/tasks/'+str(row['id'])
            for s in row['subtasks'][:checks]:
                self.change(self.client,'PATCH','/subtasks/'+str(s['subtask_id']),{'done':True})
        self.assertIsNone(self.detail()['progress']['percent'])
        progress=self.ok(self.client.get(self.base+'/dashboard'))['progress']
        self.assertEqual((progress['done'],progress['total'],progress['percent'],progress['final_completed_tasks']),(4,8,50,1))
        self.task=self.base+'/tasks/'+str(created[1]['id'])
        for s in created[1]['subtasks'][1:]:
            self.change(self.client,'PATCH','/subtasks/'+str(s['subtask_id']),{'done':True})
        self.assertNotEqual(self.detail()['status'],'COMPLETED')
        self.change(self.client,'POST','/deliverables/link',{'url':'https://example.org/report'})
        self.assertEqual(self.detail()['status'],'COMPLETED')

    def test_two_invites_race_for_eighth_seat(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            for i in range(6):
                self.ok(self.join(self.new_client(),f'user_{i}',f'팀원{i}'))
            clients=[self.new_client(),self.new_client()]
            gate=threading.Barrier(2)
            def attempt(i):
                gate.wait(timeout=10)
                return self.join(clients[i],f'last_{i}',f'후보{i}').status_code
            results=list(pool.map(attempt,[0,1]))
        self.assertEqual(sorted(results),[200,409])
        self.assertEqual(len(self.ok(self.client.get(self.base+'/team'))['members']),8)
        with db() as c:
            self.assertEqual(c.execute("SELECT count(*) AS n FROM users WHERE username LIKE 'last_%'").fetchone()['n'],1)

    def test_file_limits_and_download_hash(self):
        self.assertEqual(self.upload(b'').status_code,400)
        self.assertEqual(self.upload(b'x','fake.pdf').status_code,400)
        self.assertEqual(self.upload(b'x','fake.exe').status_code,400)
        limit=20*1024**2
        self.assertEqual(self.upload(b'x'*(limit+1)).status_code,413)
        blob=b'x'*limit
        fid=self.ok(self.upload(blob))['id']
        download=self.client.get(self.task+f'/deliverables/{fid}')
        self.assertEqual(hashlib.sha256(download.content).digest(),hashlib.sha256(blob).digest())
        with patch.dict(os.environ,{'TEAMPLAN_MAX_STORAGE_MB':'20'}):
            self.assertEqual(self.upload(b'z').status_code,413)
        for i in range(4):
            self.ok(self.upload(str(i).encode()))
        self.assertEqual(self.upload(b'sixth').status_code,409)

    def test_pending_upload_conflict_and_cleanup(self):
        started,finish=threading.Event(),threading.Event()
        original=storage.object_action
        def delayed(method,key,data=None):
            if method=='POST':
                started.set()
                if not finish.wait(10): raise RuntimeError('test timeout')
            return original(method,key,data)
        with patch.object(storage,'object_action',delayed), ThreadPoolExecutor(1) as pool:
            future=pool.submit(self.upload,b'held')
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(self.upload(b'second').status_code,409)
                self.change(self.client,'PATCH',self.item,{'done':True})
            finally:
                finish.set()
            self.assertEqual(future.result().status_code,409)
        self.assertEqual(self.detail()['deliverables'],[])
        self.assertFalse(any(p.is_file() for p in storage.local_directory.rglob('*')))
        with db() as c:
            self.assertEqual(c.execute('SELECT status FROM deliverables').fetchone()['status'],'removed')

    def test_origin_job_ownership_and_limits(self):
        guest=self.new_client()
        payload={'messages':[{'id':'m0001','speaker':'가람','content':'보고서 작성'}],'consent_version':'v5-reviewed'}
        self.assertEqual(guest.post('/api/analyze',json=payload).status_code,401)
        self.assertEqual(self.client.post('/api/analyze',json=payload,headers={'Origin':'https://example.org'}).status_code,403)
        self.assertEqual(self.client.post('/api/analyze',json=dict(payload,consent_version='')).status_code,422)
        import main
        with patch.dict(main.JOBS,{'mine':{'owner':self.ok(self.client.get('/api/auth/status'))['user']['id'],
                    'finished_at':None,'status':'done','done':1,'total':1,'error':None,'result':{'test':True}}}):
            self.ok(self.join(guest,'other_user','다른 팀원'))
            self.assertEqual(guest.get('/api/analyze/mine').status_code,404)
            self.assertEqual(guest.delete('/api/analyze/mine').status_code,404)
            self.assertTrue(self.ok(self.client.get('/api/analyze/mine'))['result']['test'])
        with patch.dict(os.environ,{'GEMINI_API_KEY':'test-only'}):
            self.change(self.client,'POST','/guide',{'consent_version':'v5-reviewed'},429)

    def test_suggestions_guide_cache_and_failed_refresh_preserve_task(self):
        idea={'title':'목차 정리','completion_criterion':'항목 세 개'}
        guide={'task_type':'보고서','guide':'내용을 정리합니다.','next_action':'목차 검토',
               'search_keywords':[],'cautions':[]}
        values=[{'recommendations':[{'client_task_id':'draft-0','subtasks':[idea]}]},
                {'subtasks':[idea,idea]},guide,{'wrong':'invalid guide'}]
        async def provider(client,url,**kwargs):
            return httpx.Response(200,request=httpx.Request('POST',url),
                   json={'candidates':[{'content':{'parts':[{'text':json.dumps(values.pop(0))}]}}]})
        body={'consent_version':'v5-reviewed','expected_revision':self.detail()['revision']}
        with patch.dict(os.environ,{'GEMINI_API_KEY':'test-only'}),patch('assistant.limited_post',provider):
            req={'consent_version':'v5-reviewed','project_summary':'가상 팀','tasks':[{'client_task_id':'draft-0','title':'보고서'}]}
            self.assertEqual(len(self.ok(self.client.post('/api/assist/initial',json=req))['recommendations']),1)
            self.assertEqual(self.ok(self.client.post(self.task+'/subtask-suggestions',json=body))['subtasks'],[idea])
            self.assertEqual(self.ok(self.client.post(self.task+'/guide',json=body))['guide'],guide)
            self.assertEqual(self.ok(self.client.post(self.task+'/guide',json=body))['source'],'cache')
            self.assertEqual(self.client.post(self.task+'/guide',json=dict(body,force_refresh=True)).status_code,503)
        self.assertEqual(self.ok(self.client.get(self.task+'/guide'))['guide'],guide)
        self.assertEqual(len(self.detail()['subtasks']),1)
        self.assertEqual(self.detail()['revision'],body['expected_revision'])

    def test_txt_size_empty_and_binary_input(self):
        for data,status in [(b'',400),(b'abc\x00',400),(b'a'*(1024**2+1),413)]:
            response=self.client.post('/api/parse',files={'file':('chat.txt',data)})
            self.assertEqual(response.status_code,status)

    def test_failed_logins_are_counted(self):
        guest=self.new_client()
        body={'username':'attempted','password':'wrong-password'}
        for i in range(25):
            self.assertEqual(guest.post('/api/auth/login',json=body).status_code,401)
        self.assertEqual(guest.post('/api/auth/login',json=body).status_code,429)
