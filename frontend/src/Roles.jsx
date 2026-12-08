import {useState} from 'react';
import {api} from './api.js';
import {projectName} from './names.js';
import {Meter,labels} from './ProjectDashboard.jsx';
import SectionTabs from './Tabs.jsx';
import {taskProgress} from './board.js';

const FACE=['#FBE5CC','#E1EEF8','#E2F0D9','#FADBD8','#FCF3CF','#ECE3F3','#F6E3D1','#DDEFEA'];
// v9.5.1: role tags are no longer shown or edited here (tasks come from the chat); the server keeps them.

/** v9.1 (guide 3-③, 4-③): member chips on top, one list of who does what below, and on the side the tasks
 *  still waiting for an owner. v9.6 keeps this layout on purpose (team feedback preferred it to a merged list)
 *  and only drops the blue underlined links and the extra guidance lines. */
export default function Roles({data,p,openTask,onRefresh,onTab}){
  const [assigning,setAssigning]=useState(null),[error,setError]=useState('');
  const {members,tasks}=data, leader=data.role==='leader';
  const mine=id=>tasks.filter(t=>t.owner_id===id);
  const unlinked=tasks.filter(t=>t.owner_id==null||!members.some(m=>m.id===t.owner_id));
  const planName=m=>m.kakao_name||m.display_name;
  // v9.1: a task whose plan name matches a member who joined under another account link: one click links them
  const key=n=>(n||'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();   // v9.6: same name rule as the server
  const holder=t=>t.assignee_name&&members.find(m=>m.linked===false&&m.role!=='leader'&&key(m.kakao_name)===key(t.assignee_name));
  async function link(m,alias){
    setAssigning(alias);setError('');
    try{await api(`/projects/${p}/team/map`,{method:'POST',body:JSON.stringify({alias,user_id:m.id})});onRefresh();}
    catch(e){setError(e.message);}finally{setAssigning(null);}
  }
  async function assign(t,name){
    if(!name)return;
    setAssigning(t.id);setError('');
    try{const task=await api(`/projects/${p}/tasks/${t.id}`);
      await api(`/projects/${p}/tasks/${t.id}`,{method:'PATCH',body:JSON.stringify({expected_revision:task.revision,assignee_name:name})});onRefresh();}
    catch(e){setError(e.message);}finally{setAssigning(null);}
  }
  return <div className="v-board v9-roles">
    <header className="screen-head"><div><p className="v-crumb">{data.name} · 팀원 {members.length}/8명</p><h1 className="page-title">팀원</h1><SectionTabs label="팀원 화면" current="roles" onPick={onTab} tabs={[['roles','팀원 현황'],['team',data.role==='leader'?'초대 · 연결':'내 업무']]}/></div></header>
    {error&&<p role="alert" className="error-notice">{error}</p>}
    <section className="member-chips" aria-label="팀원">{members.map((m,i)=>{
      return <article key={m.id} className="paper member-chip">
        <header><span className="member-face" style={{background:FACE[i%FACE.length]}}>{projectName(m).slice(0,1)}</span>
          <div style={{minWidth:0}}><h3 title={projectName(m)}>{projectName(m)}</h3><small>{m.role==='leader'?'팀장':'팀원'}{m.linked===false&&m.role!=='leader'?' · 연결 대기':''}</small></div></header>
      </article>;})}</section>
    <div className="roles-layout">
      <section className="paper member-work" aria-label="팀원별 맡은 업무"><h2 className="card-title" style={{marginTop:16}}>팀원별 맡은 업무</h2>
        {members.map(m=>{const list=mine(m.id);return <div key={m.id} className="member-work-row">
          <div><b>{projectName(m)}</b>{(()=>{const q=taskProgress(m.progress);return <><span>{q.percent==null?'맡은 업무 없음':`완료 ${q.done}/${q.total}`}</span><Meter value={q.percent}/></>;})()}</div>
          <ul className="role-tasks">{list.map(t=><li key={t.id}>{t.can_open?<button className="link-button" onClick={()=>openTask(t.id)}>{t.title}</button>:<span>{t.title}</span>}
            <em>{labels[t.status]}</em></li>)}
            {!list.length&&<li className="empty-note">연결된 업무가 없습니다.</li>}</ul></div>;})}
      </section>
      <aside className="roles-side">
        <section className="paper unlinked"><h2>담당 연결 필요 <small>{unlinked.length}</small></h2>
          {unlinked.length?<ul className="role-tasks">{unlinked.map(t=><li key={t.id}>{t.can_open?<button className="link-button" onClick={()=>openTask(t.id)}>{t.title}</button>:<span>{t.title}</span>}
            {leader&&holder(t)?<button className="secondary-button small" title="그 이름으로 가입한 팀원 계정과 바로 연결합니다. 아직 가입 전이면 가입할 때 자동으로 연결됩니다." disabled={assigning===t.assignee_name} onClick={()=>link(holder(t),t.assignee_name)}>{t.assignee_name} 계정과 연결</button>
              :leader?<select className="assign-select" aria-label={t.title+' 담당자 지정'} disabled={assigning===t.id} value="" onChange={e=>assign(t,e.target.value)}>
                <option value="">{t.assignee_name?`담당: ${t.assignee_name} · 바꾸기`:'담당자 지정'}</option>{members.map(m=><option key={m.id} value={planName(m)}>{projectName(m)}</option>)}</select>
              :<em>{t.assignee_name?`${t.assignee_name} · 계정 연결 전`:'담당 미정'}</em>}</li>)}</ul>
            :<p className="empty-note">모든 업무가 팀원과 연결됐습니다.</p>}</section>
      </aside>
    </div>
  </div>;
}
