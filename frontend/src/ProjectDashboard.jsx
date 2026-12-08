import {useState} from 'react';
import {post} from './api.js';
import {projectName} from './names.js';
import {deadline,schedule} from './deadline.js';
import {shareText} from './teamTools.js';
import {projectTodo,statusCounts,progressText,reminderText,taskProgress} from './board.js';
export {progressText};
import {Donut} from './Charts.jsx';
import NewTaskDialog from './NewTaskDialog.jsx';
import {GuideCard,MyWork,ReviewInbox} from './Simple.jsx';
import {copyText} from './clipboard.js';

export const labels={UNMEASURED:'할 일',TODO:'할 일',IN_PROGRESS:'제출 전',PENDING_REVIEW:'검토 대기',CHANGES_REQUESTED:'수정 요청',COMPLETED:'완료'};
export const rules={CHECKLIST:'체크리스트 완료',DELIVERABLE:'체크리스트 + 결과물',LEADER_APPROVAL:'결과물 제출 → 팀장 승인'};
const agendaPreview=5;
export const TODO_TONE={changes:'late',overdue:'late',review:'soon',team_overdue:'late',soon:'soon',link:'neutral',waiting:'neutral'};
export const TODO_LABEL={changes:'수정 요청',overdue:'마감 지남',review:'검토 요청',team_overdue:'팀원 지연',soon:'마감 임박',link:'연결 필요',waiting:'연결 대기'};
export function Meter({value,tone=0}) {
  if(value==null)return <div className="v-meter unmeasured" aria-label="체크리스트 없음"/>;
  return <div className={'v-meter tone'+tone} role="meter" aria-label="체크율" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><i style={{width:value+'%'}}/></div>;
}
export function Due({date,today}){
  const value=deadline(date,today);
  return <span className={'due-pill '+value.tone}>{value.label}</span>;
}
const copy=copyText;   // v9.5.1: shared helper (Clipboard API, else hidden textarea)
/** Same task-owner label everywhere: the linked member's name, else the plan's name. */
export function owner(data){
  const roster=new Map(data.members.map(m=>[m.id,m]));
  return t=>roster.has(t.owner_id)?projectName(roster.get(t.owner_id)):t.assignee_name||'담당 미정';
}
/** v9.4: leaders see the team cards as before; members get them folded under one line. */
function TeamOverview({leader,children}){
  if(leader)return children;
  return <details className="team-overview"><summary>팀 전체 현황 보기 <small>완료율 · 마감 일정 · 팀원별 진행</small></summary>{children}</details>;
}
/** v9.6 진행 상황: the project goal sits under the title, the KPI strip follows, then one row of three
 *  cards (today's actions | deadlines | member progress) so a laptop screen holds the essentials.
 *  The 'tasks by status' card and the header's team button were duplicates and are gone. */
