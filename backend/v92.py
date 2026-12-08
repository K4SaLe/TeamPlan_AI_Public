"""v9.2 additions: member role tags, team chat AI summary and meeting minutes (회의록) with an AI summary.
Role tags are short names the leader gives each member (기획, 디자인, 발표 …), shown on the roles screen."""
import json
import re
from datetime import date as Date
from typing import Annotated
from fastapi import APIRouter, Cookie, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from collab import require_project, _membership, now
from db import db, lock_project
from textnorm import norm_name

router = APIRouter(prefix='/api')
MAX_ROLES = 5
ROLE_LEN = 20


class RoleTags(BaseModel):
    # each raw name is capped before trimming so a huge string never reaches the clean-up
    roles: list[Annotated[str, StringConstraints(max_length=100)]] = Field(default_factory=list, max_length=MAX_ROLES)


def clean_roles(values):
    out, seen = [], set()
    for raw in values:
        name = norm_name(raw)
        if not name:
            continue
        if len(name) > ROLE_LEN:
            raise HTTPException(422, f'역할 이름은 {ROLE_LEN}자 이하로 입력해 주세요.')
        if name.casefold() not in seen:
            seen.add(name.casefold())
            out.append(name)
    return out


def parse_roles(text):
    try:
        value = json.loads(text) if text else []
    except ValueError:
        return []
    return [str(x) for x in value] if isinstance(value, list) else []


@router.put('/projects/{p}/members/{uid}/roles')
def set_roles(p: int, uid: int, payload: RoleTags, teamplan_sid: str | None = Cookie(None)):
    """Leader only: replace one member's role tags."""
    roles = clean_roles(payload.roles)
    with db() as c:
        lock_project(c, p)
        require_project(c, teamplan_sid, p, leader=True)
        if not _membership(c, p, uid):
            raise HTTPException(404, '프로젝트 팀원을 찾을 수 없습니다.')
        c.execute('UPDATE members SET role_tags=%s WHERE project_id=%s AND user_id=%s',
                  (json.dumps(roles, ensure_ascii=False) if roles else None, p, uid))
        return {'ok': True, 'roles': roles}


# --- AI summaries (team chat; meeting minutes reuse the same shapes) ---------------------------
# The browser pseudonymises names exactly as for the chat analysis (speaker -> 참여자N in order of first
# appearance, names inside the text too, e-mails and phone numbers scrubbed) and the leader confirms
# what is sent. The server knows the real speakers, so it turns 참여자N back into names before saving.
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Summary(BaseModel):
    model_config = ConfigDict(extra='forbid')
    summary: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=700)]
    decisions: list[Short] = Field(max_length=6)
    open_questions: list[Short] = Field(max_length=6)
    next_actions: list[Short] = Field(max_length=6)


