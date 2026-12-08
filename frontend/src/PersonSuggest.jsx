// v9.4 (B) / v9.5: AI 업무 추천 per person. The button sits on each person's group in the review list;
// results open under that person, all picked, and one button adds them as new tasks (same owner and
// deadline as the task they came from). There are no checklists any more.
// Replaces the separate InitialSuggestions panel (same /assist/initial call, 8 tasks per request).
import {useState} from 'react';
import {post} from './api.js';
import {aiConsented,rememberAiConsent} from './aiConsent.js';
import {recommendationInputs,titleKey} from './suggestions.js';

const CONSENT='v5-reviewed';

/** State for every person's recommendations, kept by the review list. */
export function useSuggest(summary){
  const [byPerson,setByPerson]=useState({});   // name -> {busy, error, notice, items: {taskKey: [item]}}
  const patch=(name,change)=>setByPerson(prev=>({...prev,[name]:{...prev[name],...(typeof change==='function'?change(prev[name]||{}):change)}}));
  async function run(name,tasks){
    if(byPerson[name]?.busy||!tasks.length)return;
    patch(name,{busy:true,error:'',notice:'',items:{}});
    const inputs=recommendationInputs(tasks), found={};
    let failed='';
    for(let i=0;i<inputs.length;i+=8){
      try{
        const r=await post('/assist/initial',{tasks:inputs.slice(i,i+8),project_summary:summary||'',consent_version:CONSENT});
        for(const g of r.recommendations||[]){
          const task=tasks.find(t=>t.draftKey===g.client_task_id);
          if(!task)continue;
          const have=new Set(tasks.map(t=>titleKey(t.title||'')));
          found[g.client_task_id]=(g.subtasks||[]).filter(s=>!have.has(titleKey(s.title)))
            .map(s=>({...s,id:crypto.randomUUID(),selected:true,applied:false,source:r.source}));
        }
      }catch(e){failed=e.message;}
    }
    patch(name,{busy:false,items:found,error:failed&&`${failed} (받은 추천과 기존 초안은 그대로입니다)`});
  }
  const update=(name,key,id,change)=>patch(name,s=>({items:{...s.items,[key]:s.items[key].map(i=>i.id===id?{...i,...change}:i)}}));
  const setAll=(name,value)=>patch(name,s=>({items:Object.fromEntries(Object.entries(s.items).map(([k,list])=>[k,list.map(i=>i.applied?i:{...i,selected:value})]))}));
  function applyPicked(name,tasks,apply){
    const st=byPerson[name];if(!st)return;
    const errors={};let added=0;
    const next={...st.items};
    for(const [key,list] of Object.entries(st.items)){
      if(!tasks.some(t=>t.draftKey===key))continue;
      const picked=[];
      for(const i of list){
        if(!i.selected||i.applied)continue;
        const title=i.title.trim();
        if(!title||title.length>150){errors[i.id]='업무 이름을 1~150자로 적어 주세요.';continue;}
        picked.push({title,completion_criterion:(i.completion_criterion||'').trim()});
      }
      if(picked.length){apply(key,picked);added+=picked.length;}
      const ok=new Set(picked.map(x=>titleKey(x.title)));
      next[key]=list.map(i=>i.selected&&!i.applied&&ok.has(titleKey(i.title.trim()))?{...i,applied:true,selected:false}:i);
    }
    patch(name,{items:next,errors,error:Object.keys(errors).length?'일부 항목의 이름을 확인해 주세요.':'',
      notice:added?`업무 ${added}개를 ${name} 님 업무로 추가했어요.`:''});
  }
  const close=name=>setByPerson(prev=>{const n={...prev};delete n[name];return n;});
  return {byPerson,run,update,setAll,applyPicked,close};
}

