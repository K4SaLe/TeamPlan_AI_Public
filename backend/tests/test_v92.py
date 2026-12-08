"""v9.2: task start date (Gantt), member role tags, chat AI summary, meeting minutes."""
import unittest
from support import LocalCase, PASSWORD


class V92Base(LocalCase):
    def setUp(self):
        super().setUp()
        plan = dict(name='간트 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000092',
                    project_summary='가상 프로젝트', analysis_source='manual',
                    tasks=[dict(title='보고서 작성', assignee_name='가람', due_date='2030-01-20'),
                           dict(title='발표', assignee_name='테스트')])
        self.pid = self.client.post('/api/projects/approve-new', json=plan).json()['project_id']
        token = self.client.post(f'/api/projects/{self.pid}/invites').json()['token']
        self.member = self.new_client()
        self.assertEqual(self.member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)
        self.member_id = self.member.get('/api/auth/status').json()['user']['id']
        self.tasks = {t['title']: t for t in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}

    def task_path(self, title):
        return f"/api/projects/{self.pid}/tasks/{self.tasks[title]['id']}"

    def revision(self, title):
        return self.client.get(self.task_path(title)).json()['revision']


class CompletedAtTests(V92Base):
    """v9.1 stats: the dashboard tells when each completed task was finished (KST day)."""
    def test_completed_task_has_a_day_and_open_tasks_none(self):
        from datetime import datetime, timedelta, timezone
        path = self.task_path('발표')
        self.assertEqual(self.client.post(path + '/subtasks', json={'expected_revision': self.revision('발표'),
                         'title': '대본', 'completion_criterion': '공유'}).status_code, 200)
        sub = self.client.get(path).json()['subtasks'][0]['subtask_id']
        self.assertEqual(self.client.patch(path + f'/subtasks/{sub}', json={'expected_revision': self.revision('발표'), 'done': True}).status_code, 200)
        tasks = {t['title']: t for t in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}
        today = datetime.now(timezone(timedelta(hours=9))).date().isoformat()
        self.assertEqual((tasks['발표']['status'], tasks['발표']['completed_at']), ('COMPLETED', today))
        self.assertIsNone(tasks['보고서 작성']['completed_at'])


class StartDateTests(V92Base):
    def test_start_date_saved_and_listed(self):
        path = self.task_path('보고서 작성')
        r = self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'start_date': '2030-01-05'})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(str(self.client.get(path).json()['start_date']), '2030-01-05')
        dash = {t['title']: t for t in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}
        self.assertEqual(str(dash['보고서 작성']['start_date']), '2030-01-05')
        self.assertIsNone(dash['발표']['start_date'])
        # clearing it is allowed
        r = self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'start_date': None})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(self.client.get(path).json()['start_date'])

    def test_start_after_due_is_rejected(self):
        path = self.task_path('보고서 작성')
        r = self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'start_date': '2030-02-01'})
        self.assertEqual(r.status_code, 422)
        self.assertIn('시작일', r.json()['detail'])
        # moving the due date before an existing start date is rejected too
        self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'start_date': '2030-01-10'})
        r = self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'due_date': '2030-01-01'})
        self.assertEqual(r.status_code, 422)

    def test_member_cannot_set_start_date(self):
        path = self.task_path('보고서 작성')
        self.client.post(f'/api/projects/{self.pid}/team/map', json={'alias': '가람', 'user_id': self.member_id})
        r = self.member.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'start_date': '2030-01-05'})
        self.assertIn(r.status_code, (403, 404))

    def test_start_date_only_keeps_revision(self):
        """A start date only places the task on the Gantt chart: no revision bump, so a review is not reopened."""
        path = self.task_path('보고서 작성')
        rev = self.revision('보고서 작성')
        self.assertEqual(self.client.patch(path, json={'expected_revision': rev, 'start_date': '2030-01-05'}).status_code, 200)
        self.assertEqual(self.revision('보고서 작성'), rev)
        # the edit form sends every field; an empty deliverable ('') equals none and is not a change
        same = {'title': '보고서 작성', 'assignee_name': '가람', 'due_date': '2030-01-20', 'deliverable': '', 'start_date': '2030-01-06'}
        self.assertEqual(self.client.patch(path, json={'expected_revision': rev, **same}).status_code, 200)
        self.assertEqual((self.revision('보고서 작성'), str(self.client.get(path).json()['start_date'])), (rev, '2030-01-06'))
        self.assertEqual(self.client.patch(path, json={'expected_revision': rev, 'title': '보고서 작성 v2'}).status_code, 200)
        self.assertEqual(self.client.get(path).json()['revision'], rev + 1)

    def test_ready_after_migration(self):
        self.assertEqual(self.client.get('/api/ready').status_code, 200)


