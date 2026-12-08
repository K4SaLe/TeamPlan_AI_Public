export function withDraftKeys(tasks) {
  return tasks?.map(t => t.draftKey ? t : {...t,draftKey:crypto.randomUUID()}) ?? null;
}
export function recommendationInputs(tasks) {
  return tasks.map(t=>({client_task_id:t.draftKey,title:t.title,deliverable:t.deliverable||'',
    evidence_summary:t.approved_evidence_summary||''}));
}
export function reviewSignature(scope,summary,inputs) {
  return JSON.stringify([scope,summary,[...inputs].sort((a,b)=>a.client_task_id.localeCompare(b.client_task_id))]);
}
export const titleKey = value => value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
export function checkSelection(items,current) {
  const titles=new Set(current.map(s=>titleKey(s.title)));
  const add=[],errors={};
  for(const item of items){
    if(!item.selected||item.applied)continue;
    const title=item.title.trim(),criterion=item.completion_criterion.trim();
    const key=titleKey(title);
    if(!key||!criterion||title.length>180||criterion.length>500)errors[item.id]='세부 업무명(180자)과 완료 기준(500자)을 입력해 주세요.';
    else if(titles.has(key))errors[item.id]='같은 이름의 세부 업무가 이미 있습니다.';
    else if(current.length+add.length>=100)errors[item.id]='업무당 세부 업무는 최대 100개입니다.';
    else {add.push({title,completion_criterion:criterion});titles.add(key);}
  }
  return {add,errors};
}
// v9.5: every task is "결과물 제출 -> 팀장 승인" (LEADER_APPROVAL; without a checklist the server needs no checks)
export const planTasks = tasks => tasks.map(({draftKey,...task})=>({...task,completion_rule:'LEADER_APPROVAL'}));

/** v9.5: AI recommendations become tasks of their own, right after the task they came from, with the same
 *  owner and deadline; the AI's 완료 기준 becomes the new task's 결과물. Titles already in the draft are skipped. */
export function insertSuggestedTasks(prev, key, picked) {
  const at = prev.findIndex(t => t.draftKey === key);
  if (at < 0) return prev;
  const from = prev[at], taken = new Set(prev.map(t => titleKey(t.title || '')));
  const fresh = [];
  for (const x of picked) {
    const k = titleKey(x.title);
    if (!k || taken.has(k)) continue;
    taken.add(k);
    fresh.push({title: x.title.slice(0, 150), assignee_name: from.assignee_name, due_date: from.due_date,
      deliverable: (x.completion_criterion || '').slice(0, 200) || null, evidence_ids: from.evidence_ids || [],
      approved_evidence_summary: `AI 추천 · ‘${from.title}’에서 나눈 업무`.slice(0, 500), needs_review: false, review_question: null,
      change_note: null, reviewed: true, source: 'manual', subtasks: []});
  }
  return [...prev.slice(0, at + 1), ...fresh, ...prev.slice(at + 1)];
}
