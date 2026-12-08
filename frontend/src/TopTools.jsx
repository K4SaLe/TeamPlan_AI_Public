import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import Icon from './Icon.jsx';
import {TODO_LABEL} from './ProjectDashboard.jsx';

/** v9.1 top bar (guide 1): search inside the current project (tasks, owners, minutes) and an alert bell
 *  with what needs me today across projects (the same list as 내 프로젝트's 오늘 확인할 것). */
export default function TopTools({project,projectName,navigate,tick}){
  const [q,setQ]=useState(''),[open,setOpen]=useState(false),[index,setIndex]=useState(null);
  const [todo,setTodo]=useState([]),[bell,setBell]=useState(false);
  const box=useRef(null),bellBox=useRef(null);
  useEffect(()=>{setIndex(null);setQ('');},[project]);
  useEffect(()=>{let live=true;
    const load=()=>api('/home').then(r=>{if(live)setTodo(r.todo||[]);}).catch(()=>{});
    load();window.addEventListener('focus',load);
    return()=>{live=false;window.removeEventListener('focus',load);};
  },[tick]);
  useEffect(()=>{   // close pop-ups on an outside click
    const close=e=>{if(!box.current?.contains(e.target))setOpen(false);if(!bellBox.current?.contains(e.target))setBell(false);};
    document.addEventListener('mousedown',close);return()=>document.removeEventListener('mousedown',close);
  },[]);
  async function loadIndex(){
    if(!project||index)return;
    const [d,m]=await Promise.all([api(`/projects/${project}/dashboard`),api(`/projects/${project}/minutes`).catch(()=>({minutes:[]}))]);
    setIndex({tasks:d.tasks,minutes:m.minutes});
  }
  const term=q.trim().toLowerCase();
  const hit=s=>String(s||'').toLowerCase().includes(term);
  const tasks=index&&term?index.tasks.filter(t=>hit(t.title)||hit(t.assignee_name)).slice(0,8):[];
  const minutes=index&&term?index.minutes.filter(m=>hit(m.title)||hit(m.author)).slice(0,5):[];
  const go=(screen,id)=>{setOpen(false);setQ('');navigate(screen,project,id);};
  const first=tasks.find(t=>t.can_open);
  return <div className="top-tools">
    {project&&<div className="top-search" ref={box}><Icon name="search" size={17}/>
      <input value={q} placeholder={`${projectName||'프로젝트'}에서 업무·담당자·회의록 검색`} aria-label="프로젝트 안에서 검색"
        onFocus={()=>{setOpen(true);loadIndex().catch(()=>{});}} onChange={e=>{setQ(e.target.value);setOpen(true);}}
        onKeyDown={e=>{if(e.key==='Escape')setOpen(false);if(e.key==='Enter'&&first)go('task',first.id);}}/>
      {open&&term&&<div className="top-pop" role="listbox">
        {!index&&<p className="pop-empty">불러오는 중…</p>}
        {index&&!tasks.length&&!minutes.length&&<p className="pop-empty">"{q.trim()}"와 맞는 업무나 회의록이 없습니다.</p>}
        {tasks.length>0&&<p className="pop-head">업무</p>}
        {tasks.map(t=><button key={'t'+t.id} disabled={!t.can_open} onClick={()=>go('task',t.id)}><span>{t.title}</span><small>{t.assignee_name||'담당 미정'}{t.can_open?'':' · 열람 불가'}</small></button>)}
        {minutes.length>0&&<p className="pop-head">회의록</p>}
        {minutes.map(m=><button key={'m'+m.id} onClick={()=>go('minutes',m.id)}><span>{m.title}</span><small>{m.meeting_date||'날짜 미정'}</small></button>)}
      </div>}
    </div>}
    <div className="bell-wrap" ref={bellBox}>
      <button className="bell" aria-label={`알림 ${todo.length}개`} aria-expanded={bell} onClick={()=>setBell(!bell)}><Icon name="bell" size={18}/>{todo.length>0&&<b>{todo.length>9?'9+':todo.length}</b>}</button>
      {bell&&<div className="top-pop" role="menu">
        <p className="pop-head">오늘 확인할 것</p>
        {!todo.length&&<p className="pop-empty">지금 처리할 일이 없습니다.</p>}
        {todo.slice(0,8).map((x,i)=><button key={i} role="menuitem" onClick={()=>{setBell(false);x.task_id?navigate('task',x.project_id,x.task_id):navigate(x.kind==='link'?'team':'dashboard',x.project_id);}}>
          <span>{x.title||x.text}</span><small>{TODO_LABEL[x.kind]} · {x.project_name}</small></button>)}
        {todo.length>8&&<button onClick={()=>{setBell(false);navigate('home');}}><span>나머지 {todo.length-8}개는 내 프로젝트에서</span><small>›</small></button>}
      </div>}
    </div>
  </div>;
}
