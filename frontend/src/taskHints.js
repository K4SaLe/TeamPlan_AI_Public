/** v8.1 (C2): why "검토 요청" is (not) available, in the user's terms. */
export function submitHint(task){
  if(task.status==='COMPLETED')return '팀장 승인으로 완료된 업무입니다.';
  if(task.status==='PENDING_REVIEW')return '팀장 검토를 기다리는 중입니다.';
  const need=[];
  if(!task.progress.total)need.push('세부 업무를 1개 이상 추가');
  else if(task.progress.percent!==100)need.push(`체크 ${task.progress.done}/${task.progress.total} → 모두 체크`);
  if(!task.deliverables.length)need.push('결과물(파일 또는 링크) 1개 이상');
  return need.length?'검토 요청 전에 필요: '+need.join(' · '):'모든 조건을 채웠습니다. 검토를 요청하세요.';
}

/** v9.5: steps to finish a task. Every task is "결과물(파일·링크 또는 완료 메모) 제출 -> 팀장 승인";
 *  an older task that still has a checklist shows its check step first. Each step: {key,label,detail,state}.
 *  Works on the task detail (deliverables/latest_submission) and on dashboard rows (deliverable_count). */
export function taskSteps(task) {
  const total = task.progress?.total || 0, done = task.progress?.done || 0;
  const files = task.deliverables ? task.deliverables.length : (task.deliverable_count || 0);
  const waiting = task.status === 'PENDING_REVIEW', approved = task.status === 'COMPLETED';
  const steps = [];
  if (total) steps.push({key: 'check', label: '세부 업무 체크', ok: done === total, detail: `${done}/${total}개 체크`});
  steps.push({key: 'file', label: '결과물 준비', ok: files > 0 || waiting || approved,
    detail: files ? `${files}개 올림` : waiting || approved ? '완료 메모로 제출' : '파일·링크 또는 완료 메모'});
  steps.push({key: 'review', label: '제출 → 팀장 승인', ok: approved,
    detail: approved ? '완료' : waiting ? '팀장이 확인 중' : task.status === 'CHANGES_REQUESTED' ? '고친 뒤 다시 제출' : '[제출] 누르기'});
  const current = approved ? -1 : steps.findIndex(s => !s.ok);
  return steps.map((s, i) => ({key: s.key, label: s.label, detail: s.detail,
    state: approved || (s.ok && i !== current) ? 'done' : i === current ? 'current' : 'todo'}));
}

/** v9.4 '내 할 일': one plain sentence saying what to do next on a task, and how urgent it is. */
export function nextAction(task) {
  if (task.status === 'COMPLETED') return {text: '완료됐어요', tone: 'done'};
  if (task.status === 'PENDING_REVIEW') return {text: '팀장 확인을 기다리는 중 (할 일 없음)', tone: 'wait'};
  if (task.status === 'CHANGES_REQUESTED') return {text: '팀장이 수정을 요청했어요 → 고친 뒤 다시 제출', tone: 'late'};
  const total = task.progress?.total || 0, done = task.progress?.done || 0;
  if (total && done < total) return {text: `체크 ${total - done}개 남음`, tone: 'todo'};
  const files = task.deliverables ? task.deliverables.length : (task.deliverable_count || 0);
  if (!files) return {text: '결과물(파일·링크)이나 완료 메모를 준비해 [제출]하세요', tone: 'todo'};
  return {text: '결과물을 올렸어요 → [제출] 버튼을 누르세요', tone: 'todo'};
}

/** v9.4 '내 할 일' order: 수정 요청, then 마감 지남, then by due date (undated last); finished tasks at the end. */
export function myTaskOrder(tasks, today) {
  const rank = t => t.status === 'COMPLETED' ? 4 : t.status === 'CHANGES_REQUESTED' ? 0
    : t.due_date && t.due_date < today ? 1 : t.status === 'PENDING_REVIEW' ? 3 : 2;
  return [...tasks].sort((a, b) => rank(a) - rank(b) || String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || a.id - b.id);
}