class SentMessage(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: int
    speaker: str = Field(min_length=1, max_length=40)
    content: str = Field(max_length=1000)
    timestamp: str | None = Field(default=None, max_length=40)


class ChatSummaryRequest(BaseModel):
    consent_version: str
    messages: list[SentMessage] = Field(min_length=1, max_length=300)


ALIAS = re.compile(r'참여자\s?(\d+)')


def restore(value, real):
    """참여자N -> real name in every string of the AI answer."""
    if isinstance(value, str):
        return ALIAS.sub(lambda m: real.get('참여자' + m.group(1), m.group(0)), value)
    if isinstance(value, list):
        return [restore(x, real) for x in value]
    if isinstance(value, dict):
        return {k: restore(v, real) for k, v in value.items()}
    return value


def aliases_in_order(speakers):
    """Same rule as the browser's speakerAliases: 참여자1, 2 … by first appearance."""
    out = {}
    for name in speakers:
        if name not in out.values():
            out['참여자' + str(len(out) + 1)] = name
    return out


def summary_view(c, p):
    from chat import local_time          # KST minute, like chat timestamps
    row = c.execute('SELECT summary_json,up_to_id,message_count,created_at FROM chat_summaries WHERE project_id=%s', (p,)).fetchone()
    if not row:
        return {'summary': None}
    newer = c.execute('SELECT COUNT(*) AS n FROM chat_messages WHERE project_id=%s AND id>%s', (p, row['up_to_id'])).fetchone()['n']
    return {'summary': json.loads(row['summary_json']), 'up_to_id': row['up_to_id'], 'message_count': row['message_count'],
            'created_at': local_time(row['created_at']), 'newer': newer}


@router.get('/projects/{p}/chat/summary')
def read_chat_summary(p: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        require_project(c, teamplan_sid, p)
        return summary_view(c, p)


@router.post('/projects/{p}/chat/summary')
async def make_chat_summary(p: int, body: ChatSummaryRequest, teamplan_sid: str | None = Cookie(None)):
    """Any member (v9.5.1; was leader only), consent required, counted against the same AI limits as every other AI call."""
    from ai_access import verify          # imported here: assistant imports task_management, which imports this module
    from assistant import generate
    uid = verify(teamplan_sid, body.consent_version)
    ids = [m.id for m in body.messages]
    if len(set(ids)) != len(ids):
        raise HTTPException(422, '메시지 ID가 중복되었습니다.')
    with db() as c:
        require_project(c, teamplan_sid, p)
        rows = c.execute('''SELECT x.id, u.display_name, u.deleted_at, m.kakao_name FROM chat_messages x JOIN users u ON u.id=x.user_id
            LEFT JOIN members m ON m.project_id=x.project_id AND m.user_id=x.user_id
            WHERE x.project_id=%s AND x.id IN (''' + ','.join(['%s'] * len(ids)) + ')', (p, *ids)).fetchall()
    speaker = {r['id']: '삭제된 사용자' if r['deleted_at'] else (r['kakao_name'] or r['display_name']) for r in rows}
    if len(speaker) != len(ids):
        raise HTTPException(422, '이 프로젝트의 팀 채팅 메시지만 요약할 수 있습니다.')
    real = aliases_in_order(speaker[i] for i in ids)
    data = {'messages': [m.model_dump() for m in body.messages]}
    value, source = await generate('chat_summary', data, Summary)
    value = restore(value, real)
    with db() as c:
        require_project(c, teamplan_sid, p)
        c.execute('''INSERT INTO chat_summaries(project_id,summary_json,up_to_id,message_count,created_by,created_at) VALUES(%s,%s,%s,%s,%s,%s)
            ON CONFLICT(project_id) DO UPDATE SET summary_json=excluded.summary_json,up_to_id=excluded.up_to_id,
            message_count=excluded.message_count,created_by=excluded.created_by,created_at=excluded.created_at''',
                  (p, json.dumps(value, ensure_ascii=False), max(ids), len(ids), uid, now().isoformat()))
        return {**summary_view(c, p), 'source': source}


# --- meeting minutes (회의록): written and read by every member, AI summary by any member (v9.5.1) --------------
class MinuteIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)
    meeting_date: Date | None = None
    attendees: str = Field(default='', max_length=300)
    body: str = Field(min_length=1, max_length=20000)


class MinuteEdit(BaseModel):
    expected_revision: int = Field(ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=100)
    meeting_date: Date | None = None
    attendees: str | None = Field(default=None, max_length=300)
    body: str | None = Field(default=None, min_length=1, max_length=20000)


class MinuteSummaryRequest(BaseModel):
    consent_version: str
    expected_revision: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=100)
    attendees: str = Field(default='', max_length=300)
    notes: str = Field(min_length=1, max_length=20000)


def member_aliases(c, p):
    """참여자N -> name, members ordered by account id (the browser masks names in the same order)."""
    rows = c.execute('''SELECT m.user_id, m.kakao_name, u.display_name FROM members m JOIN users u ON u.id=m.user_id
                        WHERE m.project_id=%s ORDER BY m.user_id''', (p,)).fetchall()
    return {'참여자' + str(i + 1): r['kakao_name'] or r['display_name'] for i, r in enumerate(rows)}


def minute_row(c, p, mid):
    row = c.execute('''SELECT x.*, u.display_name, m.kakao_name FROM minutes x JOIN users u ON u.id=x.created_by
        LEFT JOIN members m ON m.project_id=x.project_id AND m.user_id=x.created_by
        WHERE x.id=%s AND x.project_id=%s AND x.active''', (mid, p)).fetchone()
    if not row:
        raise HTTPException(404, '회의록을 찾을 수 없습니다.')
    return dict(row)


def minute_view(row, user):
    from chat import local_time
    return {'id': row['id'], 'title': row['title'], 'meeting_date': str(row['meeting_date']) if row['meeting_date'] else None,
            'attendees': row['attendees'] or '', 'body': row['body'], 'revision': row['revision'],
            'author': row['kakao_name'] or row['display_name'], 'author_id': row['created_by'],
            'created_at': local_time(row['created_at']), 'updated_at': local_time(row['updated_at']),
            'summary': json.loads(row['summary_json']) if row['summary_json'] else None,
            'summary_stale': bool(row['summary_json']) and row['summary_revision'] != row['revision'],
            'can_edit': user['role'] == 'leader' or row['created_by'] == user['id']}


