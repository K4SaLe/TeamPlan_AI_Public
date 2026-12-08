import {useEffect,useState} from 'react';
import {api,post} from './api.js';
import Home from './Home.jsx';
import {ProjectDashboard} from './ProjectDashboard.jsx';
import TaskDetail from './TaskDetail.jsx';
import {AccountBox} from './TeamFlow.jsx';
import ChatView from './ChatView.jsx';
import {DASHBOARD_VIEWS} from './menu.js';
import KanbanBoard from './KanbanBoard.jsx';
import Minutes from './Minutes.jsx';
import Roles from './Roles.jsx';
import Stats from './Stats.jsx';
import FileDrive from './FileDrive.jsx';
import Schedule from './Schedule.jsx';

export default function BoardView({savedProject,view,p,t,navigate,onNew,onEditPlan,team,user,onAuth,onChatAnalyze}){
  const [invite,setInvite]=useState('');
  function openInvite(e){
    e.preventDefault();
    let token=invite.trim();
    try{token=new URL(token,window.location.origin).searchParams.get('invite')||token;}catch{}
    if(!/^[a-zA-Z0-9_-]{12,160}$/.test(token)){setError('팀장이 보낸 초대 링크를 입력해 주세요.');return;}
    window.location.assign('/?invite='+encodeURIComponent(token));
  }
  const [data,setData]=useState(null),[error,setError]=useState(''),[tick,setTick]=useState(0);
  useEffect(()=>{let valid=true;setData(null);setError('');
    if(user && !['task','chat'].includes(view)){
      const path=DASHBOARD_VIEWS.includes(view)&&p?'/projects/'+p+'/dashboard':'/home';
      api(path).then(d=>{if(valid)setData(d);}).catch(e=>{if(valid)setError(e.message);});
    }return()=>{valid=false;};
  },[view,p,tick,user?.id]);
  // v9.3: coming back to the window quietly reloads the screen's data (the dashboard has no 새로고침 button)
  useEffect(()=>{
    if(!user||['task','chat'].includes(view))return;
    const path=DASHBOARD_VIEWS.includes(view)&&p?'/projects/'+p+'/dashboard':'/home';
    const again=()=>api(path).then(d=>setData(prev=>prev?d:prev)).catch(()=>{});
    window.addEventListener('focus',again);return()=>window.removeEventListener('focus',again);
  },[view,p,user?.id]);
  if(!user)return <div className="v-board"><header className="v-hero"><div><h1>내 프로젝트</h1><p>카카오톡 대화에서 팀 계획을 만들고 담당 업무와 마감을 함께 확인하세요.</p></div></header>{error&&<p role="alert">{error}</p>}<details className="v-card login-card"><summary>초대 링크로 참여</summary><form onSubmit={openInvite} className="auth-form"><label>팀 초대 링크<input value={invite} onChange={e=>setInvite(e.target.value)} required/></label><button>초대 확인</button></form></details><section className="v-card login-card taped"><AccountBox title="계정으로 시작" defaultTab="login" onDone={onAuth}/></section></div>;
  const tab=v=>navigate(v,p);   // v9.3: tabs inside 소통 · 회의록 and 팀원 · 역할
  if(view==='chat')return p?<ChatView key={p} p={p} onBack={()=>navigate('dashboard',p)} onAnalyze={onChatAnalyze} onTab={tab}/>:<p className="v-muted">내 프로젝트에서 프로젝트를 먼저 선택해 주세요.</p>;
  if(view==='task'&&p&&t)return <TaskDetail key={p+'-'+t} p={p} t={t} back={()=>navigate('dashboard',p)}/>;
  if(error)return <div className="error-notice">{p&&p===savedProject?"계획은 저장되었으나 화면을 불러오지 못했습니다. ":""}{error} <button onClick={()=>setTick(t=>t+1)}>다시 불러오기</button></div>;
  if(!data)return <p className="v-muted" role="status">프로젝트를 불러오는 중입니다.</p>;
  if(data.projects)return <Home onRefresh={()=>{setTick(t=>t+1);onAuth();}} onReview={onEditPlan} user={user} data={data} openProject={id=>navigate('dashboard',id)} openTask={(pid,id)=>navigate('task',pid,id)} onNew={onNew}/>;
  const openTask=id=>navigate('task',p,id);
  const refresh=()=>setTick(t=>t+1);
  if(view==='kanban'||view==='submit')return <KanbanBoard key={view} data={data} p={p} openTask={openTask} onRefresh={refresh} initialView={view==='submit'?'review':'all'}/>;
  if(view==='minutes')return <Minutes data={data} p={p} onAnalyze={onChatAnalyze} initial={t} onTab={tab}/>;
  if(view==='roles')return <Roles data={data} p={p} openTask={openTask} onRefresh={()=>setTick(t=>t+1)} onTab={tab}/>;
  if(view==='stats')return <Stats data={data} onBack={()=>navigate('dashboard',p)}/>;
  if(view==='files')return <FileDrive data={data} p={p} openTask={openTask}/>;
  if(view==='schedule')return <Schedule data={data} p={p} openTask={openTask} onRefresh={refresh}/>;
  return <ProjectDashboard data={data} openTask={openTask} onTeam={()=>team(p)} onRefresh={()=>setTick(t=>t+1)} onReview={()=>navigate('submit',p)} onStats={()=>navigate('stats',p)}/>;
}