class RoleTagTests(V92Base):
    def roles(self, client):
        return {m['id']: m['roles'] for m in client.get(f'/api/projects/{self.pid}/dashboard').json()['members']}

    def test_leader_sets_roles_and_everyone_sees_them(self):
        path = f'/api/projects/{self.pid}/members/{self.member_id}/roles'
        r = self.client.put(path, json={'roles': [' 기획 ', '발표', '기획', '']})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['roles'], ['기획', '발표'])            # trimmed, de-duplicated, blanks dropped
        self.assertEqual(self.roles(self.member)[self.member_id], ['기획', '발표'])
        leader_id = self.client.get('/api/auth/status').json()['user']['id']
        self.assertEqual(self.roles(self.client)[leader_id], [])
        self.assertEqual(self.client.put(path, json={'roles': []}).json()['roles'], [])
        self.assertEqual(self.roles(self.client)[self.member_id], [])

    def test_limits_and_permissions(self):
        path = f'/api/projects/{self.pid}/members/{self.member_id}/roles'
        self.assertEqual(self.client.put(path, json={'roles': ['a', 'b', 'c', 'd', 'e', 'f']}).status_code, 422)
        self.assertEqual(self.client.put(path, json={'roles': ['가' * 21]}).status_code, 422)
        self.assertEqual(self.member.put(path, json={'roles': ['기획']}).status_code, 403)
        self.assertEqual(self.client.put(f'/api/projects/{self.pid}/members/99999/roles', json={'roles': ['기획']}).status_code, 404)


class FakeGemini:
    """Patch assistant.limited_post with one canned JSON answer; record what was sent."""
    def __init__(self, case, answer):
        import os
        from unittest.mock import patch
        self.sent = []
        uid = case.client.get('/api/auth/status').json()['user']['id']
        for p in (patch.dict(os.environ, {'GEMINI_API_KEY': 'test-key', 'TEAMPLAN_AI_ALLOWED_USER_IDS': str(uid),
                                          'TEAMPLAN_AI_DAILY_LIMIT': '50', 'TEAMPLAN_AI_USER_DAILY_LIMIT': '50'}),
                  patch('assistant.limited_post', self.fake)):
            p.start()
            case.addCleanup(p.stop)
        self.answer = answer

    async def fake(self, client, url, **kwargs):
        import json
        import httpx
        self.sent.append(kwargs['json'])
        body = {'candidates': [{'content': {'parts': [{'text': json.dumps(self.answer, ensure_ascii=False)}]}}]}
        return httpx.Response(200, json=body, request=httpx.Request('POST', url))


