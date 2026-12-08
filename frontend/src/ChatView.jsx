import {useCallback, useEffect, useRef, useState} from 'react';
import {api, post} from './api.js';
import {prepareTransfer, speakerAliases} from './privacy.js';
import {maskLeftovers} from './minutes.js';
import SectionTabs from './Tabs.jsx';
import {SummaryView, SendCheck} from './AiSummary.jsx';
import {aiConsented} from './aiConsent.js';

const POLL_MS = 5000;
const SUMMARY_LIMIT = 200;   // the most recent messages sent for a summary (server takes up to 300)

/** v8.2 team chat: members only, polls every 5 s while open, leader can send it to AI analysis.
 *  v9.5.1: every member can make the AI summary (it is shared with the whole team).
 *  v9.6: one wider AI panel holds both AI actions; the 'conversation facts' card is gone. */
export default function ChatView({p, onBack, onAnalyze, onTab}) {
  const [chat, setChat] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const last = useRef(0), list = useRef(null), stick = useRef(true), sendingNow = useRef(false), round = useRef(0);
  const [summary, setSummary] = useState(null), [sending, setSending] = useState(null), [summaryBusy, setSummaryBusy] = useState(false);
  const [askAnalyze, setAskAnalyze] = useState(false);
  const loadSummary = useCallback(() => api(`/projects/${p}/chat/summary`).then(setSummary).catch(() => setSummary({summary: null})), [p]);
  useEffect(() => { loadSummary(); }, [loadSummary]);

  // v9.5.1: loads can overlap (React dev mode runs the first effect twice, polling meets a send), so a load
  // that started before a reset is dropped and messages are merged by id: each message shows exactly once.
  const load = useCallback(async () => {
    const mine = round.current;
    const r = await api(`/projects/${p}/chat?after=${last.current}&limit=500`);
    if (mine !== round.current) return;
    if (r.messages.length) last.current = Math.max(last.current, r.messages.at(-1).id);
    setChat(prev => {
      if (!prev) return r;
      const seen = new Set(prev.messages.map(m => m.id));
      return {...r, messages: [...prev.messages, ...r.messages.filter(m => !seen.has(m.id))]};
    });
    setError('');
  }, [p]);

  useEffect(() => {
    round.current += 1; last.current = 0; setChat(null);
    load().catch(e => setError(e.message));
    const timer = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {   // keep the newest message in view unless the user scrolled up to read
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat?.messages.length]);

  async function send(e) {
    e.preventDefault();
    if (!text.trim() || busy || sendingNow.current) return;   // a second Enter in the same moment (IME) sends nothing
    sendingNow.current = true; setBusy(true);
    const content = text; setText('');
    try { await post(`/projects/${p}/chat`, {content}); stick.current = true; await load(); }
    catch (err) { setError(err.message); setText(t => t || content); }
    finally { sendingNow.current = false; setBusy(false); }
  }

  async function analyze() {
    const all = await api(`/projects/${p}/chat?after=0&limit=3000`);
    if (!all.messages.length) { setError('분석할 대화가 없습니다.'); return; }
    onAnalyze(all);
  }

  // v9.2: same pseudonymising as the chat analysis (speakers and names in text -> 참여자N, e-mail/phone scrubbed),
  // plus a second pass for names the particle rule misses ("지우님이"), since this step has no edit box.
  function startSummary() {
    const recent = chat.messages.slice(-SUMMARY_LIMIT).map(m => ({id: m.id, speaker: m.speaker, content: m.content, timestamp: m.timestamp}));
    const aliases = speakerAliases(recent);
    const messages = prepareTransfer(recent).map(m => ({...m, content: maskLeftovers(m.content, aliases)}));
    if (aiConsented()) sendSummary(messages);   // v9.6: consent was given once already, so no second check here
    else setSending(messages);
  }
  async function sendSummary(messages) {
    setSummaryBusy(true); setError('');
    try { setSummary(await post(`/projects/${p}/chat/summary`, {consent_version: 'v5-reviewed', messages})); setSending(null); }
    catch (err) { setError(err.message); }
    finally { setSummaryBusy(false); }
  }
  const leader = chat?.role === 'leader';
  return <div className="v-board chat-board v9-chat">
    <header className="screen-head"><div><p className="v-crumb">{chat?.project_name || '불러오는 중…'}</p><h1 className="page-title">소통 · 회의록</h1><SectionTabs label="소통 화면" current="chat" onPick={onTab} tabs={[['chat','팀 채팅'],['minutes','회의록']]}/></div></header>
    {error && <p role="alert" className="error-notice">{error}</p>}
    <div className="chat-layout">
    <section className="v-card chat-card">
      <div className="chat-list" ref={list} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {chat && !chat.messages.length && <p className="v-muted chat-empty">아직 메시지가 없습니다. 첫 메시지를 남겨 보세요.</p>}
        {chat?.messages.map(m => <div key={m.id} className={'chat-msg' + (m.mine ? ' mine' : '')}>
          {!m.mine && <span className="who-dot" aria-hidden="true">{m.speaker.slice(0, 1)}</span>}
          <div className="chat-bubble">{!m.mine && <b>{m.speaker}</b>}<p>{m.content}</p><small>{m.timestamp.slice(5, 16).replace('T', ' ')}</small></div></div>)}
      </div>
      <form className="chat-input" onSubmit={send}>
        <textarea value={text} maxLength={1000} placeholder="메시지 입력 (Enter 보내기, Shift+Enter 줄바꿈)" onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e); }}/>
        <button className="primary-button" disabled={busy || !text.trim()}>보내기</button>
      </form>
    </section>
    <aside className="chat-side">
      <section className="postit yellow chat-summary" aria-label="AI 요약">
        <div className="chat-summary-head"><h2>AI 요약</h2>
          {summary?.summary && <small className="summary-meta">메시지 {summary.message_count}개 기준 · {summary.created_at.slice(5, 16).replace('T', ' ')}{summary.newer ? ` · 이후 새 메시지 ${summary.newer}개` : ''}</small>}</div>
        <div className="chat-summary-body">{summary?.summary ? <SummaryView value={summary.summary}/>
          : <p>{summary ? '아직 요약이 없습니다. 최근 대화를 짧게 정리해 팀 모두에게 보여 줍니다.' : '요약을 불러오는 중…'}</p>}</div>
        {chat && sending && <SendCheck items={sending.map(m => ({key: m.id, label: m.speaker, text: m.content}))} busy={summaryBusy} onSend={() => sendSummary(sending)} onCancel={() => setSending(null)}
              note={`최근 메시지 ${sending.length}개를 가명으로 바꿔 Gemini로 보냅니다. 요약은 실명으로 되돌려 팀원 모두에게 보입니다.`}/>}
        {chat && !sending && !askAnalyze && <div className="chat-ai-actions">
          <button className="secondary-button small" disabled={!chat.messages.length || summaryBusy} onClick={startSummary}>{summaryBusy ? '요약하는 중…' : summary?.summary ? '✦ 다시 요약' : '✦ AI 요약 만들기'}</button>
          {leader && <button className="secondary-button small" disabled={!chat.messages.length} onClick={() => setAskAnalyze(true)}>✦ 이 대화로 업무 추가</button>}</div>}
        {askAnalyze && <div className="analyze-ask" role="dialog" aria-label="이 대화로 업무 추가">
          <b>‘{chat?.project_name}’에 업무를 더합니다</b>
          <ol><li>가져온 대화 확인</li><li>AI 분석</li><li>검토 후 이 프로젝트에 추가</li></ol>
          <small>새 프로젝트를 만들지 않습니다. 이미 있는 업무는 검토 단계에서 빼면 됩니다.</small>
          <div className="action-line"><button className="primary-button small" onClick={() => analyze().catch(e => setError(e.message))}>시작하기</button>
            <button className="secondary-button small" onClick={() => setAskAnalyze(false)}>취소</button></div></div>}
      </section>
    </aside>
    </div>
  </div>;
}
