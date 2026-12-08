"""Production uses PostgreSQL. Only the explicit loopback Work runner supplies a test adapter."""
from contextlib import contextmanager
import os
from pathlib import Path
from fastapi import HTTPException

def load_settings():
    path = Path(__file__).with_name('.env')
    if path.exists():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            key, sep, value = line.partition('=')
            if sep and key.strip() and not key.lstrip().startswith('#'):
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))

load_settings()
work_adapter = None
schema_name = "teamplan"

@contextmanager
def db():
    if work_adapter is not None:
        with work_adapter() as connection:
            yield connection
        return
    url = os.getenv('DATABASE_URL')
    if not url:
        raise HTTPException(503, 'PostgreSQL 연결을 설정해 주세요.')
    try:
        import psycopg
        from psycopg.rows import dict_row
        from psycopg import sql
    except ImportError:
        raise HTTPException(503, 'PostgreSQL 드라이버 설치가 필요합니다.')
    try:
        with psycopg.connect(url, row_factory=dict_row, connect_timeout=6) as connection:
            connection.execute(sql.SQL('SET LOCAL search_path TO {}, pg_catalog').format(sql.Identifier(schema_name)))
            yield connection
    except psycopg.IntegrityError:
        raise HTTPException(409, '이미 사용 중이거나 변경된 데이터입니다.')
    except psycopg.Error:
        raise HTTPException(503, '데이터베이스 연결과 마이그레이션 상태를 확인해 주세요.')

def lock_project(c, pid):
    if not c.execute('SELECT id FROM projects WHERE id=%s AND deleted_at IS NULL FOR UPDATE',(pid,)).fetchone():
        raise HTTPException(404, '프로젝트를 찾을 수 없습니다.')

def global_lock(c, number):
    if work_adapter is None:
        c.execute('SELECT pg_advisory_xact_lock(%s)', (number,))
