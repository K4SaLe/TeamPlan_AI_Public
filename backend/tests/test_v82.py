"""v8.2: team chat API and the home '오늘 확인할 것' list."""
from support import LocalCase, PASSWORD


class V82Tests(LocalCase):
    def setUp(self):
        super().setUp()
        plan = dict(name='채팅 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000082',
                    project_summary='', analysis_source='manual',
                    tasks=[dict(title='보고서 작성', assignee_name='가람', due_date='2020-01-01', completion_rule='LEADER_APPROVAL'),
                           dict(title='발표', assignee_name='테스트')])
        self.pid = self.client.post('/api/projects/approve-new', json=plan).json()['project_id']
        token = self.client.post(f'/api/projects/{self.pid}/invites').json()['token']
        self.member = self.new_client()
        self.assertEqual(self.member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)

    def test_chat_members_only_in_order_and_incremental(self):
        base = f'/api/projects/{self.pid}/chat'
        self.assertEqual(self.client.post(base, json={'content': '  보고서 초안 올렸어요 '}).status_code, 200)
        self.assertEqual(self.member.post(base, json={'content': '확인할게요'}).status_code, 200)
        self.assertEqual(self.member.post(base, json={'content': '   '}).status_code, 422)
        self.assertEqual(self.member.post(base, json={'content': 'x' * 1001}).status_code, 422)
        chat = self.member.get(base).json()
        self.assertEqual([(m['speaker'], m['content'], m['mine']) for m in chat['messages']],
                         [('테스트', '보고서 초안 올렸어요', False), ('가람', '확인할게요', True)])
        self.assertRegex(chat['messages'][0]['timestamp'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:00$')
        first = chat['messages'][0]['id']
        self.assertEqual([m['content'] for m in self.member.get(base, params={'after': first}).json()['messages']], ['확인할게요'])
        outsider = self.new_client()
        outsider.post('/api/auth/signup', json={'username': 'outsider', 'password': PASSWORD, 'display_name': '외부', 'signup_code': 'work-test'})
        self.assertEqual(outsider.get(base).status_code, 404)
        self.assertEqual(outsider.post(base, json={'content': '안녕'}).status_code, 404)

    def test_today_list_for_leader_and_member(self):
        kinds = lambda c: sorted(x['kind'] for x in c.get('/api/home').json()['todo'])  # noqa: E731
        self.assertEqual(kinds(self.member), ['overdue'])                     # v9.1: linked at signup
        self.client.post(f'/api/projects/{self.pid}/team/unmap', json={'alias': '가람'})
        self.assertEqual(kinds(self.member), ['waiting'])
        self.assertIn('link', kinds(self.client))
        uid = self.member.get('/api/auth/status').json()['user']['id']
        self.client.post(f'/api/projects/{self.pid}/team/map', json={'alias': '가람', 'user_id': uid})
        self.assertEqual(kinds(self.member), ['overdue'])                       # 2020-01-01 deadline
        self.assertEqual(kinds(self.client), ['team_overdue'])
        task = self.member.get('/api/home').json()['todo'][0]
        self.assertEqual((task['title'], task['project_name']), ('보고서 작성', '채팅 팀'))

    def test_ready_follows_latest_migration(self):
        self.assertEqual(self.client.get('/api/ready').status_code, 200)


class AssistantRetryTests(LocalCase):
    """v8.2: the AI assistant retries a busy Gemini and says what went wrong."""
    URL = '/api/assist/initial'
    BODY = dict(consent_version='v5-reviewed', project_summary='', tasks=[dict(client_task_id='t1', title='발표 자료')])

    def setUp(self):
        super().setUp()
        import os
        from unittest.mock import patch
        uid = self.client.get('/api/auth/status').json()['user']['id']
        for p in (patch.dict(os.environ, {'GEMINI_API_KEY': 'test-key', 'TEAMPLAN_AI_ALLOWED_USER_IDS': str(uid)}),
                  patch('assistant.RETRY_WAIT', (0, 0))):
            p.start()
            self.addCleanup(p.stop)

    def answer(self, *statuses):
        """Fake Gemini: one HTTP status per call; 200 carries a valid suggestion."""
        import json
        import httpx
        from unittest.mock import patch
        calls = []
        good = {'recommendations': [{'client_task_id': 't1', 'subtasks': [{'title': '목차', 'completion_criterion': '공유'}]}]}

        async def fake(client, url, **kwargs):
            code = statuses[len(calls)]
            calls.append(code)
            body = ({'candidates': [{'content': {'parts': [{'text': json.dumps(good, ensure_ascii=False)}]}}]} if code == 200
                    else {'error': {'message': 'This model is currently experiencing high demand.'}})
            return httpx.Response(code, json=body, request=httpx.Request('POST', url))
        p = patch('assistant.limited_post', fake)
        p.start()
        self.addCleanup(p.stop)
        return calls

    def test_busy_gemini_is_retried(self):
        calls = self.answer(503, 503, 200)
        r = self.client.post(self.URL, json=self.BODY)
        self.assertEqual((r.status_code, calls), (200, [503, 503, 200]))
        self.assertEqual(r.json()['recommendations'][0]['subtasks'][0]['title'], '목차')

    def test_still_busy_says_so(self):
        calls = self.answer(503, 503, 503)
        with self.assertLogs('teamplan.assistant', 'WARNING') as logs:
            r = self.client.post(self.URL, json=self.BODY)
        self.assertEqual((r.status_code, len(calls)), (503, 3))
        self.assertIn('일시적으로 바빠', r.json()['detail'])
        self.assertTrue(any('Gemini HTTP 503' in line for line in logs.output))
        self.assertFalse(any('test-key' in line for line in logs.output))

    def test_rejected_request_is_not_retried(self):
        calls = self.answer(400)
        r = self.client.post(self.URL, json=self.BODY)
        self.assertEqual((r.status_code, calls), (503, [400]))
        self.assertIn('키·모델 설정', r.json()['detail'])
