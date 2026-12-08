import {useState} from 'react';
import {monthGrid,shiftMonth,ganttRows} from './board.js';
import {Due,owner,labels} from './ProjectDashboard.jsx';
import {schedule} from './deadline.js';
import NewTaskDialog from './NewTaskDialog.jsx';

const WEEK=['일','월','화','수','목','금','토'];
const TONE={COMPLETED:'done',PENDING_REVIEW:'review',CHANGES_REQUESTED:'late'};
const tone=(t,today)=>TONE[t.status]||(t.due_date&&t.due_date<today?'late':'open');

/** v9.1 일정 (guide 1, mockup screen 3): one month, as a calendar or as a Gantt chart (tabs, no scrolling down). */
export default function Schedule({data,p,openTask,onRefresh}){
  const [month,setMonth]=useState(data.today.slice(0,7));
  const [adding,setAdding]=useState(null);   // due date for a new task (leader)
  const leader=data.role==='leader';
  const [tab,setTab]=useState('calendar');
  const responsible=owner(data);
  const upcoming=schedule(data.tasks).filter(t=>t.due_date>=data.today).slice(0,6);
  const undated=data.tasks.filter(t=>!t.due_date).length;
  const [y,m]=month.split('-').map(Number);
  return <div className="v-board v9-schedule">
    <header className="screen-head"><div><p className="v-crumb">{data.name} · 오늘 {data.today}</p><h1 className="page-title">일정 및 로드맵</h1>
      <p>마감일은 달력으로, 시작일부터 마감일까지는 간트 차트로 봅니다. {leader?'날짜 칸의 +로 그날이 마감인 업무를 바로 추가할 수 있습니다.':'날짜는 팀장이 업무 상세에서 바꿉니다.'}</p></div>
      <div className="filter-bar">
        <div className="view-tabs" role="tablist" aria-label="보기"><button role="tab" aria-selected={tab==='calendar'} onClick={()=>setTab('calendar')}>달력 보기</button>
          <button role="tab" aria-selected={tab==='gantt'} onClick={()=>setTab('gantt')}>간트 차트 보기</button></div>
        <div className="action-line month-nav"><button className="secondary-button small" onClick={()=>setMonth(shiftMonth(month,-1))} aria-label="이전 달">‹</button>
          <b className="month-label">{y}년 {m}월</b>
          <button className="secondary-button small" onClick={()=>setMonth(shiftMonth(month,1))} aria-label="다음 달">›</button>
          {month!==data.today.slice(0,7)&&<button className="secondary-button small" onClick={()=>setMonth(data.today.slice(0,7))}>이번 달</button>}</div>
      </div></header>
    <div className="schedule-layout">
      {adding&&<NewTaskDialog p={p} members={data.members} dueDate={adding} onClose={()=>setAdding(null)} onDone={()=>{setAdding(null);onRefresh();}}/>}
      <div className="schedule-main">{tab==='calendar'?<Calendar data={data} month={month} openTask={openTask} responsible={responsible} onAdd={leader?setAdding:null}/>
        :<Gantt data={data} month={month} openTask={openTask} responsible={responsible}/>}
        {/* v9.6: the colour key is one quiet line under the sheet instead of its own card */}
        <ul className="legend-line" aria-label="색 안내"><li><i className="cal-task open"/>진행할 업무</li><li><i className="cal-task review"/>검토 대기</li>
          <li><i className="cal-task late"/>마감 지남 · 수정 요청</li><li><i className="cal-task done"/>완료</li></ul></div>
      <aside className="schedule-side">
        <section className="postit yellow pinned sticky-memo upcoming-note"><h2>다가오는 마감</h2>
          {upcoming.length?<ul>{upcoming.map(t=><li key={t.id}><button disabled={!t.can_open} onClick={()=>openTask(t.id)}><b>{t.title}</b><small>{t.due_date.slice(5).replace('-','.')} · {responsible(t)}</small></button><Due date={t.due_date} today={data.today}/></li>)}</ul>
            :<p className="empty-note">남은 마감이 없습니다.</p>}
          {undated>0&&<p className="empty-note">마감 미정 업무 {undated}개</p>}</section>
      </aside>
    </div>
  </div>;
}

