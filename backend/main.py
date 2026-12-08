from db import db, load_settings
load_settings()
import asyncio
import json
import os
import secrets
import time
from pathlib import Path
from fastapi import FastAPI, UploadFile, File, HTTPException, Request, Cookie
from fastapi.middleware.cors import CORSMiddleware
import cache
from ai import (AnalyzeRequest, AnalysisError, analyze, make_chunks, cache_key, configured_model,
                MAX_MESSAGES, MAX_MESSAGE_CHARS, MAX_TOTAL_CHARS)
from parser import parse_chat
from collab import router as collaboration_router

from management import router as management_router, delete_account, DeleteAccount
from fastapi import Response
from ai_access import verify, check_allowed
from collab import session_user
from task_management import router as task_router
from storage import router as file_router
from assistant import router as assistant_router
from chat import router as chat_router
from v92 import router as v92_router
from migrate import VERSION as SCHEMA_VERSION
from fastapi.responses import JSONResponse, FileResponse
from starlette.staticfiles import StaticFiles

app = FastAPI(title="TeamPlan AI",version="9.6")
app.include_router(management_router)
app.include_router(task_router)
app.include_router(file_router)
app.include_router(assistant_router)
app.include_router(chat_router)
app.include_router(v92_router)

from fastapi.exceptions import RequestValidationError

@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    messages={'string_too_short':'필수 내용을 입력해 주세요.', 'string_too_long':'허용 길이를 초과했습니다.',
              'missing':'필수 입력입니다.', 'uuid_parsing':'요청 ID가 유효하지 않습니다.'}
    return JSONResponse({'detail':[{'loc':e['loc'],'type':e['type'],
        'msg':'올바른 날짜를 입력해 주세요.' if e['loc'][-1]=='due_date' else messages.get(e['type'],'입력값을 확인해 주세요.')}
        for e in exc.errors()]},status_code=422)

@app.middleware('http')
async def same_origin(request: Request, call_next):
    if request.url.path.startswith('/api/') and request.method in ('POST','PATCH','DELETE','PUT'):
        origin=request.headers.get('origin','')
        allowed=os.getenv('TEAMPLAN_PUBLIC_URL','http://127.0.0.1:5173').rstrip('/')
        if not origin or origin!=allowed:
            return JSONResponse({'detail':'요청 출처를 확인해 주세요.'},status_code=403)
    response=await call_next(request)
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control']='no-store'
    return response

@app.get('/api/ready')
def ready():
    with db() as c:
        if c.execute('SELECT max(version) AS v FROM schema_version').fetchone()['v']!=SCHEMA_VERSION:
            raise HTTPException(503,'스키마 적용을 확인해 주세요.')
    return {'ready':True}

app.include_router(collaboration_router)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=False, allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Content-Type"])
MAX_FILE_BYTES = 1024 * 1024


def decode_txt(data: bytes) -> tuple[str, str]:
    if b"\x00" in data:
        raise ValueError("텍스트 파일이 아닌 것으로 보입니다.")
    for encoding in ("utf-8-sig", "cp949"):
        try:
            return data.decode(encoding), encoding
        except UnicodeDecodeError:
            pass
    raise ValueError("UTF-8 또는 CP949 인코딩의 카카오톡 TXT 파일만 지원합니다.")


@app.get("/api/health")
def health():
    return {"ok": True, "service": "TeamPlan AI", "version": "9.6"}


@app.get("/api/status")
def status():
    key = bool(os.getenv("GEMINI_API_KEY", "").strip())
    model = configured_model()
    setup_error = "Gemini API 키가 설정되지 않았습니다." if not key else (
        "Gemini 모델 ID 형식을 확인해 주세요." if not model else None)
    return {"ai_configured": key and bool(model), "model": model, "ai_setup_error": setup_error,
            "public_url": os.getenv("TEAMPLAN_PUBLIC_URL", "").strip().rstrip("/") or None}


