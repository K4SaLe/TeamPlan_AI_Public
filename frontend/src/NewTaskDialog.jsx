import {useEffect,useRef,useState} from 'react';
import {api,post} from './api.js';
import {projectName} from './names.js';
import {planTasks} from './suggestions.js';
import {rules} from './ProjectDashboard.jsx';

/** A small dialog on top of the page; Esc or the backdrop closes it. */
export function Modal({title,onClose,children}){
  const box=useRef(null);
  useEffect(()=>{
    const key=e=>{if(e.key==='Escape')onClose();};
    document.addEventListener('keydown',key);
    box.current?.querySelector('input,select,textarea')?.focus();
    return()=>document.removeEventListener('keydown',key);
  },[]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section className="paper modal" role="dialog" aria-modal="true" aria-label={title} ref={box}>
      <div className="modal-head"><h2 className="card-title">{title}</h2><button className="secondary-button small" onClick={onClose} aria-label="닫기">✕</button></div>
      {children}
    </section></div>;
}

/** v9.1: the leader adds one task by hand (no chat upload, no AI). It is appended to the current plan
 *  through the usual plan-save API, so the plan version goes up and the server checks it like any plan. */
export default function NewTaskDialog({p,members,dueDate='',onClose,onDone}){
  const [form,setForm]=useState({title:'',assignee:'',due:dueDate,rule:'LEADER_APPROVAL'});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const set=patch=>setForm(f=>({...f,...patch}));
  async function save(e){
    e.preventDefault();
    if(!form.title.trim()){setError('업무 이름을 적어 주세요.');return;}
    setBusy(true);setError('');
    try{
      const base=await api(`/projects/${p}/plans/current`);
      const task={title:form.title.trim(),assignee_name:form.assignee||null,due_date:form.due||null,completion_rule:form.rule,
        approved_evidence_summary:'',reviewed:true,source:'manual'};
      await post(`/projects/${p}/plans/approve`,{tasks:planTasks([...base.tasks,task]),base_plan_version:base.version,
        base_metadata_revision:base.base_metadata_revision,base_task_revisions:base.base_task_revisions,
        project_summary:base.project_summary,analysis_source:'manual'});
      onDone();
    }catch(err){setError(err.status===409?'그사이 계획이 바뀌었습니다. 창을 닫고 다시 시도해 주세요.':err.message);}
    finally{setBusy(false);}
  }
  return <Modal title="새 업무 추가" onClose={onClose}>
    <form className="minutes-form" onSubmit={save}>
      <label>업무 이름<input required maxLength={150} value={form.title} onChange={e=>set({title:e.target.value})} placeholder="예: 발표 리허설 영상 찍기"/></label>
      <div className="minutes-form-row">
        <label>마감일<input type="date" value={form.due} onChange={e=>set({due:e.target.value})}/></label>
        <label>담당자<select value={form.assignee} onChange={e=>set({assignee:e.target.value})}>
          <option value="">담당 미정</option>{members.map(m=><option key={m.id} value={m.kakao_name||m.display_name}>{projectName(m)}</option>)}</select></label>
      </div>
      {error&&<p role="alert" className="error-notice">{error}</p>}
      <p className="v-muted" style={{fontSize:12,margin:0}}>저장하면 확정 계획에 업무가 추가되고 계획 버전이 하나 올라갑니다. 담당자가 결과물(또는 완료 메모)을 제출하면 팀장이 승인합니다.</p>
      <div className="action-line"><button className="primary-button" disabled={busy}>{busy?'추가하는 중…':'업무 추가'}</button>
        <button type="button" className="secondary-button" onClick={onClose}>취소</button></div>
    </form>
  </Modal>;
}