/** Consent + optional goal, once above the list (replaces the old panel's three blocks). */
export function SuggestConsent({enabled,consent,setConsent,summary,setGoal,tasks}){
  const inputs=recommendationInputs(tasks), known=aiConsented();   // v9.6: the Gemini note only until agreed once
  return <div className="ai-consent">
    <label className="checkbox-line"><input type="checkbox" disabled={!enabled} checked={consent} onChange={e=>{setConsent(e.target.checked);if(e.target.checked)rememberAiConsent();}}/>
      <span><b>AI 추천 쓰기</b> · 이름 옆 [✨ AI 추천]을 누르면 그 사람 업무를 더 작게 나눠 추천해요.{!known&&' 업무명·결과물·선정 근거가 Gemini로 전송되니 개인정보·기밀이 없는지 확인해 주세요. (처음 한 번만 묻습니다)'}</span></label>
    {!enabled&&<small className="v-muted">로그인하면 사람별 [AI 추천]을 쓸 수 있습니다.</small>}
    <details><summary>추천 참고 목표 · 보낼 내용 보기</summary>
      <label className="v-inline">추천에 참고할 목표 (선택)<input maxLength={1000} value={summary||''} onChange={e=>setGoal(e.target.value)} placeholder="예: 발표 점수 잘 받기"/></label>
      <div className="transfer-preview">{inputs.map(t=><div key={t.client_task_id}><b>{t.title}</b><span>결과물 · {t.deliverable||'미정'}</span><span>근거 · {t.evidence_summary||'없음'}</span></div>)}</div>
    </details>
  </div>;
}

/** One person's results under their group. */
export function SuggestResults({name,state,tasks,s,apply}){
  const [editing,setEditing]=useState(null);
  if(!state)return null;
  if(state.busy)return <div className="person-suggest"><p className="v-muted" role="status">AI가 {name} 님에게 나눌 업무를 추천하는 중…</p></div>;
  const entries=Object.entries(state.items||{}).filter(([key])=>tasks.some(t=>t.draftKey===key));
  const picked=entries.reduce((n,[,list])=>n+list.filter(i=>i.selected&&!i.applied).length,0);
  const any=entries.some(([,list])=>list.length);
  return <div className="person-suggest">
    <div className="person-suggest-head"><b>AI 추천 업무 · {name}</b>
      <span className="action-line">{any&&<><button className="secondary-button small" onClick={()=>s.setAll(name,true)}>모두 선택</button>
        <button className="secondary-button small" onClick={()=>s.setAll(name,false)}>모두 해제</button></>}
        <button className="secondary-button small" onClick={()=>s.close(name)}>닫기</button></span></div>
    {state.error&&<p role="alert" className="error-notice">{state.error}</p>}
    {state.notice&&<p role="status" className="info-notice">✓ {state.notice}</p>}
    {!any&&!state.error&&<p className="v-muted">새로 추천할 업무가 없습니다.</p>}
    {entries.map(([key,list])=>{const task=tasks.find(t=>t.draftKey===key);return list.length?<div key={key} className="suggest-task">
      <h4>‘{task.title}’에서 나눈 업무</h4>
      {list.map(i=><div key={i.id} className={'suggest-line'+(i.applied?' applied':'')}>
        {editing===i.id?<div className="suggest-edit">
            <input aria-label="업무 이름" maxLength={150} value={i.title} onChange={e=>s.update(name,key,i.id,{title:e.target.value})}/>
            <input aria-label="결과물" maxLength={200} value={i.completion_criterion} onChange={e=>s.update(name,key,i.id,{completion_criterion:e.target.value})}/>
            <button className="secondary-button small" onClick={()=>setEditing(null)}>완료</button></div>
        :<label className="checkbox-line"><input type="checkbox" disabled={i.applied} checked={i.applied||i.selected} onChange={e=>s.update(name,key,i.id,{selected:e.target.checked})}/>
            <span><b>{i.title}</b><small>{i.applied?'업무로 추가됨':i.completion_criterion?'결과물 · '+i.completion_criterion:''}</small></span></label>}
        {!i.applied&&editing!==i.id&&<button className="link-button" onClick={()=>setEditing(i.id)}>편집</button>}
        {state.errors?.[i.id]&&<small role="alert" className="error-notice">{state.errors[i.id]}</small>}
      </div>)}</div>:null;})}
    {any&&<button className="primary-button" disabled={!picked} onClick={()=>s.applyPicked(name,tasks,apply)}>선택한 {picked}개를 {name} 님 업무로 추가</button>}
  </div>;
}