@app.post("/api/parse")
async def parse(file: UploadFile = File(...)):
    if not (file.filename or "").lower().endswith(".txt"):
        raise HTTPException(400, "TXT 파일만 업로드할 수 있습니다.")
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, "최대 1MB까지 업로드할 수 있습니다.")
    if not data:
        raise HTTPException(400, "파일 내용이 비어 있습니다.")
    try:
        text, encoding = decode_txt(data)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    result = parse_chat(text)
    if not result["messages"]:
        raise HTTPException(422, "지원하는 카카오톡 TXT 대화 형식을 찾지 못했습니다. 날짜·화자 표기를 확인해 주세요.")
    return {"filename": file.filename, "encoding": encoding, "uploaded_bytes": len(data), **result}


# --- Analysis runs as a background job -------------------------------------------------
# A long chat needs many Gemini calls. Holding one HTTP request open for all of them
# looks like a hang (and can hit proxy/browser timeouts), so the client starts a job and
# polls its progress. Jobs live only in memory; the chat text is dropped as soon as the
# job ends and finished results are purged after JOB_TTL seconds.
JOB_TTL = 30 * 60
MAX_ACTIVE_JOBS = 3
JOBS: dict[str, dict] = {}


# Same TXT -> same result: a finished, fully successful analysis is cached for its owner (cache.py)
# by a hash of the messages + model + prompt version. Set ANALYZE_CACHE=0 to disable.
_cache_enabled = cache.enabled


@app.delete('/api/account')
async def remove_account(payload:DeleteAccount,response:Response,teamplan_sid:str|None=Cookie(None)):
    from starlette.concurrency import run_in_threadpool
    uid=await run_in_threadpool(delete_account,payload,response,teamplan_sid)
    for jid,job in list(JOBS.items()):
        if job['owner']==uid:
            running=job.get('task')
            if running and not running.done(): running.cancel()
            JOBS.pop(jid,None)
    return {'ok':True}

def _cache_read(key: str):
    return cache.read(key, "full")


def _cache_write(key: str, result: dict) -> None:
    cache.write(key, result, "full")


def _purge_jobs() -> None:
    now = time.time()
    for job_id in [k for k, j in JOBS.items() if j["finished_at"] and now - j["finished_at"] > JOB_TTL]:
        del JOBS[job_id]


async def _run_job(job_id: str, messages, key: str | None = None, use_cache: bool = True, roles=None) -> None:
    job = JOBS[job_id]
    stats: dict = {}

    def progress(done: int, total: int) -> None:
        job["done"], job["total"] = done, total

    try:
        result = await analyze(messages, on_progress=progress, stats=stats, use_cache=use_cache, roles=roles)
        with db() as c:
            check_allowed(c,job['owner'])
        job["result"] = {"source": "live_llm", "cached": False, "partial": bool(stats.get("failed_chunks")), **result.model_dump()}
        job["status"] = "done"
        if key and not stats.get("failed_chunks"):   # never cache a partly failed analysis
            _cache_write(key, job["result"])
    except HTTPException as exc:
        job["status"],job["error"]="failed",str(exc.detail)
    except AnalysisError as exc:
        job["status"], job["error"] = "failed", str(exc)
    except asyncio.CancelledError:
        job["status"], job["error"] = "cancelled", "사용자가 분석을 취소했습니다."
    except Exception:  # never leak internals / chat text to the client
        job["status"], job["error"] = "failed", "분석 중 예기치 못한 오류가 발생했습니다. 서버 로그를 확인해 주세요."
    finally:
        job["finished_at"] = time.time()
        job.pop("task", None)


