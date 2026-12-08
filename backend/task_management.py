"""Project-scoped plans, task progress and review workflows."""
import json
import hashlib
import re
from uuid import UUID
from pydantic import field_validator
from collab import NewProject, create_project
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from fastapi.encoders import jsonable_encoder
from fastapi import APIRouter, Cookie, HTTPException
from pydantic import BaseModel, Field, HttpUrl
from collab import (TaskDraft, require_project, session_user, list_projects, current_plan,
                    canonical_title, name_key, norm_name, now)
from db import db, lock_project
from v92 import parse_roles

router = APIRouter(prefix='/api')
BASE = '/projects/{p}/tasks/{t}'
Rule = Literal['CHECKLIST','DELIVERABLE','LEADER_APPROVAL']

class Item(BaseModel):
    subtask_id: int | None = None
    title: str = Field(min_length=1,max_length=180)
    completion_criterion: str = Field(min_length=1,max_length=500)

    @field_validator('title','completion_criterion',mode='before')
    @classmethod
    def trim_item(cls,v):
        return v.strip() if isinstance(v,str) else v

class PlanTask(TaskDraft):
    task_id: int | None = None
    completion_rule: Rule = 'CHECKLIST'
    approved_evidence_summary: str = Field(default='',max_length=500)
    subtasks: list[Item] | None = Field(default=None,max_length=100)

    @field_validator('title',mode='before')
    @classmethod
    def trim_title(cls,v):
        return v.strip() if isinstance(v,str) else v

    @field_validator('due_date')
    @classmethod
    def valid_date(cls,v):
        if v:
            if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}',v):
                raise ValueError('날짜 형식')
            date.fromisoformat(v)
        return v

class Plan(BaseModel):
    base_metadata_revision: int | None = Field(default=None,ge=1)
    base_plan_version: int = Field(ge=0)
    base_task_revisions: dict[int,int]
    project_summary: str = Field(max_length=1000)
    analysis_source: Literal['sample','live','cache','manual','partial']
    tasks: list[PlanTask] = Field(min_length=1,max_length=300)

class Revision(BaseModel):
    expected_revision: int = Field(ge=1)
    reopen: bool = False

class NewItem(Revision, Item):
    pass

class EditItem(Revision):
    title: str | None = Field(default=None,min_length=1,max_length=180)
    completion_criterion: str | None = Field(default=None,min_length=1,max_length=500)
    done: bool | None = None

class Meta(Revision):
    title: str | None = Field(default=None,min_length=1,max_length=150)
    assignee_name: str | None = Field(default=None,max_length=40)
    due_date: date | None = None
    start_date: date | None = None     # v9.2: optional, for the Gantt chart
    deliverable: str | None = Field(default=None,max_length=500)
    completion_rule: Rule | None = None

class Link(Revision):
    url: HttpUrl

class Submit(Revision):
    note: str = Field(default='',max_length=500)   # v9.5: 완료 메모, enough for a task without a file

class Decision(Revision):
    submission_id: int
    decision: Literal['approve','request_changes']
    comment: str = Field(default='',max_length=500)

def rows(c,sql,args=()):
    return [dict(r) for r in c.execute(sql,args).fetchall()]

def progress(done,total):
    return dict(done=done,total=total,percent=round(100*done/total,1) if total else None)

def state(task,done,total,files,latest):
    all_done = total > 0 and done == total
    rule = task['completion_rule']
    current = latest and latest['submitted_revision'] == task['revision']
    if not total:
        # v9.5: a task without a checklist is "결과물(또는 완료 메모) 제출 -> 팀장 승인"
        # v9.6: whatever rule it was saved with (older plans default to CHECKLIST), so it never gets stuck
        if current and (files or latest.get('note')):
            if latest['decision']=='approve':
                return 'COMPLETED'
            if not latest['decision']:
                return 'PENDING_REVIEW'
        if task['change_reason']:
            return 'CHANGES_REQUESTED'
        return 'IN_PROGRESS' if files else 'TODO'
    if all_done:
        if rule=='CHECKLIST' or (rule=='DELIVERABLE' and files):
            return 'COMPLETED'
        if rule=='LEADER_APPROVAL' and files and current:
            if latest['decision']=='approve':
                return 'COMPLETED'
            if not latest['decision']:
                return 'PENDING_REVIEW'
    if task['change_reason'] and rule=='LEADER_APPROVAL':
        return 'CHANGES_REQUESTED'
    return 'IN_PROGRESS' if done else 'TODO'

