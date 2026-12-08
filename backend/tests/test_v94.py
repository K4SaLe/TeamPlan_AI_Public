"""v9.4: '*' lets every signed-in account use AI; the dashboard says how many files a task has."""
import os
from unittest.mock import patch
from fastapi import HTTPException
from support import LocalCase, PASSWORD
import ai_access
from db import db


class AllowEveryoneTests(LocalCase):
    def plan(self):
        plan = dict(name='v94 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000094',
                    project_summary='', analysis_source='manual',
                    tasks=[dict(title='자료 조사', assignee_name='가람', completion_rule='DELIVERABLE')])
        return self.client.post('/api/projects/approve-new', json=plan).json()['project_id']

    def test_star_allows_any_live_account_and_empty_blocks_all(self):
        pid = self.plan()
        token = self.client.post(f'/api/projects/{pid}/invites').json()['token']
        member = self.new_client()
        self.assertEqual(member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)
        uid = member.get('/api/auth/status').json()['user']['id']
        with db() as c:
            with patch.dict(os.environ, {'TEAMPLAN_AI_ALLOWED_USER_IDS': ''}):
                with self.assertRaises(HTTPException):
                    ai_access.check_allowed(c, uid)
            with patch.dict(os.environ, {'TEAMPLAN_AI_ALLOWED_USER_IDS': '*'}):
                ai_access.check_allowed(c, uid)          # member of any project, not listed by ID
                with self.assertRaises(HTTPException):
                    ai_access.check_allowed(c, 999999)   # no such account
            with patch.dict(os.environ, {'TEAMPLAN_AI_ALLOWED_USER_IDS': f' {uid} , 3'}):
                ai_access.check_allowed(c, uid)

    def test_dashboard_reports_deliverable_count(self):
        pid = self.plan()
        task = self.client.get(f'/api/projects/{pid}/dashboard').json()['tasks'][0]
        self.assertEqual(task['deliverable_count'], 0)
        detail = self.client.get(f"/api/projects/{pid}/tasks/{task['id']}").json()
        self.assertEqual(self.client.post(f"/api/projects/{pid}/tasks/{task['id']}/deliverables/link",
                         json={'url': 'https://example.com/report', 'expected_revision': detail['revision']}).status_code, 200)
        task = self.client.get(f'/api/projects/{pid}/dashboard').json()['tasks'][0]
        self.assertEqual(task['deliverable_count'], 1)


class SubmitApprovalTests(LocalCase):
    """v9.5: a task without a checklist is done by 결과물(또는 완료 메모) 제출 -> 팀장 승인."""
    def setUp(self):
        super().setUp()
        plan = dict(name='제출 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000095',
                    project_summary='', analysis_source='manual',
                    tasks=[dict(title='교수님께 메일', assignee_name='가람', completion_rule='LEADER_APPROVAL'),
                           dict(title='발표 리허설', assignee_name='테스트', completion_rule='LEADER_APPROVAL')])
        self.pid = self.client.post('/api/projects/approve-new', json=plan).json()['project_id']
        token = self.client.post(f'/api/projects/{self.pid}/invites').json()['token']
        self.member = self.new_client()
        self.assertEqual(self.member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)
        self.ids = {t['title']: t['id'] for t in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}

    def detail(self, title):
        return self.client.get(f"/api/projects/{self.pid}/tasks/{self.ids[title]}").json()

    def submit(self, who, title, note='', status=200):
        res = who.post(f"/api/projects/{self.pid}/tasks/{self.ids[title]}/submit",
                       json={'expected_revision': self.detail(title)['revision'], 'note': note})
        self.assertEqual(res.status_code, status, res.text[:300])
        return res.json()

    def test_member_submits_a_note_and_the_leader_approves(self):
        self.assertEqual(self.detail('교수님께 메일')['status'], 'TODO')
        self.submit(self.member, '교수님께 메일', '', 409)            # nothing to hand in yet
        self.submit(self.member, '교수님께 메일', '11/30 메일 보냄, 답장 대기')
        d = self.detail('교수님께 메일')
        self.assertEqual(d['status'], 'PENDING_REVIEW')
        self.assertEqual(d['latest_submission']['note'], '11/30 메일 보냄, 답장 대기')
        res = self.client.post(f"/api/projects/{self.pid}/tasks/{self.ids['교수님께 메일']}/review",
                               json={'expected_revision': d['revision'], 'decision': 'approve', 'submission_id': d['latest_submission']['id']})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(self.detail('교수님께 메일')['status'], 'COMPLETED')

    def test_leader_own_task_completes_on_submit(self):
        self.assertTrue(self.submit(self.client, '발표 리허설', '리허설 2회 완료').get('completed'))
        self.assertEqual(self.detail('발표 리허설')['status'], 'COMPLETED')