@app.post("/api/analyze", status_code=202)
async def analyze_chat(payload: AnalyzeRequest,teamplan_sid:str|None=Cookie(None)):
    uid=verify(teamplan_sid,payload.consent_version)
    messages = payload.messages
    if len({m.id for m in messages}) != len(messages):
        raise HTTPException(422, "중복된 메시지 ID가 있습니다.")
    if any(len(m.content) > MAX_MESSAGE_CHARS for m in messages):
        raise HTTPException(413, f"너무 긴 단일 메시지가 있습니다. (최대 {MAX_MESSAGE_CHARS:,}자)")
    if sum(len(m.content) for m in messages) > MAX_TOTAL_CHARS:
        raise HTTPException(413, f"{MAX_TOTAL_CHARS:,}자 이하의 대화로 분석해 주세요.")
    _purge_jobs()
    job_id = secrets.token_urlsafe(16)
    key = cache_key(messages, payload.team_roles) if _cache_enabled() else None
    cached = _cache_read(key) if key and not payload.force_refresh else None
    if cached:
        JOBS[job_id] = {"owner":uid,"status": "done", "done": 1, "total": 1, "error": None, "finished_at": time.time(),
                        "result": {**cached, "cached": True}}
        return {"job_id": job_id, "status": "done", "done": 1, "total": 1}
    if not os.getenv("GEMINI_API_KEY", "").strip():
        raise HTTPException(503, "GEMINI_API_KEY가 설정되지 않았습니다. backend/.env를 확인해 주세요.")
    if not configured_model():
        raise HTTPException(422, "Gemini 모델 ID 형식을 확인해 주세요.")
    if sum(1 for j in JOBS.values() if j["status"] == "running") >= MAX_ACTIVE_JOBS:
        raise HTTPException(429, "이미 진행 중인 분석이 많습니다. 잠시 후 다시 시도해 주세요.")
    total = len(make_chunks(messages))
    JOBS[job_id] = {"owner":uid,"status": "running", "done": 0, "total": total, "result": None,
                    "error": None, "finished_at": None}
    JOBS[job_id]["task"] = asyncio.create_task(_run_job(job_id, messages, key, not payload.force_refresh, payload.team_roles))  # keep a reference
    return {"job_id": job_id, "status": "running", "done": 0, "total": total}


@app.get("/api/analyze/{job_id}")
async def analyze_status(job_id: str,teamplan_sid:str|None=Cookie(None)):
    _purge_jobs()
    job = JOBS.get(job_id)
    with db() as c:
        uid=session_user(c,teamplan_sid)['id']
    if job is None or uid!=job['owner']:
        raise HTTPException(404, "분석 작업을 찾을 수 없습니다. (서버가 재시작되었거나 보관 시간이 지났습니다.)")
    return {"status": job["status"], "done": job["done"], "total": job["total"],
            "error": job["error"], "result": job["result"] if job["status"] == "done" else None}


@app.delete("/api/analyze/{job_id}")
async def analyze_cancel(job_id: str,teamplan_sid:str|None=Cookie(None)):
    job = JOBS.get(job_id)
    with db() as c:
        uid=session_user(c,teamplan_sid)['id']
    if job is None or uid!=job['owner']:
        raise HTTPException(404, "분석 작업을 찾을 수 없습니다.")
    task = job.get("task")
    if task and not task.done():
        task.cancel()
    return {"status": "cancelling"}

class Frontend(StaticFiles):
    """v9: the page itself (index.html) is checked again on every visit, so a new build shows at once
    instead of an old cached page; Vite's hashed files under assets/ never change and may be cached long."""
    async def get_response(self,path,scope):
        response=await super().get_response(path,scope)
        if path.replace(os.sep,'/').startswith('assets/'):   # Windows gives assets\x.js
            response.headers['Cache-Control']='public, max-age=31536000, immutable'
        elif path in ('.','','index.html') or response.media_type=='text/html':
            response.headers['Cache-Control']='no-cache'
        return response

dist=Path(__file__).resolve().parent.parent/'frontend'/'dist'
if dist.is_dir():
    @app.api_route('/api/{unmatched:path}',methods=['GET','POST','PATCH','DELETE','PUT'])
    def api_missing(unmatched:str):
        raise HTTPException(404,'API 경로가 없습니다.')
    app.mount('/',Frontend(directory=dist,html=True),name='frontend')
