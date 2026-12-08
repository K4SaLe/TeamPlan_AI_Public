import {useState} from 'react';
import {api, post} from './api.js';

const consent = 'v5-reviewed';

/** v8.2 (C1): fill the checklists of tasks that have none, with AI suggestions the leader picks. */
export default function BulkChecklist({p, tasks, summary, onDone}) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ideas, setIdeas] = useState(null);     // {taskId: [{title, completion_criterion, selected}]}
  const empty = tasks.filter(t => t.progress.total === 0 && !['COMPLETED', 'PENDING_REVIEW'].includes(t.status) && t.can_open);
  if (!empty.length && !ideas) return null;

  async function suggest() {
    setBusy('suggest'); setError('');
    try {
      const out = {};
      for (let i = 0; i < empty.length; i += 8) {   // the API takes up to 8 tasks per request
        const batch = empty.slice(i, i + 8);
        const r = await post('/assist/initial', {consent_version: consent, project_summary: summary || '',
          tasks: batch.map(t => ({client_task_id: String(t.id), title: t.title}))});
        for (const g of r.recommendations) out[g.client_task_id] = g.subtasks.map(s => ({...s, selected: true}));
      }
      setIdeas(out);
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }

  async function apply() {
    setBusy('apply'); setError('');
    try {
      for (const t of empty) {
        const picks = (ideas[String(t.id)] || []).filter(s => s.selected);
        if (!picks.length) continue;
        let rev = (await api(`/projects/${p}/tasks/${t.id}`)).revision;
        for (const s of picks) {
          await post(`/projects/${p}/tasks/${t.id}/subtasks`, {expected_revision: rev, title: s.title, completion_criterion: s.completion_criterion});
          rev += 1;
        }
      }
      setIdeas(null); onDone();
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }

  const toggle = (id, i) => setIdeas(prev => ({...prev, [id]: prev[id].map((s, n) => n === i ? {...s, selected: !s.selected} : s)}));
  const count = ideas ? Object.values(ideas).flat().filter(s => s.selected).length : 0;
  return <section className="v-card bulk-check">
    <div className="bulk-head"><div><h2>체크리스트가 없는 업무 {empty.length}개</h2>
      <p className="v-muted">세부 업무가 없으면 진행률이 "산정 전"으로 남습니다. AI 추천을 받아 고른 것만 한 번에 넣을 수 있습니다.</p></div>
      {!ideas && <div className="bulk-actions"><label className="checkbox-line"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}/>
        업무명·프로젝트 목표만 Gemini로 보냅니다(개인정보 없음 확인)</label>
        <button className="primary-button" disabled={!agreed || !!busy} onClick={suggest}>{busy === 'suggest' ? '추천 받는 중…' : '✦ AI로 체크리스트 채우기'}</button></div>}</div>
    {error && <p role="alert" className="error-notice">{error}</p>}
    {ideas && <>
      <div className="bulk-grid">{empty.map(t => <div className="bulk-task" key={t.id}><b>{t.title}</b><small>{t.assignee_name || '담당 미정'}</small>
        {(ideas[String(t.id)] || []).map((s, i) => <label key={i} className="checkbox-line"><input type="checkbox" checked={s.selected} onChange={() => toggle(String(t.id), i)}/>
          <span>{s.title}<small> · {s.completion_criterion}</small></span></label>)}</div>)}</div>
      <div className="action-line"><button className="primary-button" disabled={!count || !!busy} onClick={apply}>{busy === 'apply' ? '추가하는 중…' : `선택한 ${count}개 추가`}</button>
        <button className="secondary-button" disabled={!!busy} onClick={() => setIdeas(null)}>취소</button></div>
    </>}
  </section>;
}
