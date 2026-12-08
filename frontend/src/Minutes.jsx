import {useEffect,useState} from 'react';
import {api,post} from './api.js';
import {maskMinute,memberAliases,minutesToParsed} from './minutes.js';
import SectionTabs from './Tabs.jsx';
import {SummaryView,SendCheck} from './AiSummary.jsx';
import {aiConsented} from './aiConsent.js';

const blank=()=>({title:'',meeting_date:new Date(Date.now()+9*3600e3).toISOString().slice(0,10),attendees:'',body:''});

/** v9.2 회의록, v9.1 layout (guide 2-⑤): list on the left, the note or the editor on the right with the AI
 *  summary memo beside it. Members write and share minutes; the leader can ask AI for a summary or send the
 *  minutes to the usual analysis flow to pull out tasks (like the team chat). */
export default function Minutes({data,p,onAnalyze,initial,onTab}){
  const [list,setList]=useState(null),[open,setOpen]=useState(null),[draft,setDraft]=useState(null);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[sending,setSending]=useState(null);
  const base=`/projects/${p}/minutes`, leader=data.role==='leader';
  async function loadList(select){
    const r=await api(base);setList(r.minutes);
    const id=select===undefined?(open?.id??r.minutes[0]?.id):(select??r.minutes[0]?.id);
    setOpen(id?await api(`${base}/${id}`).catch(()=>null):null);
    if(!r.minutes.length)setDraft(d=>d||blank());   // nothing to read yet: start writing right away
  }
  useEffect(()=>{loadList(initial||undefined).catch(e=>setError(e.message));},[p]);
  async function act(fn){
    setBusy(true);setError('');
    try{await fn();}catch(e){setError(e.message);if(e.status===409)await loadList().catch(()=>{});}finally{setBusy(false);}
  }
  const save=e=>{e.preventDefault();act(async()=>{
    const body={title:draft.title,meeting_date:draft.meeting_date||null,attendees:draft.attendees,body:draft.body};
    const saved=draft.id?await api(`${base}/${draft.id}`,{method:'PATCH',body:JSON.stringify({...body,expected_revision:draft.revision})}):await post(base,body);
    setDraft(null);await loadList(saved.id);});};
  const remove=()=>window.confirm('이 회의록을 지울까요?')&&act(async()=>{await api(`${base}/${open.id}?expected_revision=${open.revision}`,{method:'DELETE'});setOpen(null);await loadList(null);});
  const masked=open&&sending?maskMinute(open,data.members):null;
  const summarize=m=>act(async()=>{const r=await post(`${base}/${open.id}/summary`,{consent_version:'v5-reviewed',expected_revision:open.revision,...m});setOpen(r);setSending(null);await loadList(r.id);});
  // v9.6: after the account agreed once, the summary goes straight out (still masked the same way)
  const startSummary=()=>aiConsented()?summarize(maskMinute(open,data.members)):setSending(true);
  return <div className="v-board v9-minutes">
    <header className="screen-head"><div><p className="v-crumb">{data.name} · 회의록 {list?list.length:'…'}개</p><h1 className="page-title">소통 · 회의록</h1><SectionTabs label="소통 화면" current="minutes" onPick={onTab} tabs={[['chat','팀 채팅'],['minutes','회의록']]}/></div></header>
    {error&&<p role="alert" className="error-notice">{error}</p>}
    <div className="minutes-layout">
      <nav className="paper minutes-index" aria-label="회의록 목록">
        <div className="dashboard-section-title"><h2>회의 목록 <small>{list?list.length:''}</small></h2></div>
        <button className="primary-button" disabled={busy} onClick={()=>{setSending(null);setDraft(blank());}}>+ 새 회의록</button>
        {!list&&<p className="v-muted" role="status">불러오는 중…</p>}
        {list&&!list.length&&<p className="empty-note">아직 회의록이 없습니다. 오른쪽에서 첫 회의를 적어 보세요.</p>}
        {list?.map(m=><button key={m.id} className={'index-card'+(open?.id===m.id&&!draft?' open':'')} onClick={()=>{setDraft(null);setSending(null);act(()=>loadList(m.id));}}>
          <b>{m.title}</b><small>{m.meeting_date||'날짜 미정'} · {m.author}{m.has_summary?' · AI 요약':''}</small></button>)}
      </nav>
      {draft?<section className="paper minutes-book"><form className="minutes-form" onSubmit={save}>
          <h2 className="card-title">{draft.id?'회의록 고치기':'새 회의록'}</h2>
          <label>제목<input required maxLength={100} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} placeholder="예: 3차 회의 · 중간 발표 준비"/></label>
          <div className="minutes-form-row"><label>회의 날짜<input type="date" value={draft.meeting_date||''} onChange={e=>setDraft({...draft,meeting_date:e.target.value})}/></label>
            <label>참석자<input maxLength={300} value={draft.attendees} onChange={e=>setDraft({...draft,attendees:e.target.value})} placeholder="쉼표로 구분"/></label></div>
          <label>내용<textarea required maxLength={20000} rows={14} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}
            placeholder={'한 줄에 하나씩 적으세요. "이름: 할 일" 형식으로 적으면 AI 분석에서 담당자를 알아보기 쉽습니다.\n예) 서준: 서버 버그 12월 6일까지'}/></label>
          <div className="action-line"><button className="primary-button" disabled={busy}>{draft.id?'고친 내용 저장':'회의록 저장'}</button>
            {list?.length>0&&<button type="button" className="secondary-button" onClick={()=>setDraft(null)}>취소</button>}</div>
        </form></section>
      :open?<div className="minutes-two">
        <article className="paper minutes-book minutes-page">
          <span className="date-tag">{open.meeting_date||'날짜 미정'}</span>
          <h2>{open.title}</h2>
          <p className="minutes-meta">작성 {open.author} · 고친 시각 {open.updated_at.slice(5,16).replace('T',' ')}{open.attendees?` · 참석 ${open.attendees}`:''}</p>
          <div className="minutes-body">{open.body}</div>
          {open.can_edit&&<div className="action-line"><button className="secondary-button small" disabled={busy} onClick={()=>{setSending(null);setDraft({...open});}}>고치기</button>
            <button className="secondary-button small" disabled={busy} onClick={remove}>지우기</button></div>}
        </article>
        <aside>
          <section className="postit yellow pinned sticky-memo minutes-summary" aria-label="회의록 AI 요약"><h2>AI 요약</h2>
            {open.summary?<><SummaryView value={open.summary}/>{open.summary_stale&&<p className="summary-stale">요약한 뒤 회의록이 바뀌었습니다. 다시 요약해 주세요.</p>}</>
              :<p>아직 요약이 없습니다. 회의록을 AI로 짧게 정리해 팀원 모두가 볼 수 있게 붙여 둘 수 있습니다.</p>}
            {(sending?<SendCheck busy={busy} onSend={()=>summarize(masked)} onCancel={()=>setSending(null)}
                note={`팀원 이름 ${memberAliases(data.members).size}개를 참여자N으로 바꾸고 이메일·전화번호를 지운 회의록을 Gemini로 보냅니다. 회의록에 다른 개인정보가 없는지 확인해 주세요.`}
                items={[{key:'t',label:'제목',text:masked.title},{key:'a',label:'참석자',text:masked.attendees||'-'},...masked.notes.split('\n').filter(Boolean).map((t,i)=>({key:i,label:i+1+'.',text:t}))]}/>
              :<div className="action-line"><button className="secondary-button small" disabled={busy} onClick={startSummary}>{open.summary?'✦ 다시 요약':'✦ AI 요약 만들기'}</button>
                {leader&&<button className="secondary-button small" disabled={busy} onClick={()=>onAnalyze(minutesToParsed(open,{id:p,name:data.name}))} title="AI 분석 → 검토 → 이 프로젝트에 업무 추가">✦ 이 회의록으로 업무 추가</button>}</div>)}
          </section>
        </aside>
      </div>
      :<section className="paper minutes-book minutes-empty"><h2 className="card-title">회의록을 골라 주세요</h2>
        <p className="v-muted">왼쪽 목록에서 회의록을 고르거나 새로 적을 수 있습니다.</p>
        <button className="primary-button" onClick={()=>setDraft(blank())}>+ 새 회의록 쓰기</button></section>}
    </div>
  </div>;
}