def read_task(c,p,t):
    task=c.execute('SELECT * FROM tasks WHERE id=%s AND project_id=%s AND active',(t,p)).fetchone()
    if not task:
        raise HTTPException(404,'업무를 찾을 수 없습니다.')
    return dict(task)

def authorized(c,p,t,sid,write=False,leader=False):
    if write:
        lock_project(c,p)
    user=require_project(c,sid,p,leader)
    task=read_task(c,p,t)
    mapping=c.execute('SELECT user_id FROM alias_mappings WHERE project_id=%s AND alias_key=%s',
                      (p,task['assignee_key'])).fetchone()
    if user['role']!='leader' and (not mapping or mapping['user_id']!=user['id']):
        raise HTTPException(403,'팀장과 확인된 담당자만 열 수 있습니다.')
    return user,task

def items(c,t):
    return rows(c,'SELECT id AS subtask_id,title,completion_criterion,done,sort_order FROM subtasks WHERE task_id=%s AND active ORDER BY sort_order,id',(t,))

def latest_submission(c,t):
    return c.execute('''SELECT s.id,s.submitted_revision,s.note,r.decision,r.comment FROM task_submissions s
       LEFT JOIN task_reviews r ON r.submission_id=s.id WHERE s.task_id=%s ORDER BY s.id DESC LIMIT 1''',(t,)).fetchone()

def details(c,task):
    t=task['id']
    checks=items(c,t)
    files=rows(c,"SELECT id,kind,original_name,url,size_bytes FROM deliverables WHERE task_id=%s AND active AND status='ready' ORDER BY id",(t,))
    last=latest_submission(c,t)
    done=sum(bool(s['done']) for s in checks)
    status=state(task,done,len(checks),len(files),last)
    return {**task,**json.loads(task['details_json']), 'task_id':t,'subtasks':checks,'deliverables':files,
            'progress':progress(done,len(checks)),'status':status,'latest_submission':last}

def check_revision(task,rev):
    if rev != task['revision']:
        raise HTTPException(409,f"업무가 변경되었습니다. 현재 버전 {task['revision']}을 다시 확인해 주세요.")

def guard(c,task,rev,reopen):
    check_revision(task,rev)
    if not reopen and details(c,task)['status'] in ('COMPLETED','PENDING_REVIEW'):
        raise HTTPException(409,'검토 또는 완료 상태를 다시 열어 주세요.')

def bump(c,t):
    c.execute('UPDATE tasks SET revision=revision+1, updated_at=CURRENT_TIMESTAMP WHERE id=%s',(t,))

def add_item(c,t,title,criterion,uid,order):
    if not title.strip() or not criterion.strip():
        raise HTTPException(422,'세부 업무명과 완료 기준을 입력해 주세요.')
    c.execute('INSERT INTO subtasks(task_id,title,completion_criterion,updated_by,sort_order) VALUES(%s,%s,%s,%s,%s)',
              (t,title.strip(),criterion.strip(),uid,order))

def sync_items(c,t,requested,uid):
    old={s['subtask_id']:s for s in items(c,t)}
    seen=set()
    changed=False
    for index,s in enumerate(requested):
        title,criterion=s.title.strip(),s.completion_criterion.strip()
        if not title or not criterion:
            raise HTTPException(422,'세부 업무의 제목과 완료 기준을 입력해 주세요.')
        if s.subtask_id is None:
            add_item(c,t,title,criterion,uid,index)
            changed=True
            continue
        prev=old.get(s.subtask_id)
        if not prev or s.subtask_id in seen:
            raise HTTPException(422,'세부 업무 ID가 잘못되었습니다.')
        seen.add(s.subtask_id)
        if (prev['title'],prev['completion_criterion'],prev['sort_order'])!=(title,criterion,index):
            c.execute('UPDATE subtasks SET title=%s,completion_criterion=%s,sort_order=%s,updated_by=%s,updated_at=CURRENT_TIMESTAMP WHERE id=%s',
                      (title,criterion,index,uid,s.subtask_id))
            changed=True
    for sid in old.keys()-seen:
        c.execute('UPDATE subtasks SET active=false,updated_by=%s,updated_at=CURRENT_TIMESTAMP WHERE id=%s',(uid,sid))
        changed=True
    return changed

