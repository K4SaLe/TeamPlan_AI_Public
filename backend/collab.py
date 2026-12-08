"""TeamPlan accounts, project membership and verified Kakao aliases."""
from datetime import datetime, timedelta, timezone, date
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
from db import db, lock_project
from urllib.parse import unquote

from fastapi import APIRouter, Cookie, HTTPException, Response
from pydantic import BaseModel, Field

from textnorm import canonical_title, name_key, norm_name

router = APIRouter(prefix="/api")
COOKIE = "teamplan_sid"
SESSION_DAYS = 7
INVITE_DAYS = 7


def now():
    return datetime.now(timezone.utc)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def password_hash(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), bytes.fromhex(salt), 310_000).hex()


def create_user(c, username, display_name, password):
    username = (username or '').strip().lower()
    display_name = norm_name(display_name)
    if not re.fullmatch(r'[a-z0-9_.-]{3,32}', username):
        raise HTTPException(422, '아이디는 영문 소문자·숫자·._- 3~32자로 설정해 주세요.')
    if not 1 <= len(display_name) <= 60:
        raise HTTPException(422, '이름을 1~60자로 입력해 주세요.')
    if not 8 <= len(password) <= 200:
        raise HTTPException(422, '비밀번호는 8자 이상이어야 합니다.')
    salt = secrets.token_hex(16)
    cur = c.execute('INSERT INTO users(username,display_name,salt,password_hash) VALUES(%s,%s,%s,%s) RETURNING id',
                        (username, display_name, salt, password_hash(password, salt)))
    return cur.fetchone()['id']


def check_password(c, username, password):
    row = c.execute('SELECT * FROM users WHERE username=%s AND deleted_at IS NULL FOR UPDATE', ((username or '').strip().lower(),)).fetchone()
    if not row or not hmac.compare_digest(row['password_hash'], password_hash(password, row['salt'])):
        raise HTTPException(401, '아이디 또는 비밀번호가 올바르지 않습니다.')
    return row['id']


def set_session(c, response, user_id, project_id=None):
    token = secrets.token_urlsafe(40)
    c.execute('INSERT INTO sessions(token_hash,user_id,expires,project_id) VALUES(%s,%s,%s,%s)',
              (digest(token), user_id, (now() + timedelta(days=SESSION_DAYS)).isoformat(), project_id))
    secure = os.getenv('TEAMPLAN_PUBLIC_URL', '').startswith('https://')
    # samesite=lax: an invite link opened from KakaoTalk is a cross-site navigation.
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS*86400, httponly=True,
                        secure=secure, samesite='lax', path='/')


def _membership(c, project_id, user_id):
    return c.execute('''SELECT m.role, m.kakao_name, p.id AS project_id, p.name AS project_name
                        FROM members m JOIN projects p ON p.id=m.project_id
                        WHERE m.project_id=%s AND m.user_id=%s AND p.deleted_at IS NULL''', (project_id, user_id)).fetchone()


def session_user(c, sid):
    """The logged-in account and its active project (None when it has no project yet)."""
    if not sid:
        raise HTTPException(401, '로그인이 필요합니다.')
    row = c.execute('''SELECT u.id, u.username, u.display_name, s.project_id AS active
                       FROM sessions s JOIN users u ON u.id=s.user_id
                       WHERE s.token_hash=%s AND s.expires>%s AND u.deleted_at IS NULL''', (digest(sid), now().isoformat())).fetchone()
    if not row:
        raise HTTPException(401, '로그인이 만료됐거나 유효하지 않습니다.')
    user = {'id': row['id'], 'username': row['username'], 'display_name': row['display_name'],
            'project_id': None, 'project_name': None, 'role': None, 'kakao_name': None}
    member = _membership(c, row['active'], row['id']) if row['active'] is not None else None
    if member is None:   # fall back to the newest project the account belongs to
        latest = c.execute('SELECT m.project_id FROM members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=%s AND p.deleted_at IS NULL ORDER BY m.project_id DESC LIMIT 1',
                           (row['id'],)).fetchone()
        if latest:
            member = _membership(c, latest['project_id'], row['id'])
            c.execute('UPDATE sessions SET project_id=%s WHERE token_hash=%s', (latest['project_id'], digest(sid)))
    if member:
        user.update(project_id=member['project_id'], project_name=member['project_name'],
                    role=member['role'], kakao_name=member['kakao_name'])
    return user