export function ProjectDashboard({data,openTask,onTeam,onRefresh,onReview,onStats}) {
  const [shared,setShared]=useState(null);   // C4 fallback: the text, shown only when the clipboard is blocked
  const [toast,setToast]=useState('');
  async function share(){
    const text=shareText(data);
    if(await copy(text)){setShared(null);setToast('카톡 공유용 현황 문구를 복사했습니다. 단톡방에 붙여 넣으세요.');setTimeout(()=>setToast(''),3500);}
    else setShared({text});
  }
  const [allDue,setAllDue]=useState(false);
  const [allTodo,setAllTodo]=useState(false);
  const [reminded,setReminded]=useState({});  // task id -> 'sending' | 'sent' | error text
  const [adding,setAdding]=useState(false);
  const {tasks,members,progress:p,today}=data;
  const roster=new Map(members.map(m=>[m.id,m]));
  const waiting=members.filter(m=>m.role!=='leader'&&m.linked===false);   // v8.1 (B-2)
  const me=roster.get(data.user_id), leader=data.role==='leader';
  const responsible=owner(data);
  const upcoming=schedule(tasks);
  const undated=tasks.filter(t=>!t.due_date&&t.status!=='COMPLETED').length;
  const todo=projectTodo(data), counts=statusCounts(tasks);
  counts.TODO+=counts.UNMEASURED+counts.IN_PROGRESS;   // v9.5: 결과물을 올렸어도 제출 전이면 '할 일'
  const done=taskProgress(p);
  const byId=new Map(tasks.map(t=>[t.id,t]));
  async function remind(t){
    setReminded(r=>({...r,[t.id]:'sending'}));
    try{await post(`/projects/${data.project_id}/chat`,{content:reminderText(t,responsible(t),today)});setReminded(r=>({...r,[t.id]:'sent'}));}
    catch(e){setReminded(r=>({...r,[t.id]:e.message}));}
  }
  const actions=x=>{
    const t=x.task_id?byId.get(x.task_id):null, open=t?.can_open;
    if(x.kind==='review')return <button className="secondary-button" onClick={()=>openTask(x.task_id)}>바로 검토하기 ›</button>;
    if(x.kind==='link')return <button className="secondary-button" onClick={onTeam}>팀원 관리 ›</button>;
    if(x.kind==='changes')return <button className="secondary-button" onClick={()=>openTask(x.task_id)}>고치러 가기 ›</button>;
    const late=x.kind==='team_overdue'||x.kind==='overdue';
    return <>{leader&&late&&t?.due_date&&(reminded[t.id]==='sent'?<span className="remind-done">채팅방에 보냈어요 ✓</span>
        :<button className="secondary-button" disabled={reminded[t.id]==='sending'} title={reminded[t.id]&&reminded[t.id]!=='sending'?reminded[t.id]:'팀 채팅에 마감 알림을 남깁니다'} onClick={()=>remind(t)}>채팅방에 리마인드</button>)}
      {open&&<button className="secondary-button" onClick={()=>openTask(x.task_id)}>열기 ›</button>}</>;
  };
  return <div className="v-board dashboard v9-dashboard">
    <header className="screen-head"><div className="screen-head-main"><p className="v-crumb">{data.name} · 계획 v{data.version}</p><h1 className="page-title">{leader?'진행 상황':'내 할 일'}</h1>
      <p className="project-goal" title={data.summary||undefined}><b>목표</b><span>{data.summary||(leader?'아직 정해진 목표가 없습니다. 대화를 분석하면 목표가 여기에 나타납니다.':'아직 정해진 목표가 없습니다.')}</span></p></div>
      <div className="action-line">{leader&&<button className="primary-button small" onClick={()=>setAdding(true)}>+ 새 업무</button>}
        <button className="secondary-button small" onClick={onStats}>통계 · 회고 리포트 ›</button></div>
    </header>
    {adding&&<NewTaskDialog p={data.project_id} members={members} onClose={()=>setAdding(false)} onDone={()=>{setAdding(false);onRefresh();}}/>}
    {toast&&<div className="toast" role="status">✓ {toast}</div>}
    {shared&&<div className="share-box paper" role="status"><div className="share-head"><b>자동 복사가 막혔습니다. 아래 글을 직접 복사해 주세요.</b>
      <button className="secondary-button small" onClick={()=>setShared(null)}>닫기</button></div><textarea readOnly value={shared.text} rows={Math.min(14,shared.text.split('\n').length+1)} onFocus={e=>e.target.select()}/></div>}
    {leader&&waiting.length>0&&<div className="wait-notice"><span>담당자 연결을 기다리는 팀원 <b>{waiting.length}명</b>: {waiting.map(m=>projectName(m)).join(', ')}</span>
      <button className="secondary-button small" onClick={onTeam}>팀원 관리에서 연결</button></div>}
    {!leader&&me&&!me.linked&&<div className="wait-notice"><span>아직 내 이름이 계획 속 업무와 연결되지 않았어요. 팀장에게 “팀원” 메뉴에서 내 이름을 연결해 달라고 말해 주세요. 연결되면 내 업무가 여기에 나타납니다.</span></div>}
    {/* v9.4: guide + the one list each role needs first; the team overview follows (members: folded) */}
    <GuideCard role={data.role} userId={data.user_id} projectId={data.project_id}/>
    {leader?<ReviewInbox data={data} onDone={onRefresh}/>:<MyWork data={data} openTask={openTask}/>}
    <TeamOverview leader={leader}>

    <section className="kpi-strip" aria-label="팀 진행 요약">
      <div className="paper kpi-card"><small>전체 완료율</small><div className="kpi-row"><Donut value={done.percent} size={64} stroke={9} label={'전체 완료율 '+(done.percent==null?'업무 없음':done.percent+'%')}/><span>{done.done}/{done.total}<br/>업무 완료</span></div></div>
      <div className="paper kpi-card green"><small>완료 업무</small><b>{p.final_completed_tasks}<em>/ {p.active_tasks}</em></b><span>팀장 승인까지 끝난 업무</span></div>
      <button className="paper kpi-card blue paper-card--interactive" onClick={onReview}><small>검토 대기</small><b>{counts.PENDING_REVIEW}<em>개</em></b><span>칸반에서 검토 대기만 보기 ›</span></button>
      <div className="paper kpi-card pink"><small>수정 요청</small><b>{counts.CHANGES_REQUESTED}<em>개</em></b><span>다시 제출해야 하는 업무 · 담당 연결 필요 {data.unmapped}개</span></div>
    </section>

    {/* v9.6: one row of three cards (was two rows of two) */}
    <div className="dash-row dash-row3">
        <section className="paper board-today" aria-label="오늘 확인할 것"><h2 className="card-title">오늘 확인할 것 <small>{todo.length}</small></h2>
          {todo.length?<ul className="today-list">{(allTodo?todo:todo.slice(0,6)).map((x,i)=><li key={i} className="today-row">
            <span className={'due-pill '+TODO_TONE[x.kind]}>{TODO_LABEL[x.kind]}</span>
            <button className="today-text" onClick={()=>x.task_id?(byId.get(x.task_id)?.can_open&&openTask(x.task_id)):onTeam()}><b>{x.title||x.text}</b>{x.title&&<small>{x.text}</small>}</button>
            <span className="today-actions">{actions(x)}</span></li>)}</ul>
            :<p className="empty-note">지금 바로 처리할 일은 없습니다.</p>}
          {todo.length>6&&<button className="secondary-button small" onClick={()=>setAllTodo(!allTodo)}>{allTodo?'접기':`${todo.length-6}개 더 보기`}</button>}</section>
        <section className="paper v-agenda board-agenda"><div className="dashboard-section-title"><h2>마감 일정 <small>{undated?`미정 ${undated}개 · `:''}오늘 {today}</small></h2><button className="secondary-button small icon-text" onClick={share} title="진행 현황을 카톡 공유용 글로 복사">카톡 공유 복사</button></div>
          <div className="agenda-list" aria-label="마감 업무 목록">
          {(allDue?upcoming:upcoming.slice(0,agendaPreview)).map(t=><div className="v-deadline" key={t.id}><time dateTime={t.due_date}>{t.due_date.slice(5).replace('-','.')}</time>
            <span><b title={t.title}>{t.title}</b><small>{responsible(t)}{t.owner_id==null&&t.assignee_name?' · 연결 필요':''}</small></span><Due date={t.due_date} today={today}/></div>)}</div>
          {!upcoming.length&&<p className="empty-note">확정된 마감이 없습니다.</p>}
          {upcoming.length>agendaPreview&&<button className="secondary-button small" onClick={()=>setAllDue(!allDue)} aria-expanded={allDue}>{allDue?'일정 접기':`전체 일정 보기 · ${upcoming.length-agendaPreview}개 더`}</button>}
        </section>
        <section className="paper board-members"><div className="dashboard-section-title"><h2>팀원별 진행</h2><small>{members.length}/8명</small></div>
          <ul className="member-list" tabIndex={members.length>5?0:undefined} aria-label="팀원 진행 목록">{members.map(m=><li className="member-progress" key={m.id}>
            <div><b>{projectName(m)}</b> <small>{m.role==='leader'?'팀장':'팀원'}</small></div>
            {(()=>{const q=taskProgress(m.progress);return <div><span>{q.percent==null?'맡은 업무 없음':`완료 ${q.done}/${q.total} · ${q.percent}%`}</span><Meter value={q.percent}/></div>;})()}
          </li>)}</ul></section>
    </div>
    </TeamOverview>
  </div>;
}
