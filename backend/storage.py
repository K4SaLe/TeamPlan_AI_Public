"""Private Supabase objects with short DB reservations. Work runner injects local storage."""
import os
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4
import httpx
from fastapi import APIRouter, Cookie, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from db import db, global_lock
from task_management import BASE, authorized, bump, guard

router=APIRouter(prefix='/api')
local_directory=None
MIB=1024**2
SIGNATURES={'.pdf':b'%PDF-', '.png':b'\x89PNG\r\n\x1a\n', '.jpg':b'\xff\xd8\xff', '.jpeg':b'\xff\xd8\xff',
            '.hwp':bytes.fromhex('D0CF11E0A1B11AE1')}
for ext in ('.docx','.pptx','.xlsx','.hwpx','.zip'):
    SIGNATURES[ext]=b'PK'
def validate(name,data):
    ext=Path(name).suffix.lower()
    if not name or len(name)>180 or any(ord(ch)<32 or ch in '/\\' for ch in name):
        raise HTTPException(400,'파일 이름을 확인해 주세요.')
    if not data or ext not in {*SIGNATURES,'.txt'}:
        raise HTTPException(400,'비어 있거나 허용되지 않는 파일입니다.')
    if ext in SIGNATURES and not data.startswith(SIGNATURES[ext]):
        raise HTTPException(400,'파일 내용과 확장자가 일치하지 않습니다.')
    if ext=='.txt' and b'\x00' in data:
        raise HTTPException(400,'텍스트 파일 형식을 확인해 주세요.')

def remote(key):
    url=os.getenv('SUPABASE_URL','').rstrip('/')
    secret=os.getenv('SUPABASE_SECRET_KEY','')
    if not url.startswith('https://') or not secret: raise HTTPException(503,'비공개 Storage 연결을 설정해 주세요.')
    bucket=quote(os.getenv('SUPABASE_STORAGE_BUCKET','teamplan-deliverables'),safe='')
    headers={'apikey':secret}
    if not secret.startswith('sb_secret_'): headers['Authorization']='Bearer '+secret
    return url+'/storage/v1/object/'+bucket+'/'+key,headers

def object_action(method,key,data=None):
    if local_directory is not None:
        path=Path(local_directory)/key
        if method=='POST':
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(data)
        else: path.unlink(missing_ok=True)
        return
    url,headers=remote(key)
    try:
        r=httpx.request(method,url,headers={**headers,'Content-Type':'application/octet-stream'},content=data,timeout=60)
        if method=='DELETE' and r.status_code==404: return
        r.raise_for_status()
    except httpx.HTTPError:
        raise HTTPException(503,'파일 저장소 요청을 완료할 수 없습니다.')

def set_status(d,status):
    with db() as c:
        c.execute('UPDATE deliverables SET status=%s,active=false WHERE id=%s',(status,d))

def cleanup(d,key):
    try:
        object_action('DELETE',key)
    except (HTTPException,OSError):
        set_status(d,'failed')
        return False
    set_status(d,'removed')
    return True

@router.post(BASE+'/deliverables')
def upload(p:int,t:int,file:UploadFile=File(...),expected_revision:int=Form(...),reopen:bool=Form(False),teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        _,task=authorized(c,p,t,teamplan_sid)
        guard(c,task,expected_revision,reopen)
    limit=int(os.getenv('TEAMPLAN_MAX_UPLOAD_MB','20'))*MIB
    data=file.file.read(limit+1)
    if len(data)>limit: raise HTTPException(413,'파일당 용량 한도를 넘었습니다.')
    validate(file.filename or '',data)
    key=f'projects/{p}/tasks/{t}/{uuid4().hex}'
    with db() as c:
        global_lock(c,71002)
        u,task=authorized(c,p,t,teamplan_sid,True)
        guard(c,task,expected_revision,reopen)
        counts=c.execute("""SELECT count(*) AS n,coalesce(sum(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pending
          FROM deliverables WHERE task_id=%s AND kind='file' AND status IN ('ready','pending')""",(t,)).fetchone()
        if counts['pending'] or counts['n']>=int(os.getenv('TEAMPLAN_MAX_FILES_PER_TASK','5')):
            raise HTTPException(409,'진행 중인 전송 또는 업무당 파일 수를 확인해 주세요.')
        total=c.execute("SELECT COALESCE(SUM(size_bytes),0) AS n FROM deliverables WHERE kind='file' AND status<>'removed'").fetchone()['n']
        if total+len(data)>int(os.getenv('TEAMPLAN_MAX_STORAGE_MB','500'))*MIB: raise HTTPException(413,'전체 파일 저장 한도에 도달했습니다.')
        d=c.execute("""INSERT INTO deliverables(task_id,kind,original_name,storage_key,size_bytes,uploader_id,status)
           VALUES(%s,'file',%s,%s,%s,%s,'pending') RETURNING id""",(t,file.filename,key,len(data),u['id'])).fetchone()['id']
    try:
        object_action('POST',key,data)
        with db() as c:
            _,task=authorized(c,p,t,teamplan_sid,True)
            guard(c,task,expected_revision,reopen)
            c.execute("UPDATE deliverables SET status='ready',active=true WHERE id=%s",(d,))
            bump(c,t)
    except Exception:
        cleanup(d,key)
        raise
    return {'ok':True,'id':d}

def get_file(c,t,d):
    row=c.execute("SELECT * FROM deliverables WHERE task_id=%s AND id=%s AND status='ready' AND active",(t,d)).fetchone()
    if not row: raise HTTPException(404,'결과물이 없습니다.')
    return row

@router.get(BASE+'/deliverables/{d}')
def download(p:int,t:int,d:int,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        authorized(c,p,t,teamplan_sid)
        record=get_file(c,t,d)
    if record['kind']=='link': return {'url':record['url']}
    key=record['storage_key']
    if local_directory is not None:
        try: stream=(Path(local_directory)/key).open('rb')
        except OSError: raise HTTPException(503,'저장된 파일을 읽을 수 없습니다.')
        def chunks():
            with stream:
                while part:=stream.read(65536): yield part
    else:
        url,headers=remote(key)
        client=httpx.Client(timeout=45)
        try:
            response=client.send(client.build_request('GET',url,headers=headers),stream=True)
            response.raise_for_status()
        except httpx.HTTPError:
            client.close()
            raise HTTPException(503,'결과물을 가져올 수 없습니다.')
        def chunks():
            try: yield from response.iter_bytes(65536)
            finally:
                response.close()
                client.close()
    return StreamingResponse(chunks(),media_type='application/octet-stream',headers={
        'Content-Disposition':"attachment; filename*=UTF-8''"+quote(record['original_name'],safe=''),
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})

@router.delete(BASE+'/deliverables/{d}')
def remove(p:int,t:int,d:int,expected_revision:int,reopen:bool=False,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        _,task=authorized(c,p,t,teamplan_sid,True)
        guard(c,task,expected_revision,reopen)
        record=get_file(c,t,d)
        c.execute('UPDATE deliverables SET active=false,status=%s WHERE id=%s',('deleting' if record['kind']=='file' else 'removed',d))
        bump(c,t)
    if record['kind']=='file' and not cleanup(d,record['storage_key']):
        raise HTTPException(503,'업무에서 제외했습니다. 저장소 파일 정리는 재확인이 필요합니다.')
    return {'ok':True}