def require_project(c, sid, project_id, leader=False):
    user = session_user(c, sid)
    member = _membership(c, project_id, user['id'])
    if not member:
        raise HTTPException(404, '프로젝트를 찾을 수 없습니다.')
    if leader and member['role'] != 'leader':
        raise HTTPException(403, '팀장만 수행할 수 있습니다.')
    return {**user, **dict(member)}

def select_project(c, sid, project_id):
    c.execute('UPDATE sessions SET project_id=%s WHERE token_hash=%s', (project_id, digest(sid)))


def list_projects(c, user_id):
    rows = c.execute('''SELECT p.id, p.name, p.summary, p.metadata_revision, m.role, m.kakao_name,
                          (SELECT MAX(version) FROM plan_versions v WHERE v.project_id=p.id) AS version,
                          (SELECT COUNT(*) FROM members x WHERE x.project_id=p.id) AS member_count,
                          EXISTS(SELECT 1 FROM alias_mappings a WHERE a.project_id=p.id AND a.user_id=m.user_id) AS linked
                        FROM members m JOIN projects p ON p.id=m.project_id
                        WHERE m.user_id=%s AND p.deleted_at IS NULL ORDER BY p.id DESC''', (user_id,)).fetchall()
    return [{**dict(r), 'version': r['version'] or 0, 'linked': bool(r['linked'])} for r in rows]


# --- KakaoTalk names ------------------------------------------------------------------

def clean_kakao(name):
    name = norm_name(name)
    if not 1 <= len(name) <= 40:
        raise HTTPException(422, '카톡 대화방에서 쓰는 이름을 1~40자로 입력해 주세요.')
    return name


def taken_kakao_keys(c, project_id, except_user=None):
    """Names already used in this project: chosen by a member or confirmed by the leader."""
    keys = {r['kakao_key'] for r in c.execute(
        'SELECT kakao_key FROM members WHERE project_id=%s AND kakao_key IS NOT NULL AND user_id IS DISTINCT FROM %s',
        (project_id, except_user))}
    keys |= {name_key(r['alias']) for r in c.execute(
        'SELECT alias FROM alias_mappings WHERE project_id=%s AND user_id IS DISTINCT FROM %s', (project_id, except_user))}
    return keys


def set_member_kakao(c, project_id, user_id, name):
    name = clean_kakao(name)
    if name_key(name) in taken_kakao_keys(c, project_id, except_user=user_id):
        raise HTTPException(409, f"'{name}'은(는) 이 프로젝트에서 이미 다른 팀원이 사용 중인 이름입니다. "
                                 "본인 이름이 맞다면 팀장에게 확인해 주세요.")
    c.execute('UPDATE members SET kakao_name=%s, kakao_key=%s WHERE project_id=%s AND user_id=%s',
                  (name, name_key(name), project_id, user_id))
    return name


def auto_link(c, project_id, user_id, name):
    """v9.1: a member who joins with their own chat name from the plan is linked to it at once, so they see
    their tasks without waiting for the leader (who can still change or remove it in 팀원 관리).
    Only when the name is a plan assignee that nobody holds yet and the account has no link here."""
    key = name_key(name)
    names = {name_key(r['assignee_name']) for r in c.execute(
        'SELECT assignee_name FROM tasks WHERE project_id=%s AND active AND assignee_name IS NOT NULL', (project_id,))}
    if not key or key not in names:
        return False
    if c.execute('SELECT 1 FROM alias_mappings WHERE project_id=%s AND (alias_key=%s OR user_id=%s)',
                 (project_id, key, user_id)).fetchone():
        return False
    c.execute('INSERT INTO alias_mappings(project_id,alias,alias_key,user_id) VALUES(%s,%s,%s,%s)',
              (project_id, norm_name(name), key, user_id))
    return True


# --- request models ---------------------------------------------------------------------