class ChatSummaryTests(V92Base):
    ANSWER = {'summary': '참여자1이 초안을 올렸고 참여자2가 확인하기로 함', 'decisions': ['보고서는 참여자2가 검토'],
              'open_questions': [], 'next_actions': ['참여자1: 표 정리']}

    def setUp(self):
        super().setUp()
        base = f'/api/projects/{self.pid}/chat'
        self.client.post(base, json={'content': '보고서 초안 올렸어요'})
        self.member.post(base, json={'content': '확인할게요'})
        self.msgs = self.client.get(base).json()['messages']
        self.path = base + '/summary'

    def sent(self):   # what the browser sends: pseudonymised speakers in order of first appearance
        return [{'id': m['id'], 'speaker': f'참여자{i + 1}', 'content': m['content'], 'timestamp': m['timestamp']} for i, m in enumerate(self.msgs)]

    def test_leader_summary_restores_names_and_members_read_it(self):
        gemini = FakeGemini(self, self.ANSWER)
        self.assertEqual(self.member.get(self.path).json(), {'summary': None})
        r = self.client.post(self.path, json={'consent_version': 'v5-reviewed', 'messages': self.sent()})
        self.assertEqual(r.status_code, 200, r.text)
        text = gemini.sent[0]['contents'][0]['parts'][0]['text']
        self.assertNotIn('테스트', text)                       # real names never go to the AI
        self.assertIn('팀 채팅 요약', gemini.sent[0]['systemInstruction']['parts'][0]['text'])
        s = self.member.get(self.path).json()
        self.assertEqual(s['summary']['summary'], '테스트이 초안을 올렸고 가람가 확인하기로 함')
        self.assertEqual(s['summary']['next_actions'], ['테스트: 표 정리'])
        self.assertEqual((s['message_count'], s['newer']), (2, 0))
        self.member.post(f'/api/projects/{self.pid}/chat', json={'content': '새 메시지'})
        self.assertEqual(self.client.get(self.path).json()['newer'], 1)

    def test_consent_leader_and_ids_are_checked(self):
        FakeGemini(self, self.ANSWER)
        self.assertEqual(self.client.post(self.path, json={'consent_version': 'old', 'messages': self.sent()}).status_code, 422)
        self.assertEqual(self.member.post(self.path, json={'consent_version': 'v5-reviewed', 'messages': self.sent()}).status_code, 403)
        wrong = self.sent(); wrong[0]['id'] = 99999
        self.assertEqual(self.client.post(self.path, json={'consent_version': 'v5-reviewed', 'messages': wrong}).status_code, 422)
        self.assertEqual(self.client.get(self.path).json(), {'summary': None})


