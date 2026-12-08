import {useState,useEffect} from 'react';
import {aiConsented,rememberAiConsent} from './aiConsent.js';
import {api,post} from './api.js';
import {labels,Meter} from './ProjectDashboard.jsx';
import {Stamp} from './Deco.jsx';
import {StepBar} from './Simple.jsx';
import {copyText} from './clipboard.js';
const goTo=sel=>{const el=document.querySelector(sel);el?.scrollIntoView({behavior:'smooth',block:'center'});el?.classList.add('flash');setTimeout(()=>el?.classList.remove('flash'),1400);};
/** v9: a stamp in the header while the task waits for review; the red approval stamp sits in the review card. */
function StatusStamp({task}){
  if(task.status==='PENDING_REVIEW')return <Stamp tone="blue" sub="팀장 확인 중">검토 대기</Stamp>;
  if(task.status==='CHANGES_REQUESTED')return <Stamp tone="grey" sub="다시 제출">수정 요청</Stamp>;
  return null;
}
const consent='v5-reviewed';
/** v9.5 업무 상세: 결과물(파일·링크 또는 완료 메모) → [제출] → 팀장 승인. No checklist (an older task that
 *  still has one shows it read-and-tick only), no AI sub-task ideas; the AI execution guide stays. */
export default function TaskDetail({p,t,back}){
  const base=`/projects/${p}/tasks/${t}`;
  const [clipboardNotice,setClipboardNotice]=useState('');
  const [copiedKeyword,setCopiedKeyword]=useState(null);   // v9.5.1: the one keyword shown as copied
  const [task,setTask]=useState(null),[guide,setGuide]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[consented,setConsented]=useState(aiConsented),[askedBefore]=useState(aiConsented);
  const [meta,setMeta]=useState(null),[reason,setReason]=useState(''),[link,setLink]=useState(''),[note,setNote]=useState('');
  async function load(){
    const [d,g]=await Promise.all([api(base),api(base+'/guide')]);setTask(d);setGuide(g);
  }
  useEffect(()=>{load().catch(e=>setError(e.message));},[base]);
  async function action(fn){
    if(busy)return;setBusy(true);setError('');
    try{await fn();await load();}catch(e){setError(e.message);if(e.status===409)await load().catch(()=>{});if([401,403,404].includes(e.status))setTask(null);}finally{setBusy(false);}
  }
  function revision(mutate=true){
    const reopen=mutate&&['COMPLETED','PENDING_REVIEW'].includes(task.status);
    if(reopen&&!window.confirm('제출을 취소하고 업무를 다시 열까요? 다시 제출해야 합니다.'))return null;
    return {expected_revision:task.revision,reopen};
  }
  function write(path,fields={},method='POST',mutate=true){
    const rev=revision(mutate);if(!rev)return;
    return action(async()=>{await api(base+path,{method,body:JSON.stringify({...fields,...rev})});setMeta(null);setReason('');setLink('');});
  }
  function remove(path){
    if(!window.confirm('이 항목을 삭제할까요?'))return;
    const rev=revision();if(rev)action(()=>api(base+path+'?'+new URLSearchParams(rev),{method:'DELETE'}));
  }
  const upload=file=>{if(!file)return;const rev=revision();if(rev)action(()=>{const form=new FormData();form.append('file',file);Object.entries(rev).forEach(([k,v])=>form.append(k,v));return api(base+'/deliverables',{method:'POST',body:form});});};
  if(!task)return <div className="v-board v9-task"><button className="v-back" onClick={back}>‹ 진행 상황</button>
    {error&&<p role="alert" className="error-notice">{error}</p>}<button className="secondary-button" onClick={()=>action(load)}>업무 다시 불러오기</button></div>;

  const legacyChecks=task.subtasks.length>0;
  const checksOk=!legacyChecks||task.progress.done===task.progress.total;
  const locked=['COMPLETED','PENDING_REVIEW'].includes(task.status);
  const canSubmit=!locked&&checksOk&&(task.deliverables.length>0||(!legacyChecks&&note.trim().length>0));
  const submitLabel=task.mine&&task.role==='leader'?'제출하고 완료':'제출 (팀장 검토 요청)';
  const submit=()=>write('/submit',{note:note.trim()},'POST',false);
  const sent=task.latest_submission;
  const reviewing=task.status==='PENDING_REVIEW'&&task.role==='leader'&&!task.mine;
  return <div className="v-board v9-task"><button className="v-back" onClick={back}>‹ 진행 상황</button>
    {error&&<p role="alert" className="error-notice">{error}</p>}
    <header className="v-hero task-hero"><div><div className="v-crumb">{labels[task.status]} · 업무 v{task.revision}</div><h1>{task.title}</h1>
      <p>{task.assignee_name||'담당 미정'} · {task.start_date?task.start_date+' ~ ':''}{task.due_date||'마감 미정'}{task.deliverable?` · 결과물: ${task.deliverable}`:''}</p></div>
      <div className="task-hero-side"><StatusStamp task={task}/>{task.role==='leader'&&<button className="secondary-button" onClick={()=>setMeta({title:task.title,assignee_name:task.assignee_name||'',due_date:task.due_date||'',start_date:task.start_date||'',deliverable:task.deliverable||''})}>업무 정보 편집</button>}</div></header>
    <fieldset className="v-controls" disabled={busy}>
    {meta&&<form className="v-card v-form" onSubmit={e=>{e.preventDefault();write('',{...meta,due_date:meta.due_date||null,start_date:meta.start_date||null,completion_rule:'LEADER_APPROVAL'},'PATCH',
        !['title','assignee_name','due_date','deliverable'].every(k=>String(meta[k]||'')===String(task[k]||''))||task.completion_rule!=='LEADER_APPROVAL');}}>
      {[['title','업무명'],['assignee_name','담당 이름'],['start_date','시작일 (선택)'],['due_date','마감일'],['deliverable','결과물 (무엇을 내면 완료인지)']].map(([k,l])=><label key={k}>{l}<input required={k==='title'} type={['due_date','start_date'].includes(k)?'date':'text'} value={meta[k]} onChange={e=>setMeta({...meta,[k]:e.target.value})}/></label>)}
      <button className="primary-button">저장</button><button type="button" onClick={()=>setMeta(null)}>취소</button></form>}

    <StepBar task={task} leaderOwn={task.mine&&task.role==='leader'} actions={{
      check:<button className="primary-button small" onClick={()=>goTo('.task-checklist')}>체크하러 가기 ›</button>,
      file:<button className="primary-button small" onClick={()=>goTo('.task-results')}>결과물 올리러 가기 ›</button>,
      review:task.status==='PENDING_REVIEW'?(reviewing?<button className="primary-button small" onClick={()=>goTo('.task-review')}>승인하러 가기 ›</button>:null)
        :<button className="primary-button small" onClick={()=>goTo('.task-results')}>제출하러 가기 ›</button>,
    }}/>

    {legacyChecks&&<section className="v-card task-checklist" style={{marginBottom:18}}><div className="v-head"><h2>체크리스트 <small>이전 버전에서 만든 업무</small></h2><b>{task.progress.done} / {task.progress.total}</b></div><Meter value={task.progress.percent}/>
      {task.subtasks.map(s=><div key={s.subtask_id} className="v-check"><label><input type="checkbox" checked={!!s.done} onChange={e=>write('/subtasks/'+s.subtask_id,{done:e.target.checked},'PATCH')}/><span><b>{s.title}</b><small>{s.completion_criterion}</small></span></label><button onClick={()=>remove('/subtasks/'+s.subtask_id)}>삭제</button></div>)}</section>}

    <div className="task-row">
    <section className="v-card task-results"><h2>결과물 제출</h2>
      <p className="v-muted">{task.deliverable?`낼 것: ${task.deliverable}`:'파일이나 링크를 올리거나, 파일이 없는 업무면 완료 메모만 적어도 됩니다.'}</p>
      <label className="v-upload">파일 첨부 <small>최대 20MiB · 업무당 5개</small><input type="file" disabled={locked} accept=".pdf,.pptx,.docx,.hwp,.hwpx,.xlsx,.txt,.png,.jpg,.jpeg,.zip" onChange={e=>{upload(e.target.files[0]);e.target.value='';}}/></label>
      <form className="v-inline" onSubmit={e=>{e.preventDefault();write('/deliverables/link',{url:link});}}><input aria-label="결과물 링크" type="url" value={link} required placeholder="공유 링크 (https://…)" onChange={e=>setLink(e.target.value)}/><button>링크 추가</button></form>
      {task.deliverables.map(d=><div className="v-check" key={d.id}><a href={d.kind==='file'?'/api'+base+'/deliverables/'+d.id:d.url} rel="noreferrer" target={d.kind==='link'?'_blank':undefined}>{d.kind==='link'?'🔗 ':'📎 '}{d.original_name||d.url}</a><button onClick={()=>remove('/deliverables/'+d.id)}>삭제</button></div>)}
      {locked?<div className="submitted-box">{sent?.note&&<p><b>완료 메모</b> {sent.note}</p>}
          <p className="v-muted">{task.status==='COMPLETED'?'완료된 업무입니다. 결과물을 바꾸면 다시 제출해야 합니다.':'제출했습니다. 팀장이 확인하면 완료됩니다.'}</p></div>
        :<div className="submit-box"><label>완료 메모 <small>(선택 · 파일이 없는 업무는 필수)</small>
          <textarea maxLength={500} rows={2} value={note} onChange={e=>setNote(e.target.value)} placeholder="예: 교수님께 11/30 메일 보냄, 답장 오면 공유할게요"/></label>
          {task.status==='CHANGES_REQUESTED'&&task.change_reason&&<p className="change-reason">⚑ 팀장 의견: {task.change_reason}</p>}
          <button className="primary-button" disabled={!canSubmit} onClick={submit}>{submitLabel}</button>
          {!canSubmit&&<small className="submit-hint">{!checksOk?'체크리스트를 모두 체크해 주세요.':'파일·링크를 올리거나 완료 메모를 적으면 제출할 수 있어요.'}</small>}</div>}
    </section>
    <section className="v-card task-review"><h2>팀장 확인</h2>
      {reviewing?<div className="v-form">
          {sent?.note&&<p><b>완료 메모</b> {sent.note}</p>}
          <label className="review-comment">검토 의견 <small>(수정 요청 시 필수 · 무엇을 어떻게 고칠지 적어 주세요)</small><textarea rows={4} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} placeholder="예: 결론 부분에 근거 자료를 한 줄 더 넣어 주세요."/><span className="char-count">{reason.length}/500</span></label>
          <div className="action-line">{['approve','request_changes'].map(dec=><button key={dec} className={dec==='approve'?'primary-button':'secondary-button'} disabled={dec==='request_changes'&&!reason.trim()} onClick={()=>write('/review',{decision:dec,comment:reason,submission_id:sent.id},'POST',false)}>{dec==='approve'?'✓ 승인':'수정 요청'}</button>)}</div></div>
        :<p className="v-muted">{task.status==='COMPLETED'?'승인되어 완료된 업무입니다.':task.status==='PENDING_REVIEW'?'팀장이 확인하고 있어요.':task.status==='CHANGES_REQUESTED'?'위의 팀장 의견대로 고쳐서 다시 제출해 주세요.':task.mine&&task.role==='leader'?'팀장 본인 업무는 제출하면 바로 완료됩니다.':'제출하면 팀장이 여기서 승인합니다.'}</p>}
      <div className="review-slot">{task.status==='COMPLETED'?<Stamp pop sub={task.mine&&task.role==='leader'?'제출 완료':'팀장 승인'}>승인 완료</Stamp>:<span>{task.status==='PENDING_REVIEW'?'팀장 승인 도장 자리':'제출하면 팀장이 확인합니다'}</span>}</div></section>
    </div>

    <section className="v-card task-ai"><h2>AI 실행 가이드</h2><p className="v-muted">이 업무를 어떻게 시작하면 좋을지 다음 행동·검색 키워드·주의사항을 알려 줍니다.</p>
      {!askedBefore&&<label className="checkbox-line"><input type="checkbox" checked={consented} onChange={e=>{setConsented(e.target.checked);if(e.target.checked)rememberAiConsent();}}/> 프로젝트 목표·업무 정보에 개인정보가 없으며 Gemini 전송에 동의합니다. (다음부터는 묻지 않습니다)</label>}
      <div className="action-line"><button className="secondary-button" disabled={!consented} onClick={()=>action(async()=>{await post(base+'/guide',{force_refresh:!!guide?.guide,expected_revision:task.revision,consent_version:consent});})}>{guide?.guide?'가이드 다시 생성':'가이드 생성'}</button></div>
      {guide?.guide?<article className="v-guide"><h3>{guide.guide.task_type} 가이드</h3>{guide.stale&&<p className="info-notice">업무 또는 목표가 변경됐습니다. 가이드를 다시 생성해 주세요.</p>}
        <div className="guide-next"><b>다음 행동</b><p>{guide.guide.next_action}</p></div><p>{guide.guide.guide}</p>
        {!!guide.guide.search_keywords.length&&<div className="guide-keywords"><b>검색 키워드 복사</b><small role="status">{clipboardNotice}</small>{guide.guide.search_keywords.map(x=><button key={x} type="button" aria-pressed={copiedKeyword===x} className={'secondary-button small keyword-chip'+(copiedKeyword===x?' copied':'')}
          onClick={async()=>{if(await copyText(x)){setCopiedKeyword(x);setClipboardNotice(`복사됨: ‘${x}’ · 검색창에 붙여 넣으세요.`);}else{setCopiedKeyword(null);setClipboardNotice('이 브라우저에서는 복사가 막혀 있습니다. 검색어를 길게 눌러 직접 복사해 주세요.');}}}>{copiedKeyword===x?'✓ ':''}{x}</button>)}</div>}
        {!!guide.guide.cautions.length&&<details><summary>주의사항</summary><ul>{guide.guide.cautions.map((x,i)=><li key={i}>{x}</li>)}</ul></details>}</article>
        :<p className="v-muted">아직 가이드가 없습니다.</p>}</section>
    </fieldset></div>;
}
