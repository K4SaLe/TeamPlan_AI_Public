"""V6 contract tests. Uses the same SQL and endpoints in SQLite and PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
import os
import sqlite3
import json
import asyncio
import cache
import main
import storage
import ai
from cleanup_project_files import clean_project
from fastapi import HTTPException
from support import LocalCase, PASSWORD, ORIGIN
from db import db
from migrate import SCHEMA
import work_adapter


class V6Tests(LocalCase):
    def ok(self,r):
        self.assertEqual(r.status_code,200,r.text[:400])
        return r.json()

    def body(self):
        return dict(name='동일 이름 허용',project_summary='목표',kakao_name='담당',analysis_source='manual',
                    request_id=str(uuid4()),tasks=[dict(title='보고서 작성',assignee_name='담당',
                    approved_evidence_summary='팀장 확인 문구',subtasks=[dict(title='요약',completion_criterion='문서 제출')])])

    def create(self,body=None):
        return self.ok(self.client.post('/api/projects/approve-new',json=body or self.body()))

    def register(self,pid,name='참가자',uid='member_a'):
        client=self.new_client()
        token=self.ok(self.client.post(f'/api/projects/{pid}/invites'))['token']
        self.ok(client.post('/api/auth/register',json=dict(username=uid,kakao_name=name,password=PASSWORD,invite_token=token)))
        return client

    def delete(self,pid,rev=1):
        return self.client.request('DELETE',f'/api/projects/{pid}',json={'expected_revision':rev,'confirm_name':'동일 이름 허용'})

    def test_invalid_first_plans_never_create_a_project(self):
        for key, value in [('title','  '),('due_date','2026-02-30'),('needs_review',True),
                           ('subtasks',[dict(title='',completion_criterion=' ')])]:
            body=self.body();body['tasks'][0][key]=value
            r=self.client.post('/api/projects/approve-new',json=body)
            self.assertEqual(r.status_code,422)
            errors=r.json()['detail']
            self.assertTrue(all(isinstance(e['loc'],list) and 'input' not in e and e['msg'] for e in errors))
        b=self.body();b['tasks']*=2
        self.assertEqual(self.client.post('/api/projects/approve-new',json=b).status_code,422)
        self.assertFalse(self.ok(self.client.get('/api/home'))['projects'])

    def test_rollback_after_write_and_retry_same_key(self):
        b=self.body()
        import task_management
        save=task_management.save_plan
        def fail(*args):
            save(*args)
            raise HTTPException(503,'시험 장애')
        with patch.object(task_management,'save_plan',fail):
            self.assertEqual(self.client.post('/api/projects/approve-new',json=b).status_code,503)
        with db() as c:
            for table in ['projects','members','tasks','subtasks','plan_versions','plan_requests','alias_mappings']:
                self.assertEqual(c.execute('SELECT count(*) AS n FROM '+table).fetchone()['n'],0)
        self.assertEqual(self.create(b)['version'],1)
        self.assertEqual(self.create(b),self.create(b))

    def test_parallel_replay_and_distinct_same_name(self):
        clients=[self.new_client(),self.new_client()]
        for c in clients:
            self.ok(c.post('/api/auth/login',json=dict(username='tester',password=PASSWORD)))
        b=self.body();gate=Barrier(2)
        def send(c):
            gate.wait(timeout=10)
            return self.ok(c.post('/api/projects/approve-new',json=b))
        with ThreadPoolExecutor(2) as pool:
            a,z=pool.map(send,clients)
        self.assertEqual(a,z)
        self.assertEqual(self.client.post('/api/projects/approve-new',json=dict(b,name='다른 요청')).status_code,409)
        self.assertNotEqual(self.create()['project_id'],a['project_id'])
        self.assertEqual(len(self.ok(self.client.get('/api/home'))['projects']),2)

    def test_accounts_rename_reauth_and_recycled_name(self):
        pid=self.create()['project_id']
        member=self.register(pid)
        acct='/api/account'
        self.assertEqual(self.client.patch(acct,json=dict(username='member_a',current_password=PASSWORD)).status_code,409)
        self.assertEqual(self.client.patch(acct,json=dict(username='new_name',current_password='wrong')).status_code,401)
        before=self.ok(self.client.get('/api/auth/status'))['user']['id']
        info=self.ok(self.client.patch(acct,json=dict(username='new_name',display_name='새 이름',current_password=PASSWORD)))
        self.assertEqual((before,True),(info['id'],info['relogin']))
        self.assertEqual(self.client.get('/api/home').status_code,401)
        self.ok(self.client.post('/api/auth/login',json=dict(username='new_name',password=PASSWORD)))
        self.assertEqual(self.ok(self.client.get('/api/auth/status'))['user']['project_id'],pid)
        alt=self.register(pid,'새 사용자','tester')
        payload={'messages':[dict(id='m1',speaker='A',content='가상')],'consent_version':'v5-reviewed'}
        self.assertEqual(alt.post('/api/analyze',json=payload).status_code,403)
        self.assertEqual(self.client.post('/api/analyze',json=payload).status_code,503)
        self.assertFalse(self.ok(member.get('/api/auth/status'))['user']['display_name']=='새 이름')

    def test_password_invalidates_all_sessions(self):
        other=self.new_client()
        self.ok(other.post('/api/auth/login',json=dict(username='tester',password=PASSWORD)))
        self.ok(self.client.post('/api/account/password',json=dict(current_password=PASSWORD,new_password='changed-only-for-tests')))
        for c in (self.client,other):
            self.assertEqual(c.get('/api/home').status_code,401)
        self.assertEqual(other.post('/api/auth/login',json=dict(username='tester',password=PASSWORD)).status_code,401)
        self.ok(other.post('/api/auth/login',json=dict(username='tester',password='changed-only-for-tests')))

    def test_alias_and_account_deletion_block_access_keep_team_history(self):
        body=self.body();body['tasks'][0]['assignee_name']='참가자'
        result=self.create(body);pid=result['project_id'];pr=f'/api/projects/{pid}'
        t=pr+'/tasks/'+str(result['tasks'][0]['id'])
        member=self.register(pid)
        mid=self.ok(member.get('/api/auth/status'))['user']['id']
        self.ok(self.client.post(pr+'/team/map',json=dict(alias='참가자',user_id=mid)))
        revision=self.ok(member.get(t))['revision']
        fid=self.ok(member.post(t+'/deliverables',files={'file':('sample.txt',b'work')},data=dict(expected_revision=revision)))['id']
        url=t+'/deliverables/'+str(fid)
        self.assertEqual(member.patch(pr+'/me/kakao-name',json={'kakao_name':'담당'}).status_code,409)
        self.ok(member.patch(pr+'/me/kakao-name',json={'kakao_name':'바뀐 이름'}))
        self.assertEqual(member.get(t).status_code,403)
        self.assertEqual(member.get(url).status_code,403)
        pw=dict(current_password=PASSWORD,confirm='계정 삭제')
        self.assertEqual(self.client.request('DELETE','/api/account',json=pw).status_code,409)
        with patch.dict(main.JOBS,{'member-job':{'owner':mid,'finished_at':None}}),patch.object(cache,'owner',__import__('contextvars').ContextVar('owner',default=mid)):
            cache.write('key',{'dummy':True})
            self.ok(member.request('DELETE','/api/account',json=pw))
            self.assertNotIn('member-job',main.JOBS)
            cache.write('late',{'dummy':True})
            with db() as c:
                self.assertEqual(c.execute('SELECT count(*) AS n FROM analysis_cache WHERE owner_user_id=%s',(mid,)).fetchone()['n'],0)
                self.assertIsNotNone(c.execute('SELECT deleted_at FROM users WHERE id=%s',(mid,)).fetchone()['deleted_at'])
        self.assertEqual(member.get('/api/home').status_code,401)
        self.assertEqual(member.post('/api/auth/login',json=dict(username='member_a',password=PASSWORD)).status_code,401)
        self.assertEqual(self.client.get(url).content,b'work')

    def test_project_metadata_and_soft_deletion(self):
        result=self.create();pid=result['project_id'];pr=f'/api/projects/{pid}';tid=result['tasks'][0]['id']
        member=self.register(pid)
        guide_url=f'{pr}/tasks/{tid}/guide'
        async def mock_guide(kind,data,schema,force):
            self.assertEqual(data['evidence_summary'],'팀장 확인 문구')
            self.assertEqual(data['project_summary'],'목표')
            return {'task_type':'보고서','guide':'문서 작성','next_action':'목차 확인','search_keywords':[],'cautions':[]},'mock'
        with patch('assistant.generate',mock_guide):
            self.ok(self.client.post(guide_url,json={'expected_revision':result['tasks'][0]['revision'],'consent_version':'v5-reviewed'}))
        self.assertFalse(self.ok(self.client.get(guide_url))['stale'])
        meta=dict(name='변경 프로젝트',summary='새 목표',expected_revision=1)
        self.assertEqual(member.patch(pr,json=meta).status_code,403)
        self.ok(self.client.patch(pr,json=meta))
        self.assertTrue(self.ok(self.client.get(guide_url))['stale'])
        self.assertEqual(self.client.patch(pr,json=meta).status_code,409)
        cur=self.ok(self.client.get(pr+'/plans/current'))
        self.assertEqual((cur['version'],cur['tasks'][0]['id'],cur['project_summary']),(1,tid,'새 목표'))
        with db() as c:
            self.assertEqual(c.execute('SELECT project_summary FROM plan_versions WHERE project_id=%s',(pid,)).fetchone()['project_summary'],'목표')
        token=self.ok(self.client.post(pr+'/invites'))['token']
        self.ok(self.client.request('DELETE',pr,json=dict(expected_revision=2,confirm_name=meta['name'])))
        self.assertEqual(self.client.get('/api/invites/check',params={'token':token}).status_code,400)
        for client in (member,self.client):
            self.assertEqual(self.ok(client.get('/api/home'))['projects'],[])
            for path in ['/dashboard','/plans/current','/team','/tasks/mine',f'/tasks/{tid}',f'/tasks/{tid}/guide',f'/tasks/{tid}/deliverables/1']:
                self.assertEqual(client.get(pr+path).status_code,404,path)
        empty=self.ok(self.client.post('/api/projects',json={'name':'동일 이름 허용'}))['project_id']
        self.ok(self.delete(empty))

    def test_cleanup_dry_run_failure_retry_and_active_project(self):
        result=self.create();pid=result['project_id'];task=result['tasks'][0]
        data=self.ok(self.client.post(f'/api/projects/{pid}/tasks/{task["id"]}/deliverables',files={'file':('file.txt',b'abc')},data={'expected_revision':task['revision']}))
        with self.assertRaises(ValueError): clean_project(pid,True,True)
        self.ok(self.delete(pid))
        self.assertEqual(clean_project(pid)['count'],1)
        with self.assertRaises(ValueError): clean_project(pid,True)
        with patch('storage.object_action',side_effect=OSError('test')):
            self.assertEqual(clean_project(pid,True,True)['failed_ids'],[data['id']])
        with db() as c:
            self.assertEqual(c.execute("SELECT sum(size_bytes) AS n FROM deliverables WHERE status<>'removed'").fetchone()['n'],3)
        self.assertFalse(clean_project(pid,True,True)['failed_ids'])
        self.assertEqual(clean_project(pid)['count'],0)

    def test_evidence_contract_merge_and_commit(self):
        def candidate(text=None):
            v=dict(title='보고서 작성',assignee_name='담당',due_date=None,deliverable=None,evidence_ids=['m1'],needs_review=False,review_question=None,change_note=None)
            return ai.TaskCandidate(**v,**({'evidence_summary':text} if text is not None else {}))
        self.assertEqual(candidate().evidence_summary,'')
        async def reply(context,core):
            return json.dumps({'classifications':[dict(message_id='m1',label='WORK')],'tasks':[candidate('보고서 작성 합의').model_dump()],'notes':[]})
        with patch.object(ai,'_generate_gemini_json',reply):
            result=asyncio.run(ai.analyze([ai.Message(id='m1',speaker='담당',content='보고서 작성')],use_cache=False))
        self.assertEqual(result.tasks[0].evidence_summary,'보고서 작성 합의')
        # Segments describe their own messages, so different wording is kept, not treated as a conflict
        # (a real contradiction is flagged by the model's needs_review, which merge_tasks keeps).
        joined=ai.merge_tasks([candidate('발표 합의'),candidate('발표 보류')])[0]
        self.assertEqual(joined.evidence_summary,'발표 합의 / 발표 보류')
        b=self.body();b['tasks'][0].update(result.tasks[0].model_dump(),reviewed=True,approved_evidence_summary='팀장이 수정한 근거')
        r=self.create(b)
        self.assertEqual(r['tasks'][0]['approved_evidence_summary'],'팀장이 수정한 근거')

    def test_ready_v2_no_demo_and_signup_code(self):
        self.ok(self.client.get('/api/ready'))
        self.assertEqual(self.client.post('/api/work-demo').status_code,404)
        c=self.new_client()
        self.assertIsNone(self.ok(c.get('/api/auth/status'))['user'])
        self.assertEqual(c.post('/api/auth/signup',json=dict(username='outside',password=PASSWORD,display_name='A',signup_code='wrong')).status_code,403)

    def test_v1_upgrade_and_repeat_preserves_existing_record(self):
        if os.getenv('TEAMPLAN_TEST_DATABASE_URL'):
            import psycopg
            from psycopg import sql
            from migrate import apply_pending
            with psycopg.connect(os.environ['TEAMPLAN_TEST_DATABASE_URL']) as c:
                schema=sql.Identifier('upgrade_test_'+uuid4().hex)
                c.execute(sql.SQL('CREATE SCHEMA {}').format(schema))
                c.execute(sql.SQL('SET LOCAL search_path TO {},pg_catalog').format(schema))
                c.execute(SCHEMA.read_text())
                c.execute("INSERT INTO users(username,display_name,salt,password_hash) VALUES('v1','기존','','')")
                c.execute("INSERT INTO projects(name,leader_id) VALUES('기존 계획',1)")
                c.execute("INSERT INTO plan_versions VALUES(1,1,1,CURRENT_TIMESTAMP,'[]','기존 목표','manual')")
                for _ in range(2):
                    apply_pending(c,c.execute('SELECT max(version) FROM schema_version').fetchone()[0])
                self.assertEqual(c.execute('SELECT p.id,p.deleted_at,v.project_summary FROM projects p JOIN plan_versions v ON v.project_id=p.id').fetchone(),(1,None,'기존 목표'))
                c.rollback()
        else:
            with TemporaryDirectory() as path:
                raw=sqlite3.connect(Path(path)/'work-v5.sqlite3')
                with raw:
                    raw.executescript(SCHEMA.read_text().replace('integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY','INTEGER PRIMARY KEY AUTOINCREMENT'))
                    raw.execute("INSERT INTO users(username,display_name,salt,password_hash) VALUES('v1','기존','','')")
                    raw.execute("INSERT INTO projects(name,leader_id) VALUES('기존 계획',1)")
                    raw.execute("INSERT INTO plan_versions VALUES(1,1,1,CURRENT_TIMESTAMP,'[]','기존 목표','manual')")
                work_adapter.enable(path);work_adapter.enable(path)
                self.assertEqual(raw.execute('SELECT p.id,p.deleted_at,v.project_summary FROM projects p JOIN plan_versions v ON v.project_id=p.id').fetchone(),(1,None,'기존 목표'))
                raw.close()