class MinutesTests(V92Base):
    BODY = {'title': '3차 회의', 'meeting_date': '2030-01-08', 'attendees': '테스트, 가람', 'body': '가람: 보고서 초안 1월 15일까지\n테스트: 발표 순서 정리'}

    def setUp(self):
        super().setUp()
        self.base = f'/api/projects/{self.pid}/minutes'

    def test_members_write_and_share_minutes(self):
        r = self.member.post(self.base, json=self.BODY)
        self.assertEqual(r.status_code, 200, r.text)
        m = r.json()
        self.assertEqual((m['title'], m['author'], m['revision'], m['can_edit']), ('3차 회의', '가람', 1, True))
        listed = self.client.get(self.base).json()['minutes']
        self.assertEqual([(x['id'], x['title'], x['meeting_date'], x['has_summary']) for x in listed], [(m['id'], '3차 회의', '2030-01-08', False)])
        self.assertTrue(self.client.get(f"{self.base}/{m['id']}").json()['can_edit'])      # leader may edit
        r = self.member.patch(f"{self.base}/{m['id']}", json={'expected_revision': 1, 'body': '수정된 내용'})
        self.assertEqual((r.status_code, r.json()['revision'], r.json()['body']), (200, 2, '수정된 내용'))
        self.assertEqual(self.member.patch(f"{self.base}/{m['id']}", json={'expected_revision': 1, 'title': 'x'}).status_code, 409)
        self.assertEqual(self.client.post(self.base, json={**self.BODY, 'body': '   '}).status_code, 422)
        outsider = self.new_client()
        outsider.post('/api/auth/signup', json={'username': 'outsider', 'password': PASSWORD, 'display_name': '외부', 'signup_code': 'work-test'})
        self.assertEqual(outsider.get(self.base).status_code, 404)
        self.assertEqual(self.member.delete(f"{self.base}/{m['id']}", params={'expected_revision': 2}).status_code, 200)
        self.assertEqual(self.client.get(self.base).json()['minutes'], [])

    def test_only_author_or_leader_edits(self):
        m = self.client.post(self.base, json=self.BODY).json()
        self.assertFalse(self.member.get(f"{self.base}/{m['id']}").json()['can_edit'])
        self.assertEqual(self.member.patch(f"{self.base}/{m['id']}", json={'expected_revision': 1, 'title': 'x'}).status_code, 403)
        self.assertEqual(self.member.delete(f"{self.base}/{m['id']}", params={'expected_revision': 1}).status_code, 403)

    def test_leader_summary_restores_member_names_and_goes_stale(self):
        gemini = FakeGemini(self, {'summary': '참여자2가 초안을 맡음', 'decisions': ['참여자1이 발표 순서 정리'], 'open_questions': [], 'next_actions': []})
        m = self.member.post(self.base, json=self.BODY).json()
        masked = {'consent_version': 'v5-reviewed', 'expected_revision': 1, 'title': '3차 회의', 'attendees': '참여자1, 참여자2',
                  'notes': '참여자2: 보고서 초안 1월 15일까지\n참여자1: 발표 순서 정리'}
        self.assertEqual(self.member.post(f"{self.base}/{m['id']}/summary", json=masked).status_code, 403)
        r = self.client.post(f"{self.base}/{m['id']}/summary", json=masked)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertNotIn('가람', gemini.sent[0]['contents'][0]['parts'][0]['text'])
        self.assertIn('회의록 요약', gemini.sent[0]['systemInstruction']['parts'][0]['text'])
        s = self.member.get(f"{self.base}/{m['id']}").json()
        self.assertEqual((s['summary']['summary'], s['summary']['decisions'], s['summary_stale']), ('가람가 초안을 맡음', ['테스트이 발표 순서 정리'], False))
        self.member.patch(f"{self.base}/{m['id']}", json={'expected_revision': 1, 'body': '바뀐 내용'})
        self.assertTrue(self.member.get(f"{self.base}/{m['id']}").json()['summary_stale'])
        self.assertEqual(self.client.post(f"{self.base}/{m['id']}/summary", json=masked).status_code, 409)   # old revision


class DashboardRuleTests(V92Base):
    def test_dashboard_lists_completion_rule(self):
        rules = {t['title']: t['completion_rule'] for t in self.member.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}
        self.assertEqual(set(rules.values()) <= {'CHECKLIST', 'DELIVERABLE', 'LEADER_APPROVAL'}, True)
        path = self.task_path('보고서 작성')
        self.client.patch(path, json={'expected_revision': self.revision('보고서 작성'), 'completion_rule': 'LEADER_APPROVAL'})
        rules = {t['title']: t['completion_rule'] for t in self.member.get(f'/api/projects/{self.pid}/dashboard').json()['tasks']}
        self.assertEqual(rules['보고서 작성'], 'LEADER_APPROVAL')


class FrontendCacheTests(unittest.TestCase):
    """v9: a new build shows at once (page not cached), hashed assets stay cached."""
    def test_page_is_revalidated_and_assets_are_cached(self):
        import tempfile
        from pathlib import Path
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from main import Frontend
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'assets').mkdir()
            (root / 'index.html').write_text('<html>v9</html>', encoding='utf-8')
            (root / 'assets' / 'index-abc123.js').write_text('1', encoding='utf-8')
            (root / 'textures').mkdir()
            (root / 'textures' / 'cork.png').write_bytes(b'png')
            app = FastAPI()
            app.mount('/', Frontend(directory=root, html=True), name='frontend')
            with TestClient(app) as client:
                self.assertEqual(client.get('/').headers.get('cache-control'), 'no-cache')
                self.assertEqual(client.get('/index.html').headers.get('cache-control'), 'no-cache')
                self.assertIn('immutable', client.get('/assets/index-abc123.js').headers.get('cache-control', ''))
                self.assertIsNone(client.get('/textures/cork.png').headers.get('cache-control'))


