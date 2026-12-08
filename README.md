# TeamPlan AI v9.6

TeamPlan AI는 카카오톡 팀 대화에서 업무 후보, 담당자, 마감일과 근거 메시지를 추출해 팀 계획으로 정리하는 협업 웹 서비스입니다. 팀장은 AI가 제시한 초안을 검토해 계획을 확정하고, 팀원은 배정된 업무를 진행해 결과물을 제출합니다. 칸반 보드, 일정, 회의록과 자료실에서 팀의 진행 상황을 확인할 수 있습니다.

## 기술 스택

| 구성 | 기술 |
| --- | --- |
| 화면 | React 19, Vite 7 |
| API | Python, FastAPI, Uvicorn |
| 저장 | PostgreSQL 및 Supabase Storage. 로컬 체험은 SQLite와 로컬 파일 저장소 사용 |
| AI | Google Gemini API |
| 배포 | Docker, Render |

## 로컬에서 실행

Python 3.12와 Node.js 22.12 이상이 필요합니다. 저장소의 루트 폴더에서 다음 명령을 실행합니다.

```bash
python run.py --local
```

실행기는 필요한 라이브러리를 설치하고 브라우저에서 `http://127.0.0.1:5173`을 엽니다. API는 `http://127.0.0.1:8000/api/health`에서 확인할 수 있습니다. 로컬 기본 가입 코드는 `local1234`입니다. 프로젝트와 첨부 파일은 `.work-local/`에 저장되며, 종료하려면 터미널에서 Ctrl+C를 누릅니다.

로컬에서 팀 계정, 계획, 업무 관리 기능을 체험할 수 있습니다. AI 기능까지 사용하려면 `backend/.env.example`을 `backend/.env`로 복사하고 본인의 `GEMINI_API_KEY`와 `GEMINI_MODEL`을 설정합니다. `TEAMPLAN_AI_ALLOWED_USER_IDS`에 AI 기능을 허용할 사용자 ID를 넣고 `TEAMPLAN_AI_DAILY_LIMIT`과 `TEAMPLAN_AI_USER_DAILY_LIMIT`에 각각 양수를 설정한 뒤 서버를 다시 시작합니다.

## PostgreSQL과 Supabase Storage로 실행

별도로 준비한 환경의 PostgreSQL 연결 문자열을 `DATABASE_URL`에, Supabase Storage 설정을 `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET`에 입력합니다. 앱 주소는 `TEAMPLAN_PUBLIC_URL`, 새 팀장 가입에 사용할 코드는 `TEAMPLAN_SIGNUP_CODE`로 설정합니다. 연결값은 실행 환경의 환경변수나 Git에서 제외되는 `backend/.env`에 보관합니다.

```bash
python run.py --db
```

이 명령은 지정한 DB에 스키마 마이그레이션을 적용한 뒤 서버를 실행합니다. 루트의 `Dockerfile`로 이미지를 빌드하는 경우 시작 명령에서 마이그레이션을 적용하고 빌드된 화면과 API를 함께 제공합니다.

## 테스트 실행

백엔드 테스트는 기본적으로 임시 SQLite DB와 모의 AI 응답을 사용합니다. 루트 폴더에서 실행합니다.

```bash
python -m pip install -r backend/requirements.txt pytest
python -m pytest -q backend/tests
```

프런트엔드 테스트와 빌드는 `frontend/`에서 실행합니다.

```bash
npm ci
node --test
npm run build
```

브라우저에서 체험하려면 로컬 서버를 실행하고 가입한 뒤 **새 프로젝트**에서 대화 TXT를 업로드합니다. 화면의 **샘플 대화로 바로 체험하기** 버튼으로 예시를 불러올 수 있습니다. AI를 설정하지 않은 경우에도 **팀장 검토 및 확정** 화면에서 업무를 직접 추가하고 계획을 저장할 수 있습니다.
