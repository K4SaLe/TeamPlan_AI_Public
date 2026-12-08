import { useEffect, useRef,useState } from 'react';
import {aiConsented} from './aiConsent.js';
import {SuggestConsent,SuggestResults,useSuggest} from './PersonSuggest.jsx';

function taskGroups(tasks) {
  const groups = new Map();
  tasks.forEach((task, index) => {
    const key = task.assignee_name?.trim() || '담당 미확정';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...task, originalIndex: index });
  });
  return [...groups.entries()].map(([name, items]) => ({ name, items }));
}

/** Assignee: pick from the people in the chat, or type a name ("직접 입력"). */
function AssigneeField({ value, people=[], onChange, compact=false }) {
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState(value || '');
  useEffect(() => setTyped(value || ''), [value]);
  const listed = !value || people.includes(value);
  const mode = custom || !listed ? '__custom' : (value || '');
  return <label className={compact?'compact-field':undefined}>{compact?null:'담당 후보'}
    <select aria-label="담당 후보" value={mode} onChange={e => {
      const v = e.target.value;
      if (v === '__custom') { setCustom(true); setTyped(value || ''); }
      else { setCustom(false); onChange(v || null); }
    }}>
      <option value="">미정 (담당자 불명확)</option>
      {people.map(p => <option key={p} value={p}>{p}</option>)}
      <option value="__custom">직접 입력…</option>
    </select>
    {mode === '__custom' && <input value={typed} placeholder="담당자 이름 직접 입력" style={{marginTop:6}} autoFocus={custom}
      onChange={e => setTyped(e.target.value)} onBlur={() => onChange(typed.trim() || null)}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>}
  </label>;
}

// v9.4: editing the field a question is about counts as checking it
const ANSWERS=new Set(['title','assignee_name','due_date','deliverable']);

function EvidenceList({ task, messagesById }) {
  const evidence = (task.evidence_ids || []).map(id => messagesById?.get(id)).filter(Boolean);
  return <div className="evidence-list">{evidence.length ? evidence.map(m =>
    <div className="evidence-row" key={m.id}><span className="mono">{m.id}</span><b>{m.speaker}</b><span>{m.content}</span></div>)
    : <p className="inline-hint">이 화면에 원문 메시지가 없어 근거 내용은 표시할 수 없습니다. 업무의 근거 ID는 유지됩니다.</p>}</div>;
}

export function TaskCard({ task, index, messagesById, invalid, editable=false, people=[], onChange, onRemove }) {
  const [expanded, setExpanded] = useState(false);
  const pending=!!(editable&&task.needs_review&&!task.reviewed);
  const [open,setOpen]=useState(false);   // v9.4: one line by default; details on demand
  const editor=useRef(null);
  useEffect(()=>{
    if(invalid?.key===task.draftKey&&invalid){
      setOpen(true);
      setTimeout(()=>editor.current?.querySelector('input,select,textarea')?.focus(),0);
    }
  },[invalid,task.draftKey]);
  const set = (field, value) => onChange?.({ ...task, [field]: value, ...(pending&&ANSWERS.has(field)?{reviewed:true}:{}) });
  if(!editable) return <article className="task-card">
    <div className="task-top"><span className="task-index">{task.due_date||'마감 미정'}</span>
      <span className={`status-badge ${task.needs_review ? 'warn' : 'ready'}`}>{task.needs_review ? '확인 필요' : '업무 후보'}</span></div>
    <h3>{task.title}</h3>
    <div className="task-meta"><div><span>담당</span><strong>{task.assignee_name || '미확정'}</strong></div>
      <div><span>마감</span><strong>{task.due_date || '미정'}</strong></div></div>
    {task.deliverable && <div className="deliverable">결과물 · {task.deliverable}</div>}
    {task.evidence_summary && <div className="deliverable">선정 근거 · {task.evidence_summary}</div>}
    {task.change_note && <div className="task-change">↻ {task.change_note}</div>}
    {task.review_question && <div className="task-review">⚑ {task.review_question}</div>}
    {!!task.evidence_ids?.length && <button className="evidence-toggle" onClick={()=>setExpanded(v=>!v)}>
      원문 근거 {task.evidence_ids.length}건 <span>{expanded ? '▲' : '▼'}</span></button>}
    {expanded && <EvidenceList task={task} messagesById={messagesById}/>}
  </article>;
  return <article className={'task-card compact-card'+(pending?' pending':'')} data-pending={pending?'true':undefined} ref={editor}>
    <div className="task-line">
      <button className="task-line-title" aria-expanded={open} onClick={()=>setOpen(v=>!v)} title="눌러서 자세히 편집">
        <span className="task-caret">{open?'▾':'▸'}</span><b>{task.title||'업무명 입력 필요'}</b>
        {task.deliverable&&<small>결과물 · {task.deliverable}</small>}</button>
      <AssigneeField compact value={task.assignee_name} people={people} onChange={v => set('assignee_name', v)}/>
      <input className="task-line-date" aria-label="마감일" type="date" value={task.due_date || ''} onChange={e=>set('due_date',e.target.value || null)}/>
    </div>
    {pending&&<div className="quick-confirm"><span>⚑ {task.review_question||'원문 근거를 확인해 주세요.'} <small>칸을 고치면 자동으로 확인 처리돼요.</small></span>
      <span className="action-line">
        {!!task.evidence_ids?.length&&<button className="secondary-button small" onClick={()=>setExpanded(v=>!v)}>원문 {task.evidence_ids.length}건 {expanded?'▲':'▼'}</button>}
        <button className="secondary-button small" onClick={()=>onChange?.({...task,reviewed:true})}>✓ 이대로 둘게요</button></span></div>}
    {pending&&expanded&&<EvidenceList task={task} messagesById={messagesById}/>}
    {task.change_note && <div className="task-change">↻ {task.change_note}</div>}
    {open&&<div className="task-editor">
      <label>업무명<input aria-label="업무명" value={task.title} onChange={e => set('title',e.target.value)} maxLength={150}/></label>
      <label>결과물 <small>(무엇을 내면 완료인지)</small><input value={task.deliverable || ''} onChange={e=>set('deliverable',e.target.value || null)} placeholder="예: 발표 자료 PPT, 회의 결과 메모"/></label>
      <label>업무 선정 근거<input maxLength={500} value={task.approved_evidence_summary||''} onChange={e=>set('approved_evidence_summary',e.target.value)}/></label>
      <div className="action-line">
        {!pending&&!!task.evidence_ids?.length&&<button className="secondary-button small" onClick={()=>setExpanded(v=>!v)}>원문 근거 {task.evidence_ids.length}건 {expanded?'▲':'▼'}</button>}
        {onRemove && <button className="danger-link" onClick={onRemove}>이 업무 삭제</button>}</div>
      {!pending&&expanded&&<EvidenceList task={task} messagesById={messagesById}/>}
    </div>}
  </article>;
}

