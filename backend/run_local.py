"""로컬 체험용 실행기: Supabase 없이 SQLite + 로컬 파일 저장소로 서버를 띄웁니다.
데이터는 프로젝트 루트의 .work-local/ 에 저장됩니다(.gitignore 제외 대상).
실행: backend 폴더에서  python run_local.py
"""
import os
from pathlib import Path

import db  # backend/.env 가 있으면 먼저 읽음(GEMINI 키 등 재사용)

root = Path(__file__).resolve().parent.parent
data = root / '.work-local'
os.environ.setdefault('TEAMPLAN_PUBLIC_URL', 'http://127.0.0.1:5173')
os.environ.setdefault('TEAMPLAN_SIGNUP_CODE', 'local1234')
if not os.getenv('TEAMPLAN_SIGNUP_CODE'):
    os.environ['TEAMPLAN_SIGNUP_CODE'] = 'local1234'

import work_adapter, storage
work_adapter.enable(data)
storage.local_directory = data / 'objects'

from main import app
import uvicorn

if __name__ == '__main__':
    print('=' * 50)
    print(' TeamPlan AI 로컬 모드 (SQLite, Supabase 불필요)')
    print(' 브라우저:  ' + os.environ['TEAMPLAN_PUBLIC_URL'])
    print(' 가입 코드: ' + os.environ['TEAMPLAN_SIGNUP_CODE'])
    print(' 데이터 위치: ' + str(data))
    print('=' * 50)
    uvicorn.run(app, host='127.0.0.1', port=8000, workers=1, access_log=False)
