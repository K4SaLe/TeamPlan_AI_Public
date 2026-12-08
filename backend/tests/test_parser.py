from io import BytesIO
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).parents[1]))
from fastapi.testclient import TestClient
from main import app, decode_txt
from parser import parse_chat

from support import LocalCase
from unittest.mock import patch
import os


class ParserTests(LocalCase):
    def test_brackets_dates_multiline_and_evidence_ids(self):
        txt = """--------------- 2026년 10월 26일 월요일 ---------------
[민수] [오후 7:10] PPT 만들어줄래?
2번째 줄도 같은 메시지야
[준겸] [오전 12:03] 네 할게요
"""
        result = parse_chat(txt)
        assert result['message_count'] == 2
        assert result['messages'][0]['id'] == 'm0001'
        assert result['messages'][0]['timestamp'] == '2026-10-26T19:10:00'
        assert '\n2번째 줄' in result['messages'][0]['content']
        assert result['messages'][1]['timestamp'] == '2026-10-26T00:03:00'


    def test_comma_format(self):
        result = parse_chat('2026년 10월 26일 오후 9:05, 가람 : 발표 맡을게요')
        assert result['messages'][0]['speaker'] == '가람'
        assert result['messages'][0]['timestamp'] == '2026-10-26T21:05:00'


    def test_cp949_decoding(self):
        t,e = decode_txt('[가람] [오후 7:05] 좋아'.encode('cp949'))
        assert e == 'cp949' and '가람' in t


    def test_api_parse_and_nodata(self):
        txt = '[A] [오후 1:00] 안녕하세요'.encode('utf-8')
        res = self.client.post('/api/parse', files={'file': ('chat.txt', BytesIO(txt), 'text/plain')})
        assert res.status_code == 200 and res.json()['message_count'] == 1
        bad = self.client.post('/api/parse', files={'file': ('a.png', BytesIO(txt), 'image/png')})
        assert bad.status_code == 400
        empty = self.client.post('/api/parse', files={'file': ('a.txt', BytesIO(b'garbage'), 'text/plain')})
        assert empty.status_code == 422


    def test_analyze_requires_key(self):
        self.assertFalse(os.environ['GEMINI_API_KEY'])
        payload = {'consent_version':'v5-reviewed','messages': [{'id':'m0001','speaker':'가람','content':'보고서 만들게','timestamp':None}]}
        res = self.client.post('/api/analyze', json=payload)
        assert res.status_code == 503
        assert 'GEMINI_API_KEY' in res.json()['detail']


    def test_analyze_job_polling(self):
        """POST starts a background job; GET reports progress and finally the result."""
        import time, main
        os.environ['GEMINI_API_KEY'] = 'test-only-key'

        async def fake_generate(context, core):
            import json
            return json.dumps({'classifications': [{'message_id': m.id, 'label': 'WORK'} for m in core],
                               'tasks': [], 'notes': []})
        self.enterContext(patch('ai._generate_gemini_json', fake_generate))
        payload = {'consent_version':'v5-reviewed','messages': [{'id': f'm{i:04}', 'speaker': '가람', 'content': '할게', 'timestamp': None}
                                for i in range(1, 401)]}   # > old 300-message limit
        start = self.client.post('/api/analyze', json=payload)
        assert start.status_code == 202 and start.json()['total'] > 1
        job_id = start.json()['job_id']
        for _ in range(100):
            job = self.client.get(f'/api/analyze/{job_id}').json()
            if job['status'] != 'running':
                break
            time.sleep(0.05)
        assert job['status'] == 'done' and job['done'] == job['total']
        assert len(job['result']['classifications']) == 400 and job['result']['source'] == 'live_llm'
        assert self.client.get('/api/analyze/nope').status_code == 404


    def test_same_chat_returns_cached_result(self):
        """Same TXT -> same result: the second request is served from the cache, no AI call."""
        import json, time
        os.environ['GEMINI_API_KEY'] = 'test-only-key'
        calls = {'n': 0}

        async def fake_generate(context, core):
            calls['n'] += 1
            return json.dumps({'classifications': [{'message_id': m.id, 'label': 'WORK'} for m in core],
                               'tasks': [], 'notes': []})
        self.enterContext(patch('ai._generate_gemini_json', fake_generate))
        payload = {'consent_version':'v5-reviewed','messages': [{'id': 'm0001', 'speaker': '가람', 'content': '할게', 'timestamp': None}]}

        def run(body):
            job_id = self.client.post('/api/analyze', json=body).json()['job_id']
            for _ in range(100):
                job = self.client.get(f'/api/analyze/{job_id}').json()
                if job['status'] != 'running':
                    return job
                time.sleep(0.05)

        first = run(payload)
        second = run(payload)
        assert calls['n'] == 1 and second['result']['cached'] is True
        assert second['result']['classifications'] == first['result']['classifications']
        run({**payload, 'force_refresh': True})
        assert calls['n'] == 2
