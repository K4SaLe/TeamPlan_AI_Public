// v9.4 "간편화": first-visit guide, the member's '내 할 일' list, the leader's review inbox and the
// step bar of a task. Each piece only rearranges what the screens already had; no feature is removed.
import {useEffect,useState} from 'react';
import {api} from './api.js';
import {Due} from './ProjectDashboard.jsx';
import {nextAction,myTaskOrder,taskSteps} from './taskHints.js';

const remember={
  get(key){try{return localStorage.getItem(key)==='1';}catch{return false;}},
  set(key){try{localStorage.setItem(key,'1');}catch{/* private mode: the card just shows again */}},
};

const GUIDE={
  member:{title:'처음 오셨나요? 이렇게 쓰면 됩니다',steps:[
    ['내 업무 확인','아래 “내 할 일”에 내가 맡은 업무가 마감순으로 있어요. 업무를 누르면 열립니다.'],
    ['결과물 올리기','업무를 열고 파일이나 링크를 올려요. 파일이 없는 업무는 완료 메모 한두 줄이면 돼요.'],
    ['[제출] 누르기','제출하면 팀장이 확인하고 승인해요. 수정 요청이 오면 고쳐서 다시 제출하면 됩니다.'],
  ]},
  leader:{title:'팀장 안내 · 이 세 가지만 챙기면 됩니다',steps:[
    ['팀원 초대','“팀원” 메뉴에서 초대 링크를 만들어 보내요. 사람별 링크를 쓰면 이름이 자동으로 연결돼요.'],
    ['검토 요청 처리','팀원이 검토를 요청하면 이 화면 맨 위에 뜹니다. 결과물을 보고 바로 승인하거나 수정을 요청해요.'],
    ['마감 관리','마감 일정 카드의 “카톡 공유 복사”로 진행 현황을 단톡방에 공유해요.'],
  ]},
};

/** Three-step guide shown until it is closed (per account and project, kept in this browser). */
export function GuideCard({role,userId,projectId}){
  const key=`teamplan-guide-v94-${userId}-${projectId}-${role}`;
  const [hidden,setHidden]=useState(()=>remember.get(key));
  if(hidden)return null;
  const g=GUIDE[role==='leader'?'leader':'member'];
  return <section className="paper guide-card" aria-label="사용 안내">
    <div className="guide-head"><h2>{g.title}</h2><button className="secondary-button small" onClick={()=>{remember.set(key);setHidden(true);}}>알겠어요, 닫기</button></div>
    <ol className="guide-steps">{g.steps.map(([t,d],i)=><li key={t}><b><em>{i+1}</em>{t}</b><span>{d}</span></li>)}</ol>
  </section>;
}

/** Member home: my tasks, most urgent first, each with the one thing to do next. */
export function MyWork({data,openTask}){
  const mine=myTaskOrder(data.tasks.filter(t=>t.owner_id===data.user_id),data.today);
  const [showDone,setShowDone]=useState(false);
  const open=mine.filter(t=>t.status!=='COMPLETED'), done=mine.filter(t=>t.status==='COMPLETED');
  const list=showDone?mine:open;
  return <section className="paper my-work" aria-label="내 할 일">
    <div className="dashboard-section-title"><h2>내 할 일 <small>{open.length}개 진행 중{done.length?` · 완료 ${done.length}개`:''}</small></h2>
      {done.length>0&&<button className="secondary-button small" onClick={()=>setShowDone(v=>!v)}>{showDone?'완료한 업무 숨기기':'완료한 업무도 보기'}</button>}</div>
    {!mine.length?<p className="empty-note">아직 나에게 배정된 업무가 없습니다. 팀장이 업무를 연결하면 여기에 나타납니다.</p>
    :!list.length?<p className="empty-note">진행 중인 업무를 모두 끝냈어요. 🎉</p>
    :<ul className="my-work-list">{list.map(t=>{const next=nextAction(t);return <li key={t.id} className={'my-work-row tone-'+next.tone}>
      <button className="my-work-main" onClick={()=>openTask(t.id)}>
        <span className="my-work-title"><b>{t.title}</b>{t.due_date&&t.status!=='COMPLETED'?<Due date={t.due_date} today={data.today}/>:<small>{t.due_date||'마감 미정'}</small>}</span>
        <span className="my-work-next">{next.tone==='late'?'⚑ ':next.tone==='done'?'✓ ':'→ '}{next.text}</span>
        <StepDots task={t}/>
      </button>
      <button className="secondary-button small" onClick={()=>openTask(t.id)}>열기 ›</button>
    </li>;})}</ul>}
  </section>;
}