def count_auth_attempt(username):
    """Shared fixed ten-minute windows. Failed authentication still consumes an attempt."""
    stamp = now()
    window = stamp.replace(minute=stamp.minute // 10 * 10, second=0, microsecond=0).isoformat()
    with db() as c:
        c.execute("DELETE FROM usage_counters WHERE kind='auth' AND day<%s", (window,))
        for scope, key, limit in [('all', '0', 300), ('account', digest(username.strip().lower()), 25)]:
            row = c.execute("""INSERT INTO usage_counters(scope,scope_id,day,kind,count)
                VALUES(%s,%s,%s,'auth',1)
                ON CONFLICT(scope,scope_id,day,kind) DO UPDATE SET count=usage_counters.count+1
                WHERE usage_counters.count < %s RETURNING count""",(scope,key,window,limit)).fetchone()
            if not row:
                raise HTTPException(429,'로그인·가입 시도가 많습니다. 잠시 후 다시 시도해 주세요.')


class Login(BaseModel):
    username: str = Field(min_length=1,max_length=64)
    password: str = Field(min_length=1,max_length=200)


class Signup(Login):
    signup_code: str = ''
    display_name: str = Field(min_length=1, max_length=60)


class Register(Login):
    """New account created from an invite. Older clients may omit display_name."""
    invite_token: str
    kakao_name: str = Field(min_length=1, max_length=40)
    display_name: str | None = Field(default=None,max_length=60)


class JoinInvite(BaseModel):
    invite_token: str
    kakao_name: str | None = Field(default=None, max_length=40)


class NewProject(BaseModel):
    summary: str = Field(default="", max_length=1000)
    name: str = Field(min_length=1, max_length=100)
    kakao_name: str | None = Field(default=None, max_length=40)


class SelectProject(BaseModel):
    project_id: int


class TaskDraft(BaseModel):
    title: str = Field(min_length=1, max_length=150)
    assignee_name: str | None = None
    due_date: str | None = None
    deliverable: str | None = None
    evidence_ids: list[str] = Field(default_factory=list, max_length=100)
    needs_review: bool = False
    review_question: str | None = None
    change_note: str | None = None
    reviewed: bool = False  # User explicitly reviewed any unresolved item.
    source: str = 'ai'  # ai or manual





class MapAlias(BaseModel):
    alias: str = Field(min_length=1, max_length=100)
    user_id: int
    expected_previous_user_id: int | None = None


class UnmapAlias(BaseModel):
    alias: str = Field(min_length=1, max_length=100)


# --- auth & projects --------------------------------------------------------------------

@router.get('/auth/status')
def auth_status(teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        try:
            user = session_user(c, teamplan_sid)
        except HTTPException:
            return {'user': None, 'projects': []}
        return {'user': user, 'projects': list_projects(c, user['id'])}


@router.post('/auth/signup')
def auth_signup(payload: Signup, response: Response):
    """Plain account (e.g. a leader before creating the first project)."""
    count_auth_attempt(payload.username)
    with db() as c:
        code = os.getenv('TEAMPLAN_SIGNUP_CODE','')
        if not code or not secrets.compare_digest(payload.signup_code.encode(),code.encode()):
            raise HTTPException(403,'가입 코드를 확인해 주세요.')
        uid = create_user(c, payload.username, payload.display_name, payload.password)
        set_session(c, response, uid)
        return {'ok': True, 'user_id': uid}


@router.post('/auth/login')
def auth_login(payload: Login, response: Response):
    count_auth_attempt(payload.username)
    with db() as c:
        set_session(c, response, check_password(c, payload.username, payload.password))
        return {'ok': True}


@router.post('/auth/logout')
def auth_logout(response: Response, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        if teamplan_sid:
            c.execute('DELETE FROM sessions WHERE token_hash=%s', (digest(teamplan_sid),))
    response.delete_cookie(COOKIE, path='/')
    return {'ok': True}


@router.get('/projects')
def projects_list(teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        user = session_user(c, teamplan_sid)
        return {'active': user['project_id'], 'projects': list_projects(c, user['id'])}


@router.post('/projects')
def projects_create(payload: NewProject, teamplan_sid: str | None = Cookie(None)):
    """Create a new team project; the creator becomes its leader and it becomes active."""
    with db() as c:
        return create_project(c,payload,teamplan_sid)


def create_project(c,payload,sid):
    user = session_user(c, sid)
    if not c.execute('SELECT id FROM users WHERE id=%s AND deleted_at IS NULL FOR UPDATE',(user['id'],)).fetchone():
        raise HTTPException(401,'로그인이 필요합니다.')
    name = norm_name(payload.name)
    if not name:
        raise HTTPException(422, '프로젝트 이름을 입력해 주세요.')
    pid = c.execute('INSERT INTO projects(name,leader_id,summary) VALUES(%s,%s,%s) RETURNING id', (name, user['id'],payload.summary)).fetchone()['id']
    c.execute('INSERT INTO members(project_id,user_id,role) VALUES(%s,%s,%s)', (pid, user['id'], 'leader'))
    if payload.kakao_name and payload.kakao_name.strip():
        set_member_kakao(c, pid, user['id'], payload.kakao_name)
    select_project(c, sid, pid)
    return {'ok': True, 'project_id': pid}


@router.post('/projects/select')
def projects_select(payload: SelectProject, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        user = session_user(c, teamplan_sid)
        if not _membership(c, payload.project_id, user['id']):
            raise HTTPException(403, '참여하지 않은 프로젝트입니다.')
        select_project(c, teamplan_sid, payload.project_id)
        return {'ok': True}


# --- invites ----------------------------------------------------------------------------

def invite_token(value: str) -> str:
    """Accept either the bare token or the whole invite link pasted by a member."""
    value = (value or '').strip()
    match = re.search(r'[?&]invite=([^&#\s]+)', value)
    if match:
        value = unquote(match.group(1))
    return value


def valid_invite(c, token):
    token = invite_token(token)
    row = c.execute('SELECT i.project_id FROM invites i JOIN projects p ON p.id=i.project_id WHERE i.token_hash=%s AND i.expires>%s AND NOT i.revoked AND p.deleted_at IS NULL',
                    (digest(token), now().isoformat())).fetchone()
    if not row:
        raise HTTPException(400, '초대 링크가 만료되었거나 잘못되었습니다. 팀장에게 새 링크를 요청해 주세요.')
    return row['project_id']


def locked_invite(c, token):
    pid = valid_invite(c, token)
    lock_project(c, pid)
    return valid_invite(c, token)

def check_space(c, pid):
    n = c.execute('SELECT COUNT(*) AS n FROM members WHERE project_id=%s',(pid,)).fetchone()['n']
    if n >= 8:
        raise HTTPException(409, '팀장 포함 최대 8명까지 참여할 수 있습니다.')

@router.get('/invites/check')
def invites_check(token: str, teamplan_sid: str | None = Cookie(None)):
    """What a person opening an invite link needs: team name and which names are still free."""
    with db() as c:
        project_id = valid_invite(c, token)
        project = c.execute('SELECT name FROM projects WHERE id=%s', (project_id,)).fetchone()
        taken = taken_kakao_keys(c, project_id)
        names = sorted({norm_name(t.get('assignee_name')) for t in c.execute('SELECT assignee_name FROM tasks WHERE project_id=%s AND active',(project_id,))
                        if t.get('assignee_name')})
        me = None
        if teamplan_sid:
            try:
                user = session_user(c, teamplan_sid)
                m = _membership(c, project_id, user['id'])
                me = {'username': user['username'], 'already_member': bool(m),
                      'kakao_name': m['kakao_name'] if m else None}
            except HTTPException:
                pass
        return {'project_id': project_id, 'project_name': project['name'],
                'assignee_names': [n for n in names if name_key(n) not in taken],
                'taken_names': [], 'me': me}


@router.post('/auth/register')
def auth_register(payload: Register, response: Response):
    """New account through an invite link. The KakaoTalk name is fixed for this project."""
    count_auth_attempt(payload.username)
    with db() as c:
        project_id = locked_invite(c, payload.invite_token)
        check_space(c, project_id)
        kakao = clean_kakao(payload.kakao_name)
        if name_key(kakao) in taken_kakao_keys(c, project_id):   # check before creating the account
            raise HTTPException(409, f"'{kakao}'은(는) 이 프로젝트에서 이미 다른 팀원이 사용 중인 이름입니다. "
                                     "본인 이름이 맞다면 팀장에게 확인해 주세요.")
        uid = create_user(c, payload.username, payload.display_name if payload.display_name is not None else kakao, payload.password)
        c.execute('INSERT INTO members(project_id,user_id,role) VALUES(%s,%s,%s)', (project_id, uid, 'member'))
        set_member_kakao(c, project_id, uid, kakao)
        linked = auto_link(c, project_id, uid, kakao)
        set_session(c, response, uid, project_id)
        return {'ok': True, 'project_id': project_id, 'linked': linked}


@router.post('/invites/join')
def invites_join(payload: JoinInvite, teamplan_sid: str | None = Cookie(None)):
    """Join another project with the account that is already logged in."""
    with db() as c:
        user = session_user(c, teamplan_sid)
        if not c.execute("SELECT id FROM users WHERE id=%s AND deleted_at IS NULL FOR UPDATE",(user["id"],)).fetchone(): raise HTTPException(401,"다시 로그인해 주세요.")
        project_id = locked_invite(c, payload.invite_token)
        if _membership(c, project_id, user['id']):
            select_project(c, teamplan_sid, project_id)
            return {'ok': True, 'project_id': project_id, 'already_member': True}
        check_space(c, project_id)
        if not (payload.kakao_name or '').strip():
            raise HTTPException(422, '이 프로젝트의 카톡 대화방에서 쓰는 이름을 선택해 주세요.')
        c.execute('INSERT INTO members(project_id,user_id,role) VALUES(%s,%s,%s)', (project_id, user['id'], 'member'))
        name = set_member_kakao(c, project_id, user['id'], payload.kakao_name)
        linked = auto_link(c, project_id, user['id'], name)
        select_project(c, teamplan_sid, project_id)
        return {'ok': True, 'project_id': project_id, 'already_member': False, 'linked': linked}


@router.post('/projects/{p}/invites')
def invites_create(p: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        lock_project(c, p)
        user = require_project(c, teamplan_sid, p, leader=True)
        token = secrets.token_urlsafe(28)
        c.execute('INSERT INTO invites VALUES(%s,%s,%s,false)',
                  (digest(token), user['project_id'], (now()+timedelta(days=INVITE_DAYS)).isoformat()))
        base = os.getenv('TEAMPLAN_PUBLIC_URL', '').strip().rstrip('/') or None
        return {'token': token, 'expires_in_days': INVITE_DAYS, 'base_url': base,
                'project_name': user['project_name']}


# --- plans ------------------------------------------------------------------------------

def current_plan(c, project_id):
    row = c.execute('SELECT version,tasks_json,approved_at,approved_by FROM plan_versions '
                    'WHERE project_id=%s ORDER BY version DESC LIMIT 1', (project_id,)).fetchone()
    if not row:
        return {'version': 0, 'tasks': [], 'approved_at': None}
    return {'version': row['version'], 'tasks': json.loads(row['tasks_json']), 'approved_at': row['approved_at']}


# --- team mapping -----------------------------------------------------------------------

@router.get('/projects/{p}/team')
def team_roster(p: int, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        user = require_project(c, teamplan_sid, p)
        if user['role']!='leader':
            return {'members':[dict(r) for r in c.execute('SELECT u.display_name,m.role,m.kakao_name FROM members m JOIN users u ON u.id=m.user_id WHERE m.project_id=%s',(p,))], 'mappings':[]}
        members = c.execute('''SELECT u.id, u.display_name, u.username, m.role, m.kakao_name
                               FROM members m JOIN users u ON u.id=m.user_id
                               WHERE m.project_id=%s ORDER BY m.role ASC, u.id''', (user['project_id'],)).fetchall()
        mappings = c.execute('SELECT alias,user_id FROM alias_mappings WHERE project_id=%s',
                             (user['project_id'],)).fetchall()
        return {'members': [dict(r) for r in members], 'mappings': [dict(r) for r in mappings]}


def invalidate_assignment(c, pid, key):
    c.execute("""UPDATE tasks SET revision=revision+1,change_reason=NULL,updated_at=CURRENT_TIMESTAMP
                 WHERE project_id=%s AND assignee_key=%s AND active""",(pid,key))


@router.post('/projects/{p}/team/map')
def team_map(p: int, payload: MapAlias, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        lock_project(c, p)
        user = require_project(c, teamplan_sid, p, leader=True)
        pid = user['project_id']
        if not _membership(c, pid, payload.user_id):
            raise HTTPException(422, '프로젝트에 등록된 계정을 선택해 주세요.')
        alias = norm_name(payload.alias)
        if alias not in {norm_name(t.get('assignee_name')) for t in c.execute('SELECT assignee_name FROM tasks WHERE project_id=%s AND active',(pid,))}:
            raise HTTPException(422, '확정 계획에 존재하는 담당 후보 이름만 연결할 수 있습니다.')
        other = c.execute('SELECT alias FROM alias_mappings WHERE project_id=%s AND user_id=%s AND alias<>%s',
                          (pid, payload.user_id, alias)).fetchone()
        if other:   # one account <-> one assignee name
            raise HTTPException(409, f"이 계정은 이미 '{other['alias']}'에 연결되어 있습니다. 먼저 그 연결을 해제해 주세요.")
        holder = c.execute('SELECT user_id FROM members WHERE project_id=%s AND kakao_key=%s AND user_id<>%s',
                           (pid, name_key(alias), payload.user_id)).fetchone()
        if holder:
            raise HTTPException(409, f"'{alias}'은(는) 다른 팀원이 가입할 때 자기 이름으로 선택했습니다. 그 팀원 계정을 연결해 주세요.")
        key = name_key(alias)
        previous = c.execute('SELECT user_id FROM alias_mappings WHERE project_id=%s AND alias_key=%s',
                             (pid,key)).fetchone()
        old_id = previous['user_id'] if previous else None
        if ('expected_previous_user_id' in payload.model_fields_set
                and payload.expected_previous_user_id != old_id):
            raise HTTPException(409, '담당자 연결이 먼저 변경되었습니다. 팀원 목록을 새로고침해 주세요.')
        if old_id != payload.user_id:
            invalidate_assignment(c,pid,key)
        c.execute('INSERT INTO alias_mappings(project_id,alias,alias_key,user_id) VALUES(%s,%s,%s,%s) '
                  'ON CONFLICT(project_id,alias_key) DO UPDATE SET user_id=excluded.user_id,alias=excluded.alias',
                  (pid, alias, name_key(alias), payload.user_id))
        return {'ok': True}


@router.post('/projects/{p}/team/unmap')
def team_unmap(p: int, payload: UnmapAlias, teamplan_sid: str | None = Cookie(None)):
    with db() as c:
        lock_project(c, p)
        user = require_project(c, teamplan_sid, p, leader=True)
        key=name_key(payload.alias)
        removed=c.execute('DELETE FROM alias_mappings WHERE project_id=%s AND alias_key=%s',(p,key))
        if removed.rowcount:
            invalidate_assignment(c,p,key)
        return {'ok': True}


class RemoveMember(BaseModel):
    user_id: int


@router.post('/projects/{p}/team/remove')
def team_remove(p: int, payload: RemoveMember, teamplan_sid: str | None = Cookie(None)):
    """Leader removes a member (e.g. joined with the wrong KakaoTalk name). The person can
    join again with a new invite link and pick the right name."""
    with db() as c:
        lock_project(c, p)
        user = require_project(c, teamplan_sid, p, leader=True)
        pid = user['project_id']
        member = _membership(c, pid, payload.user_id)
        if not member:
            raise HTTPException(404, '이 프로젝트의 팀원이 아닙니다.')
        if member['role'] == 'leader':
            raise HTTPException(422, '팀장은 내보낼 수 없습니다.')
        old=c.execute('DELETE FROM alias_mappings WHERE project_id=%s AND user_id=%s RETURNING alias_key',(pid,payload.user_id)).fetchone()
        if old:
            invalidate_assignment(c,pid,old['alias_key'])
        c.execute('DELETE FROM members WHERE project_id=%s AND user_id=%s', (pid, payload.user_id))
        c.execute('UPDATE sessions SET project_id=NULL WHERE user_id=%s AND project_id=%s', (payload.user_id, pid))
        return {'ok': True}


