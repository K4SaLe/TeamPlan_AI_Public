from datetime import datetime, timedelta, timezone
import asyncio
import os
from fastapi import HTTPException
import cache
from collab import session_user
from db import db,global_lock
CONSENT='v5-reviewed'
gate=asyncio.Semaphore(max(1,min(2,int(os.getenv('TEAMPLAN_AI_CONCURRENCY','1')))))

def check_allowed(c,uid):
    # v9.4: '*' allows every signed-in (not deleted) account; the daily budgets below still cap usage.
    raw=[s.strip() for s in os.getenv('TEAMPLAN_AI_ALLOWED_USER_IDS','').split(',')]
    everyone='*' in raw
    ids={s for s in raw if s.isdigit()}
    if not (everyone or str(uid) in ids) or not c.execute('SELECT id FROM users WHERE id=%s AND deleted_at IS NULL',(uid,)).fetchone():
        raise HTTPException(403,'이 계정은 AI 사용 권한이 없습니다.')

def verify(sid,consent):
    with db() as c:
        u=session_user(c,sid)
        check_allowed(c,u['id'])
    if consent!=CONSENT: raise HTTPException(422,'비식별 입력과 전송 범위를 확인해 주세요.')
    cache.owner.set(u['id'])
    return u['id']

async def limited_post(client,url,**kwargs):
    uid=cache.owner.get()
    if not uid: raise HTTPException(403,'로그인 후 다시 시도해 주세요.')
    today=datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    async with gate:
        with db() as c:
            check_allowed(c,uid)
            global_lock(c,71004)
            for scope,key,env in [('all','0','TEAMPLAN_AI_DAILY_LIMIT'),('user',str(uid),'TEAMPLAN_AI_USER_DAILY_LIMIT')]:
                cap=int(os.getenv(env,'0'))
                if cap<=0: raise HTTPException(429,'AI 요청 예산이 설정되지 않았습니다.')
                result=c.execute("""INSERT INTO usage_counters VALUES(%s,%s,%s,'ai',1)
                 ON CONFLICT(scope,scope_id,day,kind) DO UPDATE SET count=usage_counters.count+1
                 WHERE usage_counters.count<%s RETURNING count""",(scope,key,today,cap)).fetchone()
                if not result: raise HTTPException(429,'오늘의 AI 요청 한도에 도달했습니다.')
        return await client.post(url,**kwargs)