export default function PeopleTasks({ tasks=[], messagesById, editable=false, people=[], onEdit, onRemove, onAdd, suggest, invalid, empty='업무가 없습니다.' }) {
  const isPending = t => editable && t.needs_review && !t.reviewed;
  const groups = taskGroups(tasks);
  const [opened, setOpened] = useState({});
  const [consent,setConsent]=useState(aiConsented);   // v9.6: on by default once the account agreed
  const ai=useSuggest(suggest?.summary);
  useEffect(()=>{if(invalid){const g=groups.find(x=>x.items.some(t=>t.draftKey===invalid.key));if(g)setOpened(prev=>({...prev,[g.name]:true}));}},[invalid]);
  return <div className="people-groups">
    {editable&&suggest&&tasks.length>0&&<SuggestConsent enabled={suggest.enabled} consent={consent} setConsent={setConsent} summary={suggest.summary} setGoal={suggest.setGoal} tasks={tasks}/>}
    {!groups.length&&<div className="no-messages">{empty}</div>}
    {groups.map((group, order) => {
      const open = opened[group.name] ?? true;
      const state = ai.byPerson[group.name];
      const canSuggest = editable && suggest?.enabled && consent && !state?.busy;
      const pendingHere = group.items.filter(isPending).length;
      return <section className="person-block" key={group.name}>
        <div className="person-header-row">
          <button className="person-header" onClick={() => setOpened(prev=>({ ...prev, [group.name]: !open }))} aria-expanded={open}>
            <span className="person-info"><strong>{group.name}</strong><small>업무 {group.items.length}개{pendingHere?` · ⚑ 확인 필요 ${pendingHere}건`:''}</small></span>
            <span className="person-arrow">{open ? '▲' : '▼'}</span>
          </button>
          {editable&&suggest&&<button className="secondary-button small ai-person-button" disabled={!canSuggest}
            title={!suggest.enabled?'로그인 후 사용할 수 있습니다':!consent?'위의 “AI 추천 쓰기”를 먼저 체크해 주세요':`${group.name} 님에게 더 나눌 업무를 추천받습니다`}
            onClick={()=>{setOpened(prev=>({...prev,[group.name]:true}));ai.run(group.name,group.items);}}>{state?.busy?'추천 중…':'✨ AI 추천'}</button>}
        </div>
        {open && <div className="person-tasks">
          {editable&&suggest&&<SuggestResults name={group.name} state={state} tasks={group.items} s={ai} apply={suggest.apply}/>}
          {group.items.map(t=><TaskCard key={t.draftKey||t.originalIndex} invalid={invalid} task={t} index={t.originalIndex} messagesById={messagesById}
            editable={editable} people={people} onChange={next=>onEdit?.(t.originalIndex,next)} onRemove={onRemove ? ()=>onRemove(t.originalIndex) : undefined}/>)}
        </div>}
      </section>;
    })}
    {editable&&onAdd&&<button className="secondary-button add-task-button" onClick={onAdd}>+ 업무 직접 추가</button>}
  </div>;
}