import test_v92   # module import, so its test classes are not collected a second time here
from test_v92 import FakeGemini


class MemberSummaryTests(test_v92.ChatSummaryTests):
    """v9.5.1: any member (with AI allowed) can make the shared chat summary, not only the leader."""
    def test_member_makes_the_chat_summary(self):
        FakeGemini(self, self.ANSWER)
        with patch.dict(os.environ, {'TEAMPLAN_AI_ALLOWED_USER_IDS': '*', 'TEAMPLAN_AI_DAILY_LIMIT': '10', 'TEAMPLAN_AI_USER_DAILY_LIMIT': '10'}):
            r = self.member.post(self.path, json={'consent_version': 'v5-reviewed', 'messages': self.sent()})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.client.get(self.path).json()['summary']['next_actions'], ['테스트: 표 정리'])


class LegacyRuleTests(LocalCase):
    """v9.6: a pre-v9.5 task (CHECKLIST rule, no checklist) can be submitted and approved, and saving a new plan
    that only relabels its rule keeps the approval and any pending review."""
    def setUp(self):
        super().setUp()
        plan = dict(name='예전 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000096',
                    project_summary='', analysis_source='manual',
                    tasks=[dict(title='테스트 결과 정리', assignee_name='가람', completion_rule='CHECKLIST'),
                           dict(title='기획서 작성', assignee_name='가람', completion_rule='CHECKLIST')])
        self.pid = self.client.post('/api/projects/approve-new', json=plan).json()['project_id']
        token = self.client.post(f'/api/projects/{self.pid}/invites').json()['token']
        self.member = self.new_client()
        self.assertEqual(self.member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)
        self.ids = {t['title']: t['id'] for t in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}

    def detail(self, title):
        return self.client.get(f"/api/projects/{self.pid}/tasks/{self.ids[title]}").json()

    def submit(self, title, note):
        res = self.member.post(f"/api/projects/{self.pid}/tasks/{self.ids[title]}/submit",
                               json={'expected_revision': self.detail(title)['revision'], 'note': note})
        self.assertEqual(res.status_code, 200, res.text[:300])

    def test_old_rule_task_is_submitted_approved_and_survives_a_new_plan(self):
        self.assertEqual(self.detail('테스트 결과 정리')['status'], 'TODO')    # was stuck at UNMEASURED
        self.submit('테스트 결과 정리', '결과 표 정리했습니다')
        self.submit('기획서 작성', '초안 올렸습니다')
        d = self.detail('테스트 결과 정리')
        self.assertEqual(d['status'], 'PENDING_REVIEW')
        res = self.client.post(f"/api/projects/{self.pid}/tasks/{self.ids['테스트 결과 정리']}/review",
                               json={'expected_revision': d['revision'], 'decision': 'approve', 'submission_id': d['latest_submission']['id']})
        self.assertEqual(res.status_code, 200, res.text)
        before = {k: self.detail(k)['revision'] for k in self.ids}
        cur = self.client.get(f'/api/projects/{self.pid}/plans/current').json()
        tasks = [{**t, 'completion_rule': 'LEADER_APPROVAL'} for t in cur['tasks']]   # what the v9.5 review screen sends
        tasks.append(dict(title='데모 버전 제작', assignee_name='가람', completion_rule='LEADER_APPROVAL'))
        res = self.client.post(f'/api/projects/{self.pid}/plans/approve', json={
            'base_plan_version': cur['version'], 'base_task_revisions': cur['base_task_revisions'],
            'base_metadata_revision': cur['base_metadata_revision'], 'project_summary': '',
            'analysis_source': 'manual', 'tasks': tasks})
        self.assertEqual(res.status_code, 200, res.text[:300])
        self.assertEqual(self.detail('테스트 결과 정리')['status'], 'COMPLETED')
        self.assertEqual(self.detail('기획서 작성')['status'], 'PENDING_REVIEW')
        self.assertEqual({k: self.detail(k)['revision'] for k in self.ids}, before)
        self.assertEqual(self.detail('테스트 결과 정리')['completion_rule'], 'LEADER_APPROVAL')
