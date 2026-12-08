import {useState} from 'react';
import {Due,owner} from './ProjectDashboard.jsx';
import {Stamp} from './Deco.jsx';
import NewTaskDialog from './NewTaskDialog.jsx';

// v9.5: four columns, one flow for every task: 결과물 제출 -> 팀장 승인
const columns=[['할 일',['UNMEASURED','TODO','IN_PROGRESS'],'var(--bar-grey)'],['검토 대기',['PENDING_REVIEW'],'var(--bar-blue)'],
  ['수정 요청',['CHANGES_REQUESTED'],'var(--bar-pink)'],['완료',['COMPLETED'],'var(--bar-green)']];
const VIEWS=[['all','전체'],['review','검토 대기만']];
const taskPreview=5;

/** v9.1 칸반 보드 (guide 3-③). v9.6: no '내 업무만' checkbox (the owner filter covers it), compact cards. No drag and drop: a task's column follows its checklist and review state.
 *  The former 제출 · 검토 screen is the "검토 대기만" view here (route #submit opens it). */
export default function KanbanBoard({data,p,openTask,onRefresh,initialView='all'}){
  const [view,setView]=useState(initialView);
  const [adding,setAdding]=useState(false);
  const [who,setWho]=useState('');
  const [allTasks,setAllTasks]=useState(false);
  const [expanded,setExpanded]=useState({});
  const {tasks,today}=data, leader=data.role==='leader';
  const responsible=owner(data);
  const people=[...new Set(tasks.map(responsible))].sort((a,b)=>a.localeCompare(b,'ko'));
  const filtered=tasks.filter(t=>(!who||responsible(t)===who)
    &&(view!=='review'||t.status==='PENDING_REVIEW'));
  const shown=view==='review'?columns.filter(c=>c[0]==='검토 대기'):columns;
  const waiting=tasks.filter(t=>t.status==='PENDING_REVIEW').length;
  return <div className="v-board v9-kanban">
    <header className="screen-head"><div><p className="v-crumb">{data.name} · 업무 {filtered.length}개</p><h1 className="page-title">칸반 보드</h1></div>
      <div className="filter-bar">
        <div className="view-tabs" role="tablist" aria-label="보기">{VIEWS.map(([k,label])=><button key={k} role="tab" aria-selected={view===k} onClick={()=>setView(k)}>{label}{k==='review'&&waiting?` ${waiting}`:''}</button>)}</div>
        <select aria-label="담당자 필터" value={who} onChange={e=>setWho(e.target.value)}><option value="">담당자 전체</option>{people.map(n=><option key={n} value={n}>{n}</option>)}</select>
        {leader&&<button className="primary-button small" onClick={()=>setAdding(true)}>+ 새 업무</button>}
        {view!=='review'&&shown.some(([,states])=>filtered.filter(t=>states.includes(t.status)).length>taskPreview)&&
          <button className="secondary-button small" onClick={()=>{setAllTasks(!allTasks);setExpanded({});}} aria-expanded={allTasks}>{allTasks?'카드 접기':'카드 전체 보기'}</button>}
      </div>
    </header>
    {adding&&<NewTaskDialog p={p} members={data.members} onClose={()=>setAdding(false)} onDone={()=>{setAdding(false);onRefresh();}}/>}
    {view==='review'&&<div className="review-banner"><span>{leader?'검토 대기 카드를 열어 결과물을 확인하고 승인하거나 수정을 요청하세요.':'팀장이 검토 중인 업무입니다. 결과가 나오면 완료 또는 수정 중으로 옮겨집니다.'}</span>
      <button className="secondary-button small" onClick={()=>setView('all')}>전체 보드로</button></div>}
    <section className="kanban-board" aria-label="칸반 업무 보드">
      <div className="kanban-lanes" style={view==='review'?{gridTemplateColumns:'minmax(0,560px)'}:undefined}>{shown.map(([name,statuses,color])=>{
      const list=filtered.filter(t=>statuses.includes(t.status)), open=view==='review'||allTasks||expanded[name];
      return <section className="kanban-col" key={name} aria-label={name}><h3>{name}<small>{list.length}</small></h3>
        <div className="kanban-notes">
          {(open?list:list.slice(0,taskPreview)).map(t=><article className="paper kanban-card paper-card--interactive" style={{'--lane':color}} key={t.id}>
            {t.can_open?<button onClick={()=>openTask(t.id)} className="kanban-link" title={t.title}>{t.title}</button>:<b className="kanban-title" title={t.title}>{t.title}</b>}
            <div className="kanban-foot">{/* v9.6: owner and due date share one line */}
              <div className="kanban-who"><span className="who-dot" aria-hidden="true">{responsible(t).slice(0,1)}</span><small>{responsible(t)}{t.owner_id==null&&t.assignee_name?' · 연결 필요':''}</small></div>
              <div className="kanban-meta">{t.due_date&&t.status!=='COMPLETED'?<><span>{t.due_date.slice(5).replace('-','.')}</span><Due date={t.due_date} today={today}/></>:<span>{t.due_date?t.due_date.slice(5).replace('-','.'):'마감 미정'}</span>}</div>
            </div>
            {(()=>{const note=[t.deliverable_count?`결과물 ${t.deliverable_count}개`:'',t.status==='IN_PROGRESS'?'제출 전':'',!t.can_open?'담당자/팀장 열람':''].filter(Boolean).join(' · ');
              return note&&<small className="kanban-check">{note}</small>;})()}
            {t.status==='COMPLETED'&&<Stamp tone="small">승인</Stamp>}
          </article>)}
          {!list.length&&<p className="lane-empty">{view==='review'?'검토를 기다리는 업무가 없습니다.':'업무 없음'}</p>}
        </div>
        {view!=='review'&&list.length>taskPreview&&!allTasks&&<button className="secondary-button small lane-more" aria-expanded={!!expanded[name]} onClick={()=>setExpanded(prev=>({...prev,[name]:!prev[name]}))}>{open?'이 칸 접기':`나머지 ${list.length-taskPreview}개 보기`}</button>}
      </section>;
    })}</div></section></div>;
}
