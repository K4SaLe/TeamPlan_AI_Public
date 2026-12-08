import {projectName} from './names.js';
import {useState} from 'react';
import {api} from './api.js';
import {Meter} from './ProjectDashboard.jsx';
import {taskProgress} from './board.js';
const TODO_TONE={changes:'late',overdue:'late',review:'soon',team_overdue:'late',soon:'soon',link:'neutral',waiting:'neutral'};
const TODO_LABEL={changes:'수정 요청',overdue:'마감 지남',review:'검토 요청',team_overdue:'팀원 지연',soon:'마감 임박',link:'연결 필요',waiting:'연결 대기'};
/** v8.2 (C3): what needs me today, across every project, most urgent first. */
function TodayList({items,openProject,openTask}){
  const [all,setAll]=useState(false);
  if(!items?.length)return <section className="v-card today-card"><h2>오늘 확인할 것</h2><p className="v-muted">지금 바로 처리할 일은 없습니다.</p></section>;
  const shown=all?items:items.slice(0,5);
  return <section className="v-card today-card"><div className="dashboard-section-title"><h2>오늘 확인할 것 <small>{items.length}</small></h2></div>
    <ul className="today-list">{shown.map((x,i)=><li key={i}><button className="today-item" onClick={()=>x.task_id?openTask(x.project_id,x.task_id):openProject(x.project_id)}>
      <span className={'due-pill '+TODO_TONE[x.kind]}>{TODO_LABEL[x.kind]}</span>
      <span className="today-text"><b>{x.title||x.text}</b><small>{x.project_name}{x.title?' · '+x.text:''}</small></span><span aria-hidden="true">›</span></button></li>)}</ul>
    {items.length>5&&<button className="secondary-button small" onClick={()=>setAll(!all)}>{all?'접기':`${items.length-5}개 더 보기`}</button>}</section>;
}
export default function Home({data,openProject,openTask,onNew,onRefresh,onReview,user}){
  const [edit,setEdit]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function save(){
    if(busy)return;setBusy(true);setError('');
    const removing=edit.mode==='delete';
    try{
      await api('/projects/'+edit.id,{method:removing?'DELETE':'PATCH',body:JSON.stringify({
        expected_revision:edit.metadata_revision,...(removing?{confirm_name:edit.confirm}:{name:edit.name,summary:edit.summary})})});
      setEdit(null);onRefresh();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <div className="v-board v9-home"><header className="screen-head"><div><h1 className="page-title">내 프로젝트</h1><p>참여 중인 팀과 내 업무를 확인하세요.</p></div><button className="primary-button" onClick={onNew}>새 프로젝트</button></header>
    {data.projects.length>0&&<TodayList items={data.todo} openProject={openProject} openTask={openTask}/>}
    {edit&&<section className="v-card v-form" aria-label="프로젝트 관리"><h2>{edit.mode==='delete'?'프로젝트 삭제':'프로젝트 정보 편집'}</h2>
      {error&&<p role="alert">{error}</p>}{edit.mode==='delete'?<label>삭제할 프로젝트 이름 ‘{edit.name}’<input value={edit.confirm} onChange={e=>setEdit({...edit,confirm:e.target.value})}/></label>:<>
        <label>프로젝트 이름<input maxLength={100} value={edit.name} onChange={e=>setEdit({...edit,name:e.target.value})}/></label>
        <label>프로젝트 목표<input maxLength={1000} value={edit.summary} onChange={e=>setEdit({...edit,summary:e.target.value})}/></label></>}
      <button disabled={busy||(edit.mode==='delete'&&edit.confirm!==edit.name)} onClick={save}>{edit.mode==='delete'?'삭제 확정':'정보 저장'}</button><button disabled={busy} onClick={()=>setEdit(null)}>취소</button></section>}
    {data.projects.length>0&&<section className="home-cork" aria-label="참여 중인 프로젝트"><div className="v-grid">{data.projects.map(p=><div className="v-project-wrap" key={p.id}><button className="v-card v-project pinned" key={p.id} onClick={()=>openProject(p.id)}>
      <small>{p.role==='leader'?'팀장':'팀원'} · {p.member_count}/8명 · {p.version?"계획 v"+p.version:"계획 미확정"}</small>
      {p.role!=='leader'&&p.version>0&&!p.linked&&<span className="wait-badge">팀장 연결 대기 중</span>}<h2>{p.name}</h2><p>{projectName({...user,kakao_name:p.kakao_name})}</p>
      {/* v9.6: the bar is the team's progress, so it says so (it read as the person's own progress) */}
      {(()=>{const team=taskProgress(p.progress);return <div className="home-progress"><span>팀 진행 {team.percent==null?'업무 없음':team.percent+'%'}</span><Meter value={team.percent}/></div>;})()}
      <p>팀 완료 {p.progress.final_completed_tasks}/{p.progress.active_tasks} · 내 업무 완료 {p.mine.final_completed_tasks}/{p.mine.active_tasks}{p.mine.active_tasks>0&&p.mine.final_completed_tasks===p.mine.active_tasks?' ✓':''}</p></button>{p.role==='leader'&&<details className="v-project-manage"><summary aria-label={p.name+' 관리'}>⋯</summary>
      <button onClick={()=>{setError('');setEdit({...p,mode:'edit'});}}>정보 편집</button>
      {p.version>0&&<button onClick={()=>onReview(p.id)}>확정 계획 수정</button>}
      <button onClick={()=>{setError('');setEdit({...p,mode:'delete',confirm:''});}}>프로젝트 삭제</button></details>}</div>)}</div></section>}
    {!data.projects.length&&<p className="v-empty">프로젝트를 만들거나 팀장의 초대 링크로 참여하세요.</p>}
    <section className="v-card my-tasks"><h2>내 미완료 업무</h2>{data.tasks.map(t=><button className="v-taskrow" key={t.id} onClick={()=>openTask(t.project_id,t.id)}><span>{t.title}<small>{t.project_name}</small></span><b>{t.deadline==='overdue'?'마감 초과 · ':t.deadline==='soon'?'마감 임박 · ':''}{t.due_date||'마감 미정'}</b></button>)}{!data.tasks.length&&<p className="v-muted">{data.projects.some(p=>p.role!=='leader'&&p.version>0&&!p.linked)
        ?'팀장이 아직 내 카톡 이름을 계획 속 업무에 연결하지 않았습니다. 연결되면 내 업무가 여기에 나옵니다.'
        :'현재 연결된 미완료 업무가 없습니다.'}</p>}</section></div>;
}
