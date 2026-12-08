"""Account settings and leader-only project management."""
import re
import secrets
from uuid import uuid4
from fastapi import APIRouter, Cookie, HTTPException, Response
from pydantic import BaseModel, Field
from collab import (session_user, check_password, password_hash, require_project, set_member_kakao,
                    invalidate_assignment, count_auth_attempt, COOKIE, now)
from db import db, lock_project
from textnorm import norm_name, name_key

router=APIRouter(prefix='/api')

class Profile(BaseModel):
    username: str | None = Field(None,max_length=32)
    display_name: str | None = Field(None,max_length=60)
    current_password: str = Field('',max_length=200)

class Password(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str = Field(min_length=8,max_length=200)

class DeleteAccount(BaseModel):
    current_password: str = Field(max_length=200)
    confirm: str

class Kakao(BaseModel):
    kakao_name: str = Field(min_length=1,max_length=40)

class ProjectEdit(BaseModel):
    name: str = Field(min_length=1,max_length=100)
    summary: str = Field(max_length=1000)
    expected_revision: int = Field(ge=1)

class ProjectDelete(BaseModel):
    confirm_name: str
    expected_revision: int = Field(ge=1)

def account(c,sid):
    user=session_user(c,sid)
    row=c.execute('SELECT * FROM users WHERE id=%s AND deleted_at IS NULL FOR UPDATE',(user['id'],)).fetchone()
    if not row:
        raise HTTPException(401,'다시 로그인해 주세요.')
    session_user(c,sid)
    return row

def drop_sessions(c,uid,response):
    c.execute('DELETE FROM sessions WHERE user_id=%s',(uid,))
    response.delete_cookie(COOKIE,path='/')

def rate_check(sid):
    with db() as c:
        username=session_user(c,sid)['username']
    count_auth_attempt(username)

@router.patch('/account')
def edit_profile(payload:Profile,response:Response,teamplan_sid:str|None=Cookie(None)):
    if payload.username is not None: rate_check(teamplan_sid)
    with db() as c:
        u=account(c,teamplan_sid)
        username=u['username'] if payload.username is None else payload.username.strip().lower()
        name=u['display_name'] if payload.display_name is None else norm_name(payload.display_name)
        if not re.fullmatch(r'[a-z0-9_.-]{3,32}',username) or not name:
            raise HTTPException(422,'아이디는 영문 소문자·숫자·._- 3~32자, 이름은 1~60자로 입력해 주세요.')
        relogin=username!=u['username']
        if relogin: check_password(c,u['username'],payload.current_password)
        c.execute('UPDATE users SET username=%s,display_name=%s WHERE id=%s',(username,name,u['id']))
        if relogin: drop_sessions(c,u['id'],response)
        return dict(id=u['id'],username=username,display_name=name,relogin=relogin)

@router.post('/account/password')
def change_password(payload:Password,response:Response,teamplan_sid:str|None=Cookie(None)):
    rate_check(teamplan_sid)
    with db() as c:
        u=account(c,teamplan_sid)
        check_password(c,u['username'],payload.current_password)
        salt=secrets.token_hex(16)
        c.execute('UPDATE users SET salt=%s,password_hash=%s WHERE id=%s',(salt,password_hash(payload.new_password,salt),u['id']))
        drop_sessions(c,u['id'],response)
    return {'relogin':True}

def detach(c,p,uid):
    old=c.execute('DELETE FROM alias_mappings WHERE project_id=%s AND user_id=%s RETURNING alias_key',(p,uid)).fetchone()
    if old: invalidate_assignment(c,p,old['alias_key'])

@router.patch('/projects/{p}/me/kakao-name')
def change_alias(p:int,payload:Kakao,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        lock_project(c,p)
        u=require_project(c,teamplan_sid,p)
        name=set_member_kakao(c,p,u['id'],payload.kakao_name)
        if name!=u['kakao_name']: detach(c,p,u['id'])
        return {'kakao_name':name}

def delete_account(payload,response,sid):
    rate_check(sid)
    with db() as c:
        u=account(c,sid)
        check_password(c,u['username'],payload.current_password)
        if payload.confirm!='계정 삭제': raise HTTPException(422,'계정 삭제 확인 문구를 입력해 주세요.')
        uid=u['id']
        if c.execute('SELECT id FROM projects WHERE leader_id=%s AND deleted_at IS NULL',(uid,)).fetchone():
            raise HTTPException(409,'팀장인 활성 프로젝트를 먼저 정리해 주세요.')
        projects=c.execute('SELECT project_id FROM members WHERE user_id=%s ORDER BY project_id',(uid,)).fetchall()
        for row in projects:
            p=row['project_id']
            c.execute('SELECT id FROM projects WHERE id=%s FOR UPDATE',(p,))
            detach(c,p,uid)
        c.execute('DELETE FROM members WHERE user_id=%s',(uid,))
        c.execute('DELETE FROM analysis_cache WHERE owner_user_id=%s',(uid,))
        c.execute('DELETE FROM plan_requests WHERE user_id=%s',(uid,))
        c.execute("UPDATE users SET deleted_at=%s,username=%s,display_name='삭제된 사용자',salt=%s,password_hash=%s WHERE id=%s",
                  (now().isoformat(),'!deleted-'+uuid4().hex,secrets.token_hex(16),secrets.token_hex(32),uid))
        drop_sessions(c,uid,response)
        return uid

def locked_metadata(c,p,sid,revision):
    lock_project(c,p)
    require_project(c,sid,p,True)
    row=c.execute('SELECT name,metadata_revision FROM projects WHERE id=%s',(p,)).fetchone()
    if row['metadata_revision']!=revision: raise HTTPException(409,'프로젝트 정보가 바뀌었습니다. 새로고침 후 다시 확인해 주세요.')
    return row

@router.patch('/projects/{p}')
def edit_project(p:int,payload:ProjectEdit,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        locked_metadata(c,p,teamplan_sid,payload.expected_revision)
        name=norm_name(payload.name)
        if not name: raise HTTPException(422,'프로젝트 이름을 입력해 주세요.')
        return c.execute('''UPDATE projects SET name=%s,summary=%s,metadata_revision=metadata_revision+1
            WHERE id=%s RETURNING id,name,summary,metadata_revision''',(name,payload.summary.strip(),p)).fetchone()

@router.delete('/projects/{p}')
def delete_project(p:int,payload:ProjectDelete,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        row=locked_metadata(c,p,teamplan_sid,payload.expected_revision)
        if payload.confirm_name!=row['name']: raise HTTPException(422,'프로젝트 이름을 정확히 입력해 주세요.')
        c.execute('UPDATE projects SET deleted_at=%s,metadata_revision=metadata_revision+1 WHERE id=%s',(now().isoformat(),p))
        c.execute('UPDATE invites SET revoked=true WHERE project_id=%s',(p,))
        c.execute('UPDATE sessions SET project_id=NULL WHERE project_id=%s',(p,))
        return {'ok':True}