def editable(c,p):
    result=[]
    for task in rows(c,'SELECT * FROM tasks WHERE project_id=%s AND active ORDER BY id',(p,)):
        meta=json.loads(task.pop('details_json'))
        result.append({**meta,**task,'task_id':task['id'],'subtasks':items(c,task['id'])})
    return result

@router.get('/projects/{p}/plans/current')
def read_plan(p:int,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u=require_project(c,teamplan_sid,p,True)
        tasks=editable(c,p)
        project=c.execute('SELECT summary,metadata_revision FROM projects WHERE id=%s',(p,)).fetchone()
        return {**current_plan(c,p),'tasks':tasks,'project_id':p,'project_name':u['project_name'],'project_summary':project['summary'],'base_metadata_revision':project['metadata_revision'],
                'base_task_revisions':{t['task_id']:t['revision'] for t in tasks}}

@router.post('/projects/{p}/plans/approve')
def approve(p:int,payload:Plan,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        return save_plan(c,p,payload,teamplan_sid)

def save_plan(c,p,payload,teamplan_sid):
    lock_project(c,p)
    u=require_project(c,teamplan_sid,p,True)
    metadata=c.execute('SELECT metadata_revision FROM projects WHERE id=%s',(p,)).fetchone()
    if payload.base_metadata_revision is not None and payload.base_metadata_revision!=metadata['metadata_revision']:
        raise HTTPException(409,'프로젝트 목표가 변경되었습니다. 다시 검토해 주세요.')
    version=current_plan(c,p)['version']
    prev={r['id']:r for r in rows(c,'SELECT * FROM tasks WHERE project_id=%s AND active ORDER BY id FOR UPDATE',(p,))}
    if version!=payload.base_plan_version or {k:v['revision'] for k,v in prev.items()}!=payload.base_task_revisions:
        raise HTTPException(409,f'계획 또는 업무가 변경되었습니다. 현재 계획 v{version}과 초안을 다시 비교해 주세요.')
    seen=set()
    kept=set()
    for index,draft in enumerate(payload.tasks):
        title=norm_name(draft.title)
        who=norm_name(draft.assignee_name) or None
        sig=(canonical_title(title), name_key(who))
        if not title or sig in seen or (draft.needs_review and not draft.reviewed):
            raise HTTPException(422,[{'loc':['body','tasks',index,'reviewed' if draft.needs_review and not draft.reviewed else 'title'],'type':'plan_conflict','msg':'확인 필요 항목을 검토해 주세요.' if draft.needs_review and not draft.reviewed else '같은 담당자에게 중복된 업무입니다.'}])
        seen.add(sig)
        try:
            due=date.fromisoformat(draft.due_date).isoformat() if draft.due_date else None
        except ValueError:
            raise HTTPException(422,'마감 날짜를 확인해 주세요.')
        extra=draft.model_dump(include={'evidence_ids','needs_review','reviewed','review_question','change_note','source','approved_evidence_summary'})
        metadata=json.dumps(extra,ensure_ascii=False,sort_keys=True)
        vals=(title,who,name_key(who),due,draft.deliverable,draft.completion_rule,metadata)
        t=draft.task_id
        if t is None:
            t=c.execute('''INSERT INTO tasks(title,assignee_name,assignee_key,due_date,deliverable,completion_rule,details_json,project_id)
              VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',(*vals,p)).fetchone()['id']
            sync_items(c,t,draft.subtasks or [],u['id'])
        else:
            if t not in prev or t in kept:
                raise HTTPException(422,'이 계획의 활성 업무 ID를 확인해 주세요.')
            old=prev[t]
            before=(old['title'],old['assignee_name'],old['assignee_key'],str(old['due_date']) if old['due_date'] else None,old['deliverable'],old['completion_rule'],old['details_json'])
            changed=sync_items(c,t,draft.subtasks,u['id']) if draft.subtasks is not None else False
            # v9.6: a task saved before v9.5 with the CHECKLIST rule but no checklist already works as 제출 -> 승인
            # (state()). The new plan only relabels its rule; that must not bump the revision, or an approval or a
            # pending review on it stops counting and the task falls back to '제출 전'.
            relabel=(not changed and vals[5]!=before[5] and vals[:5]+vals[6:]==before[:5]+before[6:]
                     and not c.execute('SELECT 1 FROM subtasks WHERE task_id=%s AND active LIMIT 1',(t,)).fetchone())
            if relabel:
                c.execute('UPDATE tasks SET completion_rule=%s WHERE id=%s',(vals[5],t))
            elif vals!=before or changed:
                c.execute('''UPDATE tasks SET title=%s,assignee_name=%s,assignee_key=%s,due_date=%s,deliverable=%s,completion_rule=%s,details_json=%s WHERE id=%s''',(*vals,t))
                if before[2]!=vals[2] or before[5]!=vals[5]:
                    c.execute('UPDATE tasks SET change_reason=NULL WHERE id=%s',(t,))
                # v9.2: a due date moved before the start date drops the start date (Gantt input only)
                c.execute('UPDATE tasks SET start_date=NULL WHERE id=%s AND start_date IS NOT NULL AND due_date IS NOT NULL AND start_date>due_date',(t,))
                bump(c,t)
        kept.add(t)
    for removed in prev.keys()-kept:
        c.execute('UPDATE tasks SET active=false,revision=revision+1 WHERE id=%s',(removed,))
    tasks=editable(c,p)
    stamp=now().isoformat()
    c.execute('UPDATE projects SET summary=%s,metadata_revision=metadata_revision+1 WHERE id=%s AND summary<>%s',(payload.project_summary,p,payload.project_summary))
    c.execute('INSERT INTO plan_versions VALUES(%s,%s,%s,%s,%s,%s,%s)',
              (p,version+1,u['id'],stamp,json.dumps(jsonable_encoder(tasks),ensure_ascii=False),payload.project_summary,payload.analysis_source))
    return dict(ok=True,project_id=p,version=version+1,approved_at=stamp,tasks=tasks)


class FirstPlan(BaseModel):
    name: str = Field(min_length=1,max_length=100)
    kakao_name: str | None = Field(default=None,max_length=40)
    request_id: UUID
    project_summary: str = Field(max_length=1000)
    analysis_source: Literal['sample','live','cache','manual','partial']
    tasks: list[PlanTask] = Field(min_length=1,max_length=300)

    @field_validator('name',mode='before')
    @classmethod
    def trim_name(cls,v):
        return v.strip() if isinstance(v,str) else v


def first_result(c,pid):
    row=c.execute('SELECT approved_at,tasks_json FROM plan_versions WHERE project_id=%s AND version=1',(pid,)).fetchone()
    stamp=row['approved_at']
    if isinstance(stamp,datetime):
        stamp=stamp.astimezone(timezone.utc).isoformat()
    return dict(ok=True,project_id=pid,version=1,approved_at=stamp,tasks=json.loads(row['tasks_json']))

@router.post('/projects/approve-new')
def approve_new(payload:FirstPlan, teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        uid=session_user(c,teamplan_sid)['id']
        if not c.execute('SELECT id FROM users WHERE id=%s AND deleted_at IS NULL FOR UPDATE',(uid,)).fetchone():
            raise HTTPException(401,'로그인이 필요합니다.')
        key=str(payload.request_id)
        encoded=json.dumps(payload.model_dump(mode='json',exclude={'request_id'}),sort_keys=True,ensure_ascii=False)
        fingerprint=hashlib.sha256(encoded.encode()).hexdigest()
        entry=c.execute('SELECT project_id,payload_hash FROM plan_requests WHERE user_id=%s AND request_id=%s',(uid,key)).fetchone()
        if entry:
            if entry['payload_hash']!=fingerprint:
                raise HTTPException(409,'요청 내용이 달라졌습니다. 이전 저장 결과를 확인해 주세요.')
            pid=entry['project_id']
            require_project(c,teamplan_sid,pid,True)
            return first_result(c,pid)
        pid=create_project(c,NewProject(name=payload.name,kakao_name=payload.kakao_name,summary=payload.project_summary),teamplan_sid)['project_id']
        plan=Plan(base_plan_version=0,base_task_revisions={},**payload.model_dump(include={'project_summary','analysis_source','tasks'}))
        save_plan(c,pid,plan,teamplan_sid)
        if payload.kakao_name:
            key_name=name_key(payload.kakao_name)
            if any(name_key(task.assignee_name)==key_name for task in plan.tasks):
                c.execute('INSERT INTO alias_mappings VALUES(%s,%s,%s,%s)',(pid,norm_name(payload.kakao_name),key_name,uid))
        c.execute('INSERT INTO plan_requests VALUES(%s,%s,%s,%s)',(uid,key,fingerprint,pid))
        return first_result(c,pid)

def completed_on(c,task):
    """v9.1 (stats screen): the KST day a completed task last met its completion rule, or None if unknown."""
    from chat import local_time          # imported here: chat is a sibling router module
    t,rule,stamps=task['id'],task['completion_rule'],[]
    if rule=='LEADER_APPROVAL':
        row=c.execute("""SELECT r.created_at AS at FROM task_reviews r JOIN task_submissions s ON s.id=r.submission_id
            WHERE s.task_id=%s AND r.decision='approve' ORDER BY r.id DESC LIMIT 1""",(t,)).fetchone()
        stamps.append(row and row['at'])
    else:
        stamps.append(c.execute('SELECT MAX(updated_at) AS at FROM subtasks WHERE task_id=%s AND active AND done',(t,)).fetchone()['at'])
        if rule=='DELIVERABLE':
            stamps.append(c.execute("SELECT MAX(created_at) AS at FROM deliverables WHERE task_id=%s AND active AND status='ready'",(t,)).fetchone()['at'])
    days=[local_time(s)[:10] for s in stamps if s]
    return max(days) if days else None

def aggregate(entries):
    return {**progress(sum(t['progress']['done'] for t in entries),sum(t['progress']['total'] for t in entries)),
            'unmeasured_tasks':sum(t['progress']['total']==0 for t in entries),'active_tasks':len(entries),
            'final_completed_tasks':sum(t['status']=='COMPLETED' for t in entries)}

def dashboard(c,p,user):
    members=rows(c,'''SELECT m.user_id AS id,u.display_name,m.role,m.kakao_name,m.role_tags,a.alias_key FROM members m JOIN users u ON m.user_id=u.id
        LEFT JOIN alias_mappings a ON a.project_id=m.project_id AND a.user_id=m.user_id WHERE m.project_id=%s ORDER BY m.user_id''',(p,))
    aliases={m['alias_key']:m['id'] for m in members if m['alias_key']}
    today=datetime.now(timezone(timedelta(hours=9))).date()
    tasks=[]
    for task in rows(c,'SELECT * FROM tasks WHERE project_id=%s AND active ORDER BY due_date NULLS LAST,id',(p,)):
        d=details(c,task)
        owner=aliases.get(task['assignee_key'])
        due=date.fromisoformat(str(task['due_date'])) if task['due_date'] else None
        bucket='undated' if not due else 'scheduled'
        if due and d['status']!='COMPLETED':
            if due<today: bucket='overdue'
            elif due<=today+timedelta(days=3): bucket='soon'
        tasks.append({k:d[k] for k in ('id','title','assignee_name','due_date','start_date','completion_rule','progress','status')} |
                     dict(owner_id=owner,can_open=user['role']=='leader' or owner==user['id'],deadline=bucket,
                          deliverable_count=len(d['deliverables']),   # v9.4: "내 할 일" says when a file is still missing
                          completed_at=completed_on(c,task) if d['status']=='COMPLETED' else None))
    for m in members:
        m['progress']=aggregate([t for t in tasks if t['owner_id']==m['id']])
        m['roles']=parse_roles(m.pop('role_tags'))   # v9.2: role tags set by the leader
        m['linked']=bool(m.pop('alias_key'))   # v8.1: the leader has connected this account to a plan name
    proj=c.execute('SELECT name,summary FROM projects WHERE id=%s',(p,)).fetchone()
    return {**proj,'project_id':p,'version':current_plan(c,p)['version'],'role':user['role'],'today':today,
            'user_id':user['id'],'members':members,'tasks':tasks,'progress':aggregate(tasks),
            'unmapped':sum(t['owner_id'] is None for t in tasks)}

@router.get('/projects/{p}/dashboard')
def get_dashboard(p:int,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        return dashboard(c,p,require_project(c,teamplan_sid,p))

@router.get('/projects/{p}/tasks')
def get_tasks(p:int,teamplan_sid:str|None=Cookie(None)):
    return get_dashboard(p,teamplan_sid)['tasks']

@router.get('/projects/{p}/tasks/mine')
def mine(p:int,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u=require_project(c,teamplan_sid,p)
        d=dashboard(c,p,u)
        mapped=c.execute('SELECT alias FROM alias_mappings WHERE project_id=%s AND user_id=%s',(p,u['id'])).fetchone()
        return dict(tasks=[t for t in d['tasks'] if t['owner_id']==u['id']],mapping_verified=bool(mapped),aliases=[mapped['alias']] if mapped else [],version=d['version'],project_name=d['name'])

@router.get('/home')
def home(teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u=session_user(c,teamplan_sid)
        projects=[]
        mine=[]
        todo=[]
        for pr in list_projects(c,u['id']):
            d=dashboard(c,pr['id'],{**u,'role':pr['role']})
            personal=[t for t in d['tasks'] if t['owner_id']==u['id']]
            projects.append({**pr,'progress':d['progress'],'mine':aggregate(personal)})
            mine.extend({**t,'project_id':pr['id'],'project_name':pr['name']} for t in personal if t['status']!='COMPLETED')
            todo.extend(today_items(pr,d,personal))
        todo.sort(key=lambda x:(x['priority'],str(x.get('due_date') or '9999'),x['project_id']))
        return dict(projects=projects,tasks=sorted(mine,key=lambda t:str(t['due_date'] or '9999')),todo=todo)


def today_items(pr,d,personal):
    """v8.2 (C3) '오늘 확인할 것': what this person should look at now, most urgent first."""
    base=dict(project_id=pr['id'],project_name=pr['name'])
    item=lambda kind,priority,text,task=None:{**base,'kind':kind,'priority':priority,'text':text,  # noqa: E731
        'task_id':task['id'] if task else None,'title':task['title'] if task else None,'due_date':task['due_date'] if task else None}
    out=[]
    for t in personal:
        if t['status']=='CHANGES_REQUESTED':
            out.append(item('changes',1,'팀장이 수정을 요청했습니다',t))
        elif t['status']!='COMPLETED' and t['deadline']=='overdue':
            out.append(item('overdue',1,'마감이 지났습니다',t))
        elif t['status']!='COMPLETED' and t['deadline']=='soon':
            out.append(item('soon',2,'마감이 3일 안에 옵니다',t))
    if pr['role']=='leader':
        for t in d['tasks']:
            if t['status']=='PENDING_REVIEW':
                out.append(item('review',1,f"{t['assignee_name'] or '담당자'}님이 검토를 요청했습니다",t))
            elif t['owner_id']!=d['user_id'] and t['status']!='COMPLETED' and t['deadline']=='overdue':
                out.append(item('team_overdue',3,f"{t['assignee_name'] or '담당 미정'} · 마감이 지났습니다",t))
        waiting=[m for m in d['members'] if m['role']!='leader' and not m['linked']]
        if waiting:
            out.append(item('link',2,f"담당자 연결을 기다리는 팀원 {len(waiting)}명"))
    elif pr['version'] and not pr['linked']:
        out.append(item('waiting',2,'팀장이 내 이름을 업무에 연결하기를 기다리는 중입니다'))
    return out

@router.get(BASE)
def get_detail(p:int,t:int,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid)
        data=details(c,task)
        data.pop('details_json',None)
        owner=c.execute('SELECT user_id FROM alias_mappings WHERE project_id=%s AND alias_key=%s',(p,task['assignee_key'])).fetchone()
        # v9.5: 'mine' lets the screen say "제출하면 바로 완료" on the leader's own task
        return {**data,'role':u['role'],'mine':bool(owner and owner['user_id']==u['id'])}

@router.patch(BASE)
def edit_metadata(p:int,t:int,payload:Meta,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True,True)
        changes=payload.model_dump(exclude_unset=True,exclude={'expected_revision','reopen'},mode='json')
        if 'title' in changes:
            changes['title']=norm_name(changes['title'])
            if not changes['title']: raise HTTPException(422,'업무명을 입력해 주세요.')
        if 'completion_rule' in changes and changes['completion_rule'] is None:
            raise HTTPException(422,'완료 조건을 선택해 주세요.')
        if 'assignee_name' in changes:
            changes['assignee_name']=norm_name(changes['assignee_name']) or None
            changes['assignee_key']=name_key(changes['assignee_name'])
        check_revision(task,payload.expected_revision)
        start=changes.get('start_date',task['start_date']); due=changes.get('due_date',task['due_date'])
        if start and due and str(start)>str(due):   # ISO dates compare as text
            raise HTTPException(422,'시작일은 마감일보다 늦을 수 없습니다.')
        # an empty text and no value are the same (the edit form sends '' for an empty deliverable)
        changes={k:v for k,v in changes.items() if str(v if v not in ('',None) else None)!=str(task[k] if task[k] not in ('',None) else None)}
        if set(changes)=={'start_date'}:
            # v9.2: the start date only places the task on the Gantt chart, so it neither reopens a review
            # nor bumps the revision (a bump would make a pending submission look outdated).
            c.execute('UPDATE tasks SET start_date=%s WHERE id=%s',(changes['start_date'],t))
        elif changes:
            guard(c,task,payload.expected_revision,payload.reopen)
            if any(k in changes for k in ('title','assignee_key')):
                sig=(canonical_title(changes.get('title',task['title'])),changes.get('assignee_key',task['assignee_key']))
                for other in rows(c,'SELECT title,assignee_key FROM tasks WHERE project_id=%s AND active AND id<>%s',(p,t)):
                    if sig==(canonical_title(other['title']),other['assignee_key']): raise HTTPException(409,'같은 담당자의 업무가 중복됩니다.')
            if 'assignee_key' in changes or 'completion_rule' in changes: changes['change_reason']=None
            # Keys come only from the validated Meta schema and explicitly derived fields.
            c.execute('UPDATE tasks SET '+','.join(k+'=%s' for k in changes)+' WHERE id=%s',(*changes.values(),t))
            bump(c,t)
        return {'ok':True}

@router.post(BASE+'/subtasks')
def create_subtask(p:int,t:int,payload:NewItem,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True)
        guard(c,task,payload.expected_revision,payload.reopen)
        if len(items(c,t))>=100: raise HTTPException(409,'세부 업무는 업무당 100개까지 등록할 수 있습니다.')
        seq=c.execute('SELECT COALESCE(MAX(sort_order),-1)+1 AS n FROM subtasks WHERE task_id=%s',(t,)).fetchone()['n']
        add_item(c,t,payload.title,payload.completion_criterion,u['id'],seq)
        bump(c,t)
        return {'ok':True}

@router.patch(BASE+'/subtasks/{s}')
def edit_subtask(p:int,t:int,s:int,payload:EditItem,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True)
        check_revision(task,payload.expected_revision)
        old=c.execute('SELECT * FROM subtasks WHERE task_id=%s AND id=%s AND active',(t,s)).fetchone()
        if not old: raise HTTPException(404,'항목이 없습니다.')
        changes=payload.model_dump(exclude_none=True,exclude={'expected_revision','reopen'})
        changes={k:(v.strip() if isinstance(v,str) else v) for k,v in changes.items()}
        if '' in changes.values(): raise HTTPException(422,'빈 항목을 저장할 수 없습니다.')
        if any(old[k]!=v for k,v in changes.items()):
            guard(c,task,payload.expected_revision,payload.reopen)
            c.execute('UPDATE subtasks SET '+','.join(k+'=%s' for k in changes)+',updated_by=%s,updated_at=CURRENT_TIMESTAMP WHERE id=%s',(*changes.values(),u['id'],s))
            bump(c,t)
        return {'ok':True}

@router.delete(BASE+'/subtasks/{s}')
def remove_subtask(p:int,t:int,s:int,expected_revision:int,reopen:bool=False,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True)
        guard(c,task,expected_revision,reopen)
        r=c.execute('UPDATE subtasks SET active=false,updated_by=%s,updated_at=CURRENT_TIMESTAMP WHERE id=%s AND task_id=%s AND active',(u['id'],s,t))
        if not r.rowcount: raise HTTPException(404,'항목이 없습니다.')
        bump(c,t)
        return {'ok':True}

@router.post(BASE+'/deliverables/link')
def add_link(p:int,t:int,payload:Link,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True)
        guard(c,task,payload.expected_revision,payload.reopen)
        if c.execute("SELECT COUNT(*) AS n FROM deliverables WHERE task_id=%s AND active AND kind='link'",(t,)).fetchone()['n']>=5:
            raise HTTPException(409,'링크는 5개까지 등록할 수 있습니다.')
        c.execute("INSERT INTO deliverables(task_id,kind,url,uploader_id,status,active) VALUES(%s,'link',%s,%s,'ready',true)",(t,str(payload.url),u['id']))
        bump(c,t)
        return {'ok':True}

@router.post(BASE+'/submit')
def submit(p:int,t:int,payload:Submit,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True)
        check_revision(task,payload.expected_revision)
        d=details(c,task)
        note=payload.note.strip()
        total,done=d['progress']['total'],d['progress']['done']
        # with a checklist: every item checked and a file (as before); without one: a file/link or a 완료 메모
        ready=(total and done==total and d['deliverables']) or (not total and (d['deliverables'] or note))
        # v9.6: a task without a checklist can always be submitted, whatever rule it was saved with
        if (total and task['completion_rule']!='LEADER_APPROVAL') or not ready or d['status'] in ('COMPLETED','PENDING_REVIEW'):
            raise HTTPException(409,'결과물(파일·링크) 또는 완료 메모를 확인하거나 기존 검토 결과를 기다려 주세요.')
        sid=c.execute('INSERT INTO task_submissions(task_id,submitted_by,submitted_revision,note) VALUES(%s,%s,%s,%s) RETURNING id',
                      (t,u['id'],task['revision'],note or None)).fetchone()['id']
        c.execute('UPDATE tasks SET change_reason=NULL WHERE id=%s',(t,))
        # v9.5: the leader's own task is done when the leader submits it (no self-approval step)
        owner=c.execute('SELECT user_id FROM alias_mappings WHERE project_id=%s AND alias_key=%s',(p,task['assignee_key'])).fetchone()
        if u['role']=='leader' and owner and owner['user_id']==u['id']:
            c.execute('INSERT INTO task_reviews(submission_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)',
                      (sid,u['id'],'approve','팀장 본인 업무 · 제출로 완료'))
            return {'ok':True,'completed':True}
        return {'ok':True}

@router.post(BASE+'/review')
def review(p:int,t:int,payload:Decision,teamplan_sid:str|None=Cookie(None)):
    with db() as c:
        u,task=authorized(c,p,t,teamplan_sid,True,True)
        check_revision(task,payload.expected_revision)
        d=details(c,task)
        if d['status']!='PENDING_REVIEW' or d['latest_submission']['id']!=payload.submission_id:
            raise HTTPException(409,'현재 제출 건을 다시 확인해 주세요.')
        comment=payload.comment.strip()
        if payload.decision=='request_changes' and not comment: raise HTTPException(422,'수정 사유를 입력해 주세요.')
        c.execute('INSERT INTO task_reviews(submission_id,reviewer_id,decision,comment) VALUES(%s,%s,%s,%s)',(payload.submission_id,u['id'],payload.decision,comment))
        c.execute('UPDATE tasks SET change_reason=%s WHERE id=%s',(comment if payload.decision=='request_changes' else None,t))
        return {'ok':True}
