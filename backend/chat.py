"""v8.2: project team chat. Members of a project read and write; nothing leaves the server.
The browser polls for new messages while the chat screen is open (no websocket: simple and safe
for a free server that sleeps). The leader can send the conversation to the usual AI analysis."""
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Cookie, HTTPException
from pydantic import BaseModel, Field
from collab import require_project, now
from db import db

router = APIRouter(prefix='/api')
KST = timezone(timedelta(hours=9))
MAX_FETCH = 3000      # same as the analysis limit, so the whole chat can be analysed


class ChatPost(BaseModel):
    content: str = Field(min_length=1, max_length=1000)


def local_time(value):
    """Stored as an aware timestamp (PostgreSQL) or ISO text (local QA SQLite) -> KST minute."""
    stamp = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(KST).strftime('%Y-%m-%dT%H:%M:00')


@router.get('/projects/{p}/chat')
def read_chat(p: int, after: int = 0, limit: int = 200, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        rows = c.execute('''SELECT x.id, x.user_id, x.content, x.created_at, u.display_name, u.deleted_at, m.kakao_name
            FROM chat_messages x JOIN users u ON u.id=x.user_id
            LEFT JOIN members m ON m.project_id=x.project_id AND m.user_id=x.user_id
            WHERE x.project_id=%s AND x.id>%s ORDER BY x.id LIMIT %s''',
            (p, max(0, after), max(1, min(limit, MAX_FETCH)))).fetchall()
        messages = [{'id': r['id'], 'user_id': r['user_id'], 'content': r['content'], 'timestamp': local_time(r['created_at']),
                     # the chat name is the name the plan uses for assignees, so AI analysis can match it
                     'speaker': '삭제된 사용자' if r['deleted_at'] else (r['kakao_name'] or r['display_name']),
                     'mine': r['user_id'] == u['id']} for r in rows]
        return {'project_id': p, 'project_name': u['project_name'], 'role': u['role'], 'me': u['id'], 'messages': messages}


@router.post('/projects/{p}/chat')
def post_chat(p: int, payload: ChatPost, teamplan_sid: str | None = Cookie(None)):
    text = payload.content.strip()
    if not text:
        raise HTTPException(422, '메시지를 입력해 주세요.')
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        mid = c.execute('INSERT INTO chat_messages(project_id,user_id,content,created_at) VALUES(%s,%s,%s,%s) RETURNING id',
                        (p, u['id'], text, now().isoformat())).fetchone()['id']
        return {'ok': True, 'id': mid}