function StepDots({task}){
  const steps=taskSteps(task);
  return <span className="step-dots" aria-label={'완료까지 '+steps.map(s=>s.label+(s.state==='done'?' 완료':'')).join(', ')}>
    {steps.map(s=><i key={s.key} className={s.state} title={s.label}/>)}<small>{steps.map(s=>s.label).join(' → ')}</small></span>;
}

/** Step bar on the task screen: where the task is, and the one button for the current step. */
export function StepBar({task,actions={},leaderOwn=false}){
  const steps=taskSteps(task);
  const finished=task.status==='COMPLETED';
  return <section className="paper step-bar" aria-label="완료까지 남은 단계">
    <div className="step-bar-head"><b>{finished?'이 업무는 완료됐어요':'완료하려면 이 순서대로 하세요'}</b>
      <small>{leaderOwn?'팀장 본인 업무 · 제출하면 바로 완료':'결과물을 제출하면 팀장이 승인합니다'}</small></div>
    <ol className="step-list">{steps.map((s,i)=><li key={s.key} className={'step '+s.state}>
      <span className="step-no">{s.state==='done'?'✓':i+1}</span>
      <span className="step-text"><b>{s.label}</b><small>{s.detail}</small></span>
      {s.state==='current'&&actions[s.key]}
    </li>)}</ol>
  </section>;
}

/** Leader: tasks waiting for review, with their files, approved or sent back right here. */
export function ReviewInbox({data,onDone}){
  const waiting=data.tasks.filter(t=>t.status==='PENDING_REVIEW');
  const [open,setOpen]=useState(null);
  if(!waiting.length)return null;
  return <section className="paper review-inbox" aria-label="검토 요청">
    <div className="dashboard-section-title"><h2>검토 요청 <small>{waiting.length}건</small></h2><span className="v-muted">결과물을 보고 바로 승인하거나 수정을 요청하세요.</span></div>
    <ul>{waiting.map(t=><li key={t.id} className="review-inbox-row">
      <button className="review-inbox-head" aria-expanded={open===t.id} onClick={()=>setOpen(open===t.id?null:t.id)}>
        <b>{t.title}</b><small>{t.assignee_name||'담당자'} · {t.due_date||'마감 미정'}</small><span>{open===t.id?'접기 ▲':'결과물 보고 승인하기 ▼'}</span></button>
      {open===t.id&&<ReviewPanel p={data.project_id} id={t.id} onDone={()=>{setOpen(null);onDone();}}/>}
    </li>)}</ul>
  </section>;
}

function ReviewPanel({p,id,onDone}){
  const base=`/projects/${p}/tasks/${id}`;
  const [task,setTask]=useState(null),[error,setError]=useState(''),[comment,setComment]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let alive=true;api(base).then(t=>{if(alive)setTask(t);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[base]);
  async function decide(decision){
    if(decision==='request_changes'&&!comment.trim()){setError('수정 요청 이유를 적어 주세요.');return;}
    setBusy(true);setError('');
    try{
      await api(base+'/review',{method:'POST',body:JSON.stringify({decision,comment:comment.trim(),submission_id:task.latest_submission.id,expected_revision:task.revision,reopen:false})});
      onDone();
    }catch(e){setError(e.message);setBusy(false);}
  }
  if(!task)return <div className="review-panel">{error?<p role="alert" className="error-notice">{error}</p>:<p className="v-muted">불러오는 중…</p>}</div>;
  return <div className="review-panel">
    <p className="v-muted">결과물 {task.deliverables.length}개{task.deliverable?` · 낼 것: ${task.deliverable}`:''}</p>
    {task.latest_submission?.note&&<p className="submitted-note"><b>완료 메모</b> {task.latest_submission.note}</p>}
    <ul className="review-files">{task.deliverables.map(d=><li key={d.id}><a href={d.kind==='file'?'/api'+base+'/deliverables/'+d.id:d.url} target={d.kind==='link'?'_blank':undefined} rel="noreferrer">{d.kind==='link'?'🔗 ':'📎 '}{d.original_name||d.url}</a></li>)}</ul>
    <label className="review-comment">의견 <small>(수정 요청할 때는 필수 · 무엇을 어떻게 고칠지 적어 주세요)</small><textarea rows={4} value={comment} maxLength={500} onChange={e=>setComment(e.target.value)} placeholder="예: 3번 슬라이드 출처를 추가하고, 표 글씨를 조금 키워 주세요."/><span className="char-count">{comment.length}/500</span></label>
    {error&&<p role="alert" className="error-notice">{error}</p>}
    <div className="action-line"><button className="primary-button" disabled={busy} onClick={()=>decide('approve')}>✓ 승인</button>
      <button className="secondary-button" disabled={busy} onClick={()=>decide('request_changes')}>수정 요청</button></div>
  </div>;
}
