"""End-to-end tests for accounts, multiple projects, invites and verified task mapping (V5)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from fastapi.testclient import TestClient
from main import app
from support import LocalCase, ORIGIN

PW = 'securepassword1'


def task(title, who, **extra):
    return {'title': title, 'assignee_name': who, 'due_date': None, 'deliverable': None,
            'evidence_ids': ['m0001'], 'needs_review': False, 'review_question': None,
            'change_note': None, 'reviewed': True, 'source': 'ai', **extra}


def leader(username, project, tasks, kakao=None):
    client = TestClient(app, headers={"Origin":ORIGIN})
    assert client.post('/api/auth/signup', json={'username': username, 'display_name': '팀장', 'signup_code':'work-test', 'password': PW}).status_code == 200
    status = client.get('/api/auth/status').json()
    assert status['user']['project_id'] is None and status['projects'] == []
    assert client.post('/api/projects', json={'name': project, 'kakao_name': kakao}).status_code == 200
    client.project_path = '/api/projects/'+str(client.get('/api/auth/status').json()['user']['project_id'])
    r = client.post(client.project_path+'/plans/approve', json=plan(tasks))
    assert r.status_code == 200, r.text
    return client


def plan(tasks,version=0,revisions=None):
    return dict(tasks=tasks,base_plan_version=version,base_task_revisions=revisions or {},project_summary='',analysis_source='manual')


class CollaborationTests(LocalCase):
    def test_multi_project_lifecycle(self):
        a = leader('leader_a', 'A팀', [task('PPT 제작', '민수'), task('DB 설계', '준겸'), task('기획', '형주현')], kakao='형주현')
        b = leader('leader_b', 'B팀', [task('보고서', '민수')])

        revisions=a.get(a.project_path+'/plans/current').json()['base_task_revisions']
        # unresolved review item and same work with different spelling are rejected
        bad = task('포스터', '민수', needs_review=True, reviewed=False)
        assert a.post(a.project_path+'/plans/approve', json=plan([bad], 1, revisions)).status_code == 422
        dup = [task('PPT 제작', '민수'), task('피피티 만들기', '민수')]
        assert a.post(a.project_path+'/plans/approve', json=plan(dup, 1, revisions)).status_code == 422
        assert a.post(a.project_path+'/plans/approve', json=plan([task('x','y')])).status_code == 409

        inv_a = a.post(a.project_path+'/invites', json={}).json()['token']
        inv_b = b.post(b.project_path+'/invites', json={}).json()['token']
        info = TestClient(app, headers={"Origin":ORIGIN}).get('/api/invites/check', params={'token': f'https://x.trycloudflare.com/?invite={inv_a}'}).json()
        assert info['project_name'] == 'A팀' and '형주현' not in info['assignee_names'] and not info['taken_names'] and '민수' in info['assignee_names']

        # new member: the KakaoTalk name is the account name and unique inside the project
        m = TestClient(app, headers={"Origin":ORIGIN})
        r = m.post('/api/auth/register', json={'invite_token': inv_a, 'username': 'minsu', 'password': PW, 'kakao_name': '민수'})
        assert r.status_code == 200, r.text
        assert m.get('/api/auth/status').json()['user']['display_name'] == '민수'
        fake = TestClient(app, headers={"Origin":ORIGIN})
        assert fake.post('/api/auth/register', json={'invite_token': inv_a, 'username': 'fake', 'password': PW,
                                                     'kakao_name': ' 민수 '}).status_code == 409
        assert fake.post('/api/auth/login', json={'username': 'fake', 'password': PW}).status_code == 401
        # the same name in another project is fine
        other = TestClient(app, headers={"Origin":ORIGIN})
        assert other.post('/api/auth/register', json={'invite_token': inv_b, 'username': 'minsu_b', 'password': PW,
                                                      'kakao_name': '민수'}).status_code == 200

        # existing account joins a second project and switches between them
        assert m.post('/api/invites/join', json={'invite_token': inv_b, 'kakao_name': '민수'}).status_code == 409
        assert m.post('/api/invites/join', json={'invite_token': inv_b, 'kakao_name': '김민수'}).status_code == 200
        status = m.get('/api/auth/status').json()
        assert status['user']['project_name'] == 'B팀' and {p['name'] for p in status['projects']} == {'A팀', 'B팀'}
        pid_a = next(p['id'] for p in status['projects'] if p['name'] == 'A팀')
        assert m.post('/api/projects/select', json={'project_id': pid_a}).status_code == 200
        assert m.post('/api/projects/select', json={'project_id': 9999}).status_code == 403

        # members cannot approve or map
        assert m.get(a.project_path+'/plans/current').status_code == 403
        assert m.post(a.project_path+'/team/map', json={'alias': '민수', 'user_id': 1}).status_code == 403

        # leader confirms names; one account per name
        roster = a.get(a.project_path+'/team').json()
        mid = next(x['id'] for x in roster['members'] if x['username'] == 'minsu')
        lid = next(x['id'] for x in roster['members'] if x['username'] == 'leader_a')
        assert a.post(a.project_path+'/team/map', json={'alias': '준겸', 'user_id': lid}).status_code == 200
        assert a.post(a.project_path+'/team/map', json={'alias': '형주현', 'user_id': lid}).status_code == 409
        assert a.post(a.project_path+'/team/map', json={'alias': '민수', 'user_id': lid}).status_code == 409
        assert a.post(a.project_path+'/team/unmap', json={'alias': '준겸'}).status_code == 200
        assert a.post(a.project_path+'/team/map', json={'alias': '형주현', 'user_id': lid}).status_code == 200
        # v9.1: minsu joined with '민수', a name in the plan, so the account was linked at signup
        assert [t['title'] for t in m.get(a.project_path+'/tasks/mine').json()['tasks']] == ['PPT 제작']
        assert a.post(a.project_path+'/team/map', json={'alias': '민수', 'user_id': mid}).status_code == 200
        mine = m.get(a.project_path+'/tasks/mine').json()
        assert [t['title'] for t in mine['tasks']] == ['PPT 제작'] and 'evidence_ids' not in mine['tasks'][0]

        # leader can remove a member who joined with the wrong name
        assert a.post(a.project_path+'/team/remove', json={'user_id': mid}).status_code == 200
        assert m.get('/api/auth/status').json()['user']['project_name'] == 'B팀'
        assert m.post('/api/auth/logout', json={}).status_code == 200
        assert m.get(a.project_path+'/tasks/mine').status_code == 401


    def test_no_login_no_access(self):
        c = TestClient(app, headers={"Origin":ORIGIN})
        assert c.get('/api/auth/status').json() == {'user': None, 'projects': []}
        assert c.get('/api/projects/1/tasks/mine').status_code == 401
        assert c.get('/api/projects/1/team').status_code == 401
        assert c.post('/api/projects', json={'name': 'X'}).status_code == 401