function Calendar({data,month,openTask,responsible,onAdd}){
  const weeks=monthGrid(month), [y,m]=month.split('-').map(Number);
  const byDay=new Map();
  for(const t of data.tasks)if(t.due_date){if(!byDay.has(t.due_date))byDay.set(t.due_date,[]);byDay.get(t.due_date).push(t);}
  return <section className="paper calendar-sheet" aria-label={`${y}년 ${m}월 달력`}>
    <div className="cal-head">{WEEK.map((w,i)=><span key={w} className={i===0?'sun':i===6?'sat':''}>{w}</span>)}</div>
    <div className="cal-body">{weeks.flat().map((day,i)=>{const list=day?byDay.get(day)||[]:[];const isToday=day===data.today;
      return <div key={i} className={'cal-day'+(day?'':' blank')+(isToday?' today':'')+(i%7===0?' sun':'')}>
        {day&&<span className="cal-top"><span className="cal-num">{Number(day.slice(8))}{isToday&&<em>오늘</em>}</span>
          {onAdd&&<button className="cal-add" onClick={()=>onAdd(day)} aria-label={`${day} 마감 업무 추가`} title="이 날짜가 마감인 업무 추가">+</button>}</span>}
        {list.slice(0,3).map(t=><button key={t.id} disabled={!t.can_open} onClick={()=>openTask(t.id)} title={`${t.title} · ${responsible(t)} · ${labels[t.status]}`}
          className={'cal-task '+tone(t,data.today)}>{t.title}</button>)}
        {list.length>3&&<small className="cal-more">+{list.length-3}개</small>}
      </div>;})}</div>
  </section>;
}

/** v9.2: bars from start date to due date for the month on screen. */
function Gantt({data,month,openTask,responsible}){
  const rows=ganttRows(data.tasks,month);
  const [y,m]=month.split('-').map(Number), days=new Date(Date.UTC(y,m,0)).getUTCDate();
  const todayCol=data.today.slice(0,7)===month?Number(data.today.slice(8)):null;
  const cols={gridTemplateColumns:`var(--gantt-label,150px) repeat(${days},minmax(0,1fr))`};
  // v9.6: on a narrow screen only the 1st, every 5th day and today are numbered, and a short bar keeps its
  // dates in the tooltip instead of squeezing them into '1…'
  const dayLabel=d=>d===1||d%5===0||d===todayCol||d===days?d:'';
  const barText=r=>{const span=r.to-r.from+1, due=r.task.due_date?r.task.due_date.slice(5).replace('-','.'):'미정';
    return span>=7?`${r.start.slice(5).replace('-','.')} ~ ${due}`:span>=4?`~${due}`:'';};
  return <section className="paper gantt-sheet" aria-label={`${m}월 간트 차트`}><h2 className="card-title">간트 차트 <small>{m}월 · 시작일이 있는 업무 {rows.length}개</small></h2>
    {!rows.length?<p className="empty-note">이 달에 걸친 업무가 없습니다. 업무 상세의 "업무 정보 편집"에서 시작일을 넣으면 시작일부터 마감일까지 막대로 보입니다.</p>:<div className="gantt">
      <div className="gantt-row gantt-days" style={cols}><span/>{Array.from({length:days},(_,i)=><b key={i} className={i+1===todayCol?'today':''}>{dayLabel(i+1)}</b>)}</div>
      {rows.map(r=><div key={r.task.id} className="gantt-row" style={cols}>
        <span className="gantt-label" title={r.task.title}>{r.task.title}<small>{responsible(r.task)}</small></span>
        {todayCol&&<i className="gantt-today" style={{gridColumn:todayCol+1}}/>}
        <button className={'gantt-bar cal-task '+tone(r.task,data.today)+(r.cutStart?' cut-start':'')+(r.cutEnd?' cut-end':'')}
          style={{gridColumn:`${r.from+1} / ${r.to+2}`}} disabled={!r.task.can_open} onClick={()=>openTask(r.task.id)}
          title={`${r.task.title} · ${responsible(r.task)} · ${r.start} ~ ${r.task.due_date||'마감 미정'}`} aria-label={`${r.task.title} ${r.start} ~ ${r.task.due_date||'마감 미정'}`}>{barText(r)}</button>
      </div>)}</div>}
  </section>;
}
