"""Per-user PostgreSQL analysis cache; no source chat is stored."""
from contextvars import ContextVar
from datetime import datetime,timedelta,timezone
import json
import os
from db import db,global_lock
owner=ContextVar('analysis_owner',default=None)
def enabled():
    return os.getenv('ANALYZE_CACHE','1')!='0'
def read(key,kind='full'):
    if not enabled() or not owner.get(): return None
    cutoff=datetime.now(timezone.utc)-timedelta(days=int(os.getenv('TEAMPLAN_CACHE_TTL_DAYS','30')))
    with db() as c:
        row=c.execute('UPDATE analysis_cache SET accessed_at=%s WHERE owner_user_id=%s AND kind=%s AND cache_key=%s AND created_at>%s RETURNING result_json',
                      (datetime.now(timezone.utc).isoformat(),owner.get(),kind,key,cutoff.isoformat())).fetchone()
        return json.loads(row['result_json']) if row else None
def write(key,data,kind='full'):
    if not enabled() or not owner.get(): return
    raw=json.dumps(data,ensure_ascii=False)
    size=len(raw.encode())
    cap=int(os.getenv('TEAMPLAN_CACHE_MAX_MB','100'))*1024**2
    stamp=datetime.now(timezone.utc)
    cutoff=stamp-timedelta(days=int(os.getenv('TEAMPLAN_CACHE_TTL_DAYS','30')))
    with db() as c:
        if not c.execute('SELECT id FROM users WHERE id=%s AND deleted_at IS NULL FOR UPDATE',(owner.get(),)).fetchone(): return
        global_lock(c,71003)
        c.execute('DELETE FROM analysis_cache WHERE created_at<=%s',(cutoff.isoformat(),))
        used=c.execute('SELECT COALESCE(SUM(size_bytes),0) AS n FROM analysis_cache').fetchone()['n']
        if used+size>cap: return
        c.execute('''INSERT INTO analysis_cache VALUES(%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT(owner_user_id,kind,cache_key) DO UPDATE SET result_json=excluded.result_json,
        created_at=excluded.created_at,accessed_at=excluded.accessed_at,size_bytes=excluded.size_bytes''',
        (owner.get(),kind,key,raw,stamp.isoformat(),stamp.isoformat(),size))