class RoleHintTests(unittest.TestCase):
    """v9.1: role tags go to the analysis only under pseudonyms, and only change things when present."""
    def test_request_takes_pseudonyms_only(self):
        from pydantic import ValidationError
        from ai import AnalyzeRequest
        msg = [{'id': 'm1', 'speaker': '참여자1', 'content': '디자인은 누가 하지?'}]
        ok = AnalyzeRequest(messages=msg, team_roles=[{'speaker': '참여자2', 'roles': [' 디자인 ']}])
        self.assertEqual(ok.team_roles[0].roles, ['디자인'])
        with self.assertRaises(ValidationError):
            AnalyzeRequest(messages=msg, team_roles=[{'speaker': '하은', 'roles': ['디자인']}])
        with self.assertRaises(ValidationError):
            AnalyzeRequest(messages=msg, team_roles=[{'speaker': '참여자2', 'roles': ['가' * 21]}])

    def test_keys_unchanged_without_roles(self):
        from ai import AnalyzeRequest, cache_key, chunk_key
        req = AnalyzeRequest(messages=[{'id': 'm1', 'speaker': '참여자1', 'content': '발표 자료 만들자'}],
                             team_roles=[{'speaker': '참여자1', 'roles': ['발표']}])
        self.assertEqual(cache_key(req.messages), cache_key(req.messages, []))
        self.assertNotEqual(cache_key(req.messages), cache_key(req.messages, req.team_roles))
        self.assertNotEqual(chunk_key([], req.messages), chunk_key([], req.messages, req.team_roles))

    def test_prompt_gets_roles_only_when_sent(self):
        import asyncio
        import json
        import os
        from unittest.mock import patch
        import httpx
        import ai
        sent = []

        async def fake_post(client, url, json=None, headers=None):
            sent.append(json)
            return httpx.Response(200, json={'candidates': [{'content': {'parts': [{'text': '{}'}]}}]}, request=httpx.Request('POST', url))
        msgs = [ai.Message(id='m1', speaker='참여자1', content='화면 디자인 해야 해')]
        roles = ai.AnalyzeRequest(messages=[m.model_dump() for m in msgs], team_roles=[{'speaker': '참여자2', 'roles': ['디자인']}]).team_roles
        with patch.dict(os.environ, {'GEMINI_API_KEY': 'test', 'GEMINI_MODEL': 'mock-model'}), patch('ai.limited_post', fake_post):
            asyncio.run(ai._generate_gemini_json([], msgs))
            asyncio.run(ai._generate_gemini_json([], msgs, roles))
        plain, hinted = sent
        self.assertNotIn('TEAM ROLES', plain['systemInstruction']['parts'][0]['text'])
        self.assertNotIn('team_roles', json.loads(plain['contents'][0]['parts'][0]['text']))
        self.assertIn('TEAM ROLES', hinted['systemInstruction']['parts'][0]['text'])
        self.assertEqual(json.loads(hinted['contents'][0]['parts'][0]['text'])['team_roles'], [{'speaker': '참여자2', 'roles': ['디자인']}])


class AutoLinkTests(V92Base):
    """v9.1: joining with your own name from the plan links the account at once, nothing else does."""
    def join(self, username, name, client=None):
        token = self.client.post(f'/api/projects/{self.pid}/invites').json()['token']
        c = client or self.new_client()
        r = c.post('/api/auth/register', json={'username': username, 'password': PASSWORD, 'invite_token': token, 'kakao_name': name})
        return c, r

    def test_own_plan_name_links_other_names_wait(self):
        self.assertIn(self.member_id, [m['id'] for m in self.client.get(f'/api/projects/{self.pid}/dashboard').json()['members'] if m['linked']])
        c, r = self.join('outside1', '나래')            # not an assignee in the plan
        self.assertEqual((r.status_code, r.json()['linked']), (200, False))
        self.assertFalse(c.get('/api/projects').json()['projects'][0]['linked'])