@router.get('/projects/{p}/minutes')
def list_minutes(p: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        rows = c.execute('''SELECT x.id, x.title, x.meeting_date, x.summary_json, u.display_name, m.kakao_name
              FROM minutes x JOIN users u ON u.id=x.created_by
              LEFT JOIN members m ON m.project_id=x.project_id AND m.user_id=x.created_by
              WHERE x.project_id=%s AND x.active ORDER BY x.meeting_date DESC NULLS LAST, x.id DESC''', (p,)).fetchall()
        return {'role': u['role'], 'minutes': [{'id': r['id'], 'title': r['title'], 'has_summary': bool(r['summary_json']),
                'meeting_date': str(r['meeting_date']) if r['meeting_date'] else None,
                'author': r['kakao_name'] or r['display_name']} for r in rows]}


@router.post('/projects/{p}/minutes')
def create_minute(p: int, payload: MinuteIn, teamplan_sid: str | None = Cookie(None)):
    title, body = norm_name(payload.title), payload.body.strip()
    if not title or not body:
        raise HTTPException(422, '제목과 내용을 입력해 주세요.')
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        stamp = now().isoformat()
        mid = c.execute('''INSERT INTO minutes(project_id,title,meeting_date,attendees,body,created_by,updated_by,created_at,updated_at)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
            (p, title, payload.meeting_date.isoformat() if payload.meeting_date else None, payload.attendees.strip(), body,
             u['id'], u['id'], stamp, stamp)).fetchone()['id']
        return minute_view(minute_row(c, p, mid), u)


@router.get('/projects/{p}/minutes/{mid}')
def read_minute(p: int, mid: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        return minute_view(minute_row(c, p, mid), u)


def editable(c, sid, p, mid, expected):
    u = require_project(c, sid, p)
    row = minute_row(c, p, mid)
    if not (u['role'] == 'leader' or row['created_by'] == u['id']):
        raise HTTPException(403, '작성자나 팀장만 고칠 수 있습니다.')
    if row['revision'] != expected:
        raise HTTPException(409, '회의록이 먼저 바뀌었습니다. 다시 불러와 주세요.')
    return u, row


@router.patch('/projects/{p}/minutes/{mid}')
def edit_minute(p: int, mid: int, payload: MinuteEdit, teamplan_sid: str | None = Cookie(None)):
    changes = payload.model_dump(exclude_unset=True, exclude={'expected_revision'}, mode='json')
    if 'title' in changes:
        changes['title'] = norm_name(changes['title'])
    if 'body' in changes:
        changes['body'] = (changes['body'] or '').strip()
    if any(k in changes and not changes[k] for k in ('title', 'body')):
        raise HTTPException(422, '제목과 내용을 입력해 주세요.')
    if 'attendees' in changes:
        changes['attendees'] = (changes['attendees'] or '').strip()
    with db() as c:
        lock_project(c, p)
        u, row = editable(c, teamplan_sid, p, mid, payload.expected_revision)
        changes = {k: v for k, v in changes.items() if str(v or '') != str(row[k] or '')}
        if changes:
            # Keys come only from the MinuteEdit schema.
            c.execute('UPDATE minutes SET ' + ','.join(k + '=%s' for k in changes) + ',revision=revision+1,updated_by=%s,updated_at=%s WHERE id=%s',
                      (*changes.values(), u['id'], now().isoformat(), mid))
        return minute_view(minute_row(c, p, mid), u)


@router.delete('/projects/{p}/minutes/{mid}')
def delete_minute(p: int, mid: int, expected_revision: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        lock_project(c, p)
        editable(c, teamplan_sid, p, mid, expected_revision)
        c.execute('UPDATE minutes SET active=false WHERE id=%s', (mid,))
        return {'ok': True}


@router.post('/projects/{p}/minutes/{mid}/summary')
async def summarize_minute(p: int, mid: int, body: MinuteSummaryRequest, teamplan_sid: str | None = Cookie(None)):
    """Any member, like the chat summary (v9.5.1). The browser sends the minutes with member names masked as 참여자N."""
    from ai_access import verify
    from assistant import generate
    verify(teamplan_sid, body.consent_version)
    with db() as c:
        require_project(c, teamplan_sid, p)
        row = minute_row(c, p, mid)
        if row['revision'] != body.expected_revision:
            raise HTTPException(409, '회의록이 먼저 바뀌었습니다. 다시 불러와 주세요.')
        real = member_aliases(c, p)
    data = {'title': body.title, 'meeting_date': str(row['meeting_date']) if row['meeting_date'] else None,
            'attendees': body.attendees, 'notes': body.notes}
    value, source = await generate('minutes_summary', data, Summary)
    value = restore(value, real)
    with db() as c:
        u = require_project(c, teamplan_sid, p)
        row = minute_row(c, p, mid)
        if row['revision'] != body.expected_revision:
            raise HTTPException(409, '요약하는 동안 회의록이 바뀌었습니다. 다시 요약해 주세요.')
        c.execute('UPDATE minutes SET summary_json=%s, summary_revision=revision WHERE id=%s', (json.dumps(value, ensure_ascii=False), mid))
        return {**minute_view(minute_row(c, p, mid), u), 'source': source}
