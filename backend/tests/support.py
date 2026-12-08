"""Every case uses a temporary database, local file directory and fictional accounts."""
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import httpx
from fastapi.testclient import TestClient
import cache
import db
import storage
import work_adapter
from main import app

ORIGIN = 'http://127.0.0.1:5173'
PASSWORD = 'test-password-only'


class LocalCase(TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            'TEAMPLAN_PUBLIC_URL': ORIGIN, 'TEAMPLAN_SIGNUP_CODE': 'work-test',
            'GEMINI_API_KEY': '', 'GEMINI_MODEL': 'mock-model',
            'TEAMPLAN_AI_ALLOWED_USER_IDS': '', 'ANALYZE_CACHE': '1',
            'TEAMPLAN_MAX_UPLOAD_MB': '20', 'TEAMPLAN_MAX_FILES_PER_TASK': '5',
            'TEAMPLAN_MAX_STORAGE_MB': '500', 'TEAMPLAN_CACHE_MAX_MB': '100',
            'TEAMPLAN_AI_DAILY_LIMIT': '0', 'TEAMPLAN_AI_USER_DAILY_LIMIT': '0',
        }))
        self.enterContext(patch.object(db, 'work_adapter', None))
        self.enterContext(patch.object(storage, 'local_directory', directory / 'objects'))
        test_url = os.environ.get('TEAMPLAN_TEST_DATABASE_URL')
        if test_url:
            self.use_postgres(test_url)
        else:
            work_adapter.enable(directory)
        real_client = httpx.AsyncClient
        def unexpected(request):
            raise AssertionError('Tests must use a simulated provider.')
        def offline_client(**kwargs):
            return real_client(transport=httpx.MockTransport(unexpected), trust_env=False, **kwargs)
        self.enterContext(patch.object(httpx, 'AsyncClient', offline_client))
        self.client = self.new_client()
        result = self.client.post('/api/auth/signup', json={
            'username': 'tester', 'display_name': '테스트', 'password': PASSWORD, 'signup_code':'work-test'})
        self.assertEqual(result.status_code, 200, result.text)
        os.environ['TEAMPLAN_AI_ALLOWED_USER_IDS']=str(result.json()['user_id'])
        token = cache.owner.set(result.json()['user_id'])
        self.addCleanup(cache.owner.reset, token)

    def new_client(self):
        return self.enterContext(TestClient(app, headers={'Origin': ORIGIN}))

    def use_postgres(self, test_url):
        """Create a unique disposable schema on an explicitly supplied test database."""
        from uuid import uuid4
        import psycopg
        from psycopg import sql
        from migrate import apply_pending
        if test_url == os.environ.get('DATABASE_URL'):
            self.fail('별도의 테스트 DB URL을 설정해 주세요.')
        schema = 'teamplan_test_' + uuid4().hex
        identifier = sql.Identifier(schema)
        with psycopg.connect(test_url) as connection:
            connection.execute(sql.SQL('CREATE SCHEMA {}').format(identifier))
            connection.execute(sql.SQL('SET LOCAL search_path TO {}, pg_catalog').format(identifier))
            apply_pending(connection,0)
        def remove_fixture():
            with psycopg.connect(test_url) as connection:
                connection.execute(sql.SQL('DROP SCHEMA {} CASCADE').format(identifier))
        self.addCleanup(remove_fixture)
        self.enterContext(patch.object(db, 'schema_name', schema))
        self.enterContext(patch.dict(os.environ, {'DATABASE_URL':test_url}))
