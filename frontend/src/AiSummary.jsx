import {useState} from 'react';
import {rememberAiConsent} from './aiConsent.js';

/** v9.2: one AI summary (team chat or meeting minutes) on a post-it. */
export function SummaryView({value}){
  if(!value)return null;
  const part=(title,list)=>list?.length>0&&<div className="summary-part"><b>{title}</b><ul>{list.map((x,i)=><li key={i}>{x}</li>)}</ul></div>;
  return <div className="summary-view"><p>{value.summary}</p>
    {part('정한 것',value.decisions)}{part('남은 질문',value.open_questions)}{part('다음 할 일',value.next_actions)}</div>;
}

/** Consent step before sending to Gemini: shows exactly what goes out (pseudonymised) and asks for the check.
 *  v9.6: shown only until the account has agreed once (aiConsent.js); callers skip it afterwards. */
export function SendCheck({items,note,busy,onSend,onCancel}){
  const [ok,setOk]=useState(false),[page,setPage]=useState(0);
  const per=10,pages=Math.max(1,Math.ceil(items.length/per));
  return <div className="send-check">
    <p className="send-note">{note}</p>
    <details><summary>보낼 내용 보기 ({items.length}개)</summary>
      <ul className="send-list">{items.slice(page*per,(page+1)*per).map(x=><li key={x.key}><b>{x.label}</b> {x.text}</li>)}</ul>
      {pages>1&&<div className="action-line"><button type="button" className="secondary-button small" disabled={page===0} onClick={()=>setPage(page-1)}>이전</button>
        <span>{page+1} / {pages}</span><button type="button" className="secondary-button small" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>다음</button></div>}</details>
    <label className="checkbox-line"><input type="checkbox" checked={ok} onChange={e=>setOk(e.target.checked)}/><span>이름이 가명(참여자N)으로 바뀐 것을 확인했고 Gemini 전송에 동의합니다. (다음부터는 묻지 않습니다)</span></label>
    <div className="action-line"><button className="primary-button small" disabled={!ok||busy} onClick={()=>{rememberAiConsent();onSend();}}>{busy?'요약하는 중…':'✦ AI로 요약'}</button>
      <button className="secondary-button small" disabled={busy} onClick={onCancel}>취소</button></div>
  </div>;
}
