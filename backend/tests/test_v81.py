"""v8.1 (B-2): the API tells whether a member is linked to a plan name yet."""
from support import LocalCase, PASSWORD


class LinkedFlagTests(LocalCase):
    def test_project_list_and_dashboard_report_link_status(self):
        plan = dict(name='연결 확인 팀', kakao_name='테스트', request_id='5a3d2c1b-0000-4000-8000-000000000001',
                    project_summary='', analysis_source='manual',
                    tasks=[dict(title='보고서 작성', assignee_name='가람'), dict(title='발표', assignee_name='테스트')])
        pid = self.client.post('/api/projects/approve-new', json=plan).json()['project_id']
        token = self.client.post(f'/api/projects/{pid}/invites').json()['token']
        member = self.new_client()
        self.assertEqual(member.post('/api/auth/register', json={'username': 'garam', 'password': PASSWORD,
                         'invite_token': token, 'kakao_name': '가람'}).status_code, 200)

        # v9.1: '가람' is a plan name, so the account is linked at signup; unlink to see the waiting state
        self.assertTrue(member.get('/api/projects').json()['projects'][0]['linked'])
        self.assertEqual(self.client.post(f'/api/projects/{pid}/team/unmap', json={'alias': '가람'}).status_code, 200)
        mine = member.get('/api/projects').json()['projects'][0]
        self.assertFalse(mine['linked'])
        dash = self.client.get(f'/api/projects/{pid}/dashboard').json()
        linked = {m['kakao_name']: m['linked'] for m in dash['members']}
        self.assertEqual(linked, {'테스트': True, '가람': False})   # leader linked by approve-new

        uid = member.get('/api/auth/status').json()['user']['id']
        self.assertEqual(self.client.post(f'/api/projects/{pid}/team/map', json={'alias': '가람', 'user_id': uid}).status_code, 200)
        self.assertTrue(member.get('/api/projects').json()['projects'][0]['linked'])
        self.assertTrue(all(m['linked'] for m in self.client.get(f'/api/projects/{pid}/dashboard').json()['members']))
