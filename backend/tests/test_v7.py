"""Project identity and model setup checks on an isolated database."""
from unittest.mock import patch
from uuid import uuid4
import os

from support import LocalCase, PASSWORD


class IdentityTests(LocalCase):
    def create_plan(self,name,kakao):
        response=self.client.post('/api/projects/approve-new',json={
            'request_id':str(uuid4()),'name':name,'kakao_name':kakao,'analysis_source':'manual',
            'project_summary':'팀 목표','tasks':[{'title':'계획 업무','assignee_name':'보고서 담당'}],
        })
        self.assertEqual(response.status_code,200,response.text)
        return response.json()['project_id']

    def test_project_aliases_do_not_change_display_name(self):
        a=self.create_plan('공공자전거','김서윤')
        b=self.create_plan('TeamPlan AI','준겸')
        for project,kakao in [(a,'김서윤'),(b,'준겸'),(a,'김서윤')]:
            self.assertEqual(self.client.post('/api/projects/select',json={'project_id':project}).status_code,200)
            status=self.client.get('/api/auth/status').json()
            self.assertEqual(status['user']['display_name'],'테스트')
            self.assertEqual(status['user']['kakao_name'],kakao)
            cards={row['id']:row['kakao_name'] for row in self.client.get('/api/home').json()['projects']}
            self.assertEqual(cards,{a:'김서윤',b:'준겸'})
            member=self.client.get(f'/api/projects/{project}/dashboard').json()['members'][0]
            self.assertEqual((member['display_name'],member['kakao_name']),('테스트',kakao))
            self.assertNotIn('username',member)

    def test_mismatch_mapping_owner_and_unmap(self):
        p=self.create_plan('공공자전거','김서윤')
        base=f'/api/projects/{p}'
        token=self.client.post(base+'/invites').json()['token']
        member=self.new_client()
        registration=member.post('/api/auth/register',json={'username':'another_one','kakao_name':'내 닉네임',
                                                     'password':PASSWORD,'invite_token':token,'display_name':'첫 표시 이름'})
        self.assertEqual(registration.status_code,200,registration.text)
        account=member.get('/api/auth/status').json()['user']
        uid=account['id']
        self.assertEqual(account['display_name'],'첫 표시 이름')
        self.assertEqual(member.patch('/api/account',json={'display_name':'다른 표시 이름'}).status_code,200)
        mapping={'alias':'보고서 담당','user_id':uid}
        self.assertEqual(member.post(base+'/team/map',json=mapping).status_code,403)
        self.assertEqual(self.client.post(base+'/team/map',json={**mapping,'user_id':99999}).status_code,422)
        self.assertEqual(self.client.post(base+'/team/map',json=mapping).status_code,200)
        out=self.client.post(base+'/team/map',json={**mapping,'expected_previous_user_id':None})
        self.assertEqual(out.status_code,409)
        task=member.get(base+'/tasks/mine').json()['tasks'][0]
        self.assertEqual(task['owner_id'],uid)
        self.assertEqual(member.get('/api/auth/status').json()['user']['kakao_name'],'내 닉네임')
        self.assertEqual(self.client.post(base+'/team/unmap',json={'alias':'보고서 담당'}).status_code,200)
        self.assertEqual(member.get(base+'/tasks/'+str(task['id'])).status_code,403)

    def test_status_matches_model_validation_and_excludes_invalid_value(self):
        model='https://invalid.example/hidden'
        with patch.dict(os.environ,{'GEMINI_API_KEY':'mock-key','GEMINI_MODEL':model}):
            response=self.client.get('/api/status')
            self.assertFalse(response.json()['ai_configured'])
            self.assertNotIn(model,response.text)
            self.assertEqual(self.client.post('/api/analyze',json={'consent_version':'v5-reviewed',
                'messages':[{'id':'m1','speaker':'가상','content':'회의'}]}).status_code,422)
        with patch.dict(os.environ,{'GEMINI_API_KEY':'mock-key','GEMINI_MODEL':'gemini-3.5-flash-lite'}):
            self.assertTrue(self.client.get('/api/status').json()['ai_configured'])
