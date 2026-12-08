import {useEffect,useRef,useState} from 'react';
import {post} from './api.js';
import {Meter} from './ProjectDashboard.jsx';
import {checkSelection,recommendationInputs,reviewSignature,titleKey} from './suggestions.js';

export default function InitialSuggestions({tasks,apply,disabled,scope,projectGoal,setGoal}){
  const summary=projectGoal||'';
  const [consent,setConsent]=useState('');
  const [busy,setBusy]=useState(false),[groups,setGroups]=useState({}),[batch,setBatch]=useState(null);
  const [notice,setNotice]=useState(''),[errors,setErrors]=useState({});
  const inputs=recommendationInputs(tasks);
  const signature=reviewSignature(scope,summary,inputs);
  const latest=useRef(signature),run=useRef(null),applying=useRef(false);
  latest.current=signature;
  useEffect(()=>{setConsent('');if(run.current&&run.current.signature!==signature)run.current.stale=true;},[signature]);
  useEffect(()=>()=>{run.current=null;},[]);
  const validGroups=Object.values(groups).filter(g=>g.signature===signature);
  const stale=Object.keys(groups).length>0 && !validGroups.length;
  const taskByKey=new Map(tasks.map(t=>[t.draftKey,t]));
  const people=new Set(tasks.map(t=>t.assignee_name).filter(Boolean)).size;
  const reflected=validGroups.reduce((total,g)=>total+g.items.filter(i=>i.applied&&taskByKey.get(g.id)?.subtasks?.some(s=>titleKey(s.title)===titleKey(i.title))).length,0);
  async function generate(failedOnly=false){
    if(run.current||disabled||consent!==signature)return;
    const targets=failedOnly?inputs.filter(t=>batch.failedKeys.includes(t.client_task_id)):inputs;
    if(!targets.length)return;
    const token={signature,stale:false};run.current=token;
    setBusy(true);setNotice('');
    const total=Math.ceil(targets.length/8),failedKeys=[];
    let success=0;
    setBatch({total,success,failed:0,done:0,failedKeys,signature});
    try{
      for(let start=0;start<targets.length;start+=8){
        const chunk=targets.slice(start,start+8);
        if(run.current!==token||token.stale||latest.current!==signature)break;
        let result,error;
        try{
          result=await post('/assist/initial',{tasks:chunk,project_summary:summary,consent_version:'v5-reviewed'});
          if(!Array.isArray(result.recommendations)||chunk.some(t=>result.recommendations.filter(g=>g.client_task_id===t.client_task_id).length!==1))throw Error('추천 대상이 응답과 일치하지 않습니다.');
        }catch(e){error=e;failedKeys.push(...chunk.map(t=>t.client_task_id));}
        if(run.current!==token||token.stale||latest.current!==signature)break;
        if(error)setNotice(error.message);
        else{
          success++;
          const newGroups=result.recommendations.filter(g=>chunk.some(t=>t.client_task_id===g.client_task_id));
          setGroups(prev=>{
            const next={...prev};
            for(const g of newGroups){
              const id=g.client_task_id;
              const old=next[id]?.signature===signature?next[id].items:[];
              const taken=new Set((taskByKey.get(id)?.subtasks||[]).map(s=>titleKey(s.title)));
              for(const i of old)taken.add(i.original);
              const items=[...old];
              for(const sub of g.subtasks){
                const key=titleKey(sub.title);
                if(items.some(i=>i.original===key))continue;
                items.push({...sub,id:crypto.randomUUID(),original:key,source:result.source,selected:!taken.has(key)});
                taken.add(key);
              }
              next[id]={id,items,signature};
            }
            return next;
          });
        }
        setBatch({total,success,failed:start/8+1-success,done:start/8+1,failedKeys:[...failedKeys],signature});
      }
    }finally{
      if(run.current===token){
        setBusy(false);run.current=null;
        if(token.stale||latest.current!==signature)setNotice('추천 도중 입력이 바뀌었습니다. 전송 내용을 확인하고 다시 실행해 주세요.');
      }
    }
  }
  function update(groupId,change){
    setGroups(prev=>({...prev,[groupId]:{...prev[groupId],items:prev[groupId].items.map(change)}}));
  }
  function reflect(group){
    if(applying.current||latest.current!==group.signature)return;
    const {add,errors:issues}=checkSelection(group.items,taskByKey.get(group.id).subtasks||[]);
    setErrors(issues);
    if(Object.keys(issues).length||!add.length)return;
    applying.current=true;
    apply(group.id,add,group.signature,summary);
    const selectedIds=new Set(group.items.filter(i=>i.selected&&!i.applied).map(i=>i.id));
    update(group.id,i=>selectedIds.has(i.id)?{...i,applied:true,selected:false}:i);
  }
  useEffect(()=>{applying.current=false;},[tasks]);
  if(!tasks.length)return null;
  return <section className="suggest-panel" aria-labelledby="suggest-title">
    <header className="v-head"><div><h3 id="suggest-title">AI 세부 업무 초기 추천</h3><p>선택해 반영한 항목만 초안에 보존됩니다.</p></div></header>
    <div className="v-counts mini-kpis"><div><b>{tasks.length}</b><small>대상 업무</small></div><div><b>{people}</b><small>담당 후보</small></div><div><b>{reflected}</b><small>초안에 반영</small></div></div>
    <label className="v-inline">추천에 참고할 목표<input maxLength={1000} value={summary} onChange={e=>setGoal(e.target.value)}/></label>
    <details className="transfer-preview"><summary>외부로 전송할 내용 검토 · {inputs.length}개 업무</summary>
      <p>목표 · {summary||'입력하지 않음'}</p>
      {inputs.map(t=><div key={t.client_task_id}><b>{t.title}</b><span>결과물 · {t.deliverable||'미정'}</span><span>근거 · {t.evidence_summary||'없음'}</span></div>)}</details>
    <label className="checkbox-line"><input type="checkbox" checked={consent===signature} onChange={e=>setConsent(e.target.checked?signature:'')}/>전송 내용을 검토했고 개인정보·기밀을 제거했습니다.</label>
    <div className="action-line">
      <button className="primary-button" disabled={disabled||busy||consent!==signature} onClick={()=>generate()}>{busy?'추천 중…':validGroups.length?'새 추천 추가':'추천 받기'}</button>
      {busy&&<button className="secondary-button" onClick={()=>{run.current=null;setBusy(false);setNotice('남은 배치를 중단했습니다. 이미 전송된 배치는 처리될 수 있습니다.');}}>남은 추천 중단</button>}
      {batch?.signature===signature&&!!batch.failed && !busy&&<button className="secondary-button" disabled={consent!==signature||disabled} onClick={()=>generate(true)}>실패한 배치 다시 요청</button>}
    </div>
    {(disabled||consent!==signature)&&<small className="v-muted">{disabled?'로그인 후 추천할 수 있습니다.':'전송할 내용을 확인하고 동의해 주세요.'}</small>}
    {batch?.signature===signature&&<div role="status" className="batch-status"><b>{batch.done}/{batch.total} 배치 처리</b><span>성공 {batch.success} · 실패 {batch.failed}</span><Meter value={Math.round(batch.done/batch.total*100)}/></div>}
    {notice&&<p role="alert" className="error-notice">{notice} 기존 초안과 성공한 추천은 유지됩니다.</p>}
    {stale&&<p className="info-notice" role="status">전송 대상이 바뀌어 이전 추천의 반영이 중지됐습니다. 새 추천을 요청해 주세요.</p>}
    <div className="suggest-results">{validGroups.map(g=>{
      const task=taskByKey.get(g.id);if(!task)return null;
      const existing=new Set((task.subtasks||[]).map(s=>titleKey(s.title)));
      const available=i=>!i.applied&&!existing.has(titleKey(i.title));
      const picked=g.items.filter(i=>available(i)&&i.selected).length;
      return <details open={validGroups[0]?.id===g.id||undefined} className="suggest-group" key={g.id}>
        <summary><b>{task.title}</b><span>{task.assignee_name||'담당 미정'} · {task.due_date||'마감 미정'} · 추천 {g.items.length}개</span></summary>
        {task.approved_evidence_summary&&<details className="suggest-evidence"><summary>업무 선정 근거</summary><p>{task.approved_evidence_summary}</p></details>}
        <div className="action-line"><button className="secondary-button small" onClick={()=>update(g.id,i=>({...i,selected:available(i)}))}>모두 선택</button><button className="secondary-button small" onClick={()=>update(g.id,i=>({...i,selected:false}))}>선택 해제</button></div>
        {g.items.map(i=><article key={i.id} className="suggest-item">
          <label className="checkbox-line"><input type="checkbox" checked={available(i)&&i.selected} disabled={!available(i)} onChange={e=>update(g.id,x=>x.id===i.id?{...x,selected:e.target.checked}:x)}/><b>{i.title}</b></label>
          <small>{i.applied?(existing.has(titleKey(i.title))?'초안에 반영됨':'반영 이력 · 현재 초안에서 변경됨'):!available(i)?'같은 이름이 초안에 있음':i.source==='cache'?'저장된 추천':'새 추천'}</small>
          <p><strong>완료 기준</strong> {i.completion_criterion}</p>
          {!i.applied && <details><summary>추천 편집</summary><label>추천 세부 업무명<input maxLength={180} value={i.title} onChange={e=>update(g.id,x=>x.id===i.id?{...x,title:e.target.value,selected:true}:x)}/></label>
            <label>추천 완료 기준<textarea maxLength={500} value={i.completion_criterion} onChange={e=>update(g.id,x=>x.id===i.id?{...x,completion_criterion:e.target.value}:x)}/></label></details>}
          {errors[i.id]&&<small role="alert" className="error-notice">{errors[i.id]}</small>}
        </article>)}
        <button className="primary-button" disabled={!picked||busy} onClick={()=>reflect({...g,items:g.items.map(i=>({...i,selected:i.selected&&available(i)}))})}>선택 {picked}개 초안에 반영</button>
      </details>;
    })}</div>
  </section>;
}
