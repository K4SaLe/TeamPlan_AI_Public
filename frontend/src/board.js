// v9 helpers for the project screens, without React so node tests can load them.
import {deadline} from './deadline.js';

export const STATUS_ORDER = ['UNMEASURED', 'TODO', 'IN_PROGRESS', 'PENDING_REVIEW', 'CHANGES_REQUESTED', 'COMPLETED'];

/** Tasks per status, in STATUS_ORDER. */
export function statusCounts(tasks) {
  const out = Object.fromEntries(STATUS_ORDER.map(s => [s, 0]));
  for (const t of tasks) out[t.status] = (out[t.status] || 0) + 1;
  return out;
}

const due = (t, today) => {
  if (!t.due_date || t.status === 'COMPLETED') return null;
  const days = (Date.parse(t.due_date) - Date.parse(today)) / 86400000;
  return !Number.isFinite(days) ? null : days < 0 ? 'overdue' : days <= 3 ? 'soon' : null;
};

/** '오늘 확인할 것' for one project, from its dashboard data: the same rules as the home list (v8.2 C3). */
export function projectTodo(data) {
  const out = [], add = (kind, priority, text, t) => out.push({kind, priority, text, task_id: t?.id ?? null, title: t?.title ?? null, due_date: t?.due_date ?? null});
  for (const t of data.tasks.filter(t => t.owner_id === data.user_id)) {
    const d = due(t, data.today);
    if (t.status === 'CHANGES_REQUESTED') add('changes', 1, '팀장이 수정을 요청했습니다', t);
    else if (d === 'overdue') add('overdue', 1, '마감이 지났습니다', t);
    else if (d === 'soon') add('soon', 2, '마감이 3일 안에 옵니다', t);
  }
  if (data.role === 'leader') {
    for (const t of data.tasks) {
      if (t.status === 'PENDING_REVIEW') add('review', 1, `${t.assignee_name || '담당자'}님이 검토를 요청했습니다`, t);
      else if (t.owner_id !== data.user_id && due(t, data.today) === 'overdue') add('team_overdue', 3, `${t.assignee_name || '담당 미정'} · 마감이 지났습니다`, t);
    }
    const waiting = data.members.filter(m => m.role !== 'leader' && m.linked === false);
    if (waiting.length) add('link', 2, `담당자 연결을 기다리는 팀원 ${waiting.length}명`);
  }
  return out.sort((a, b) => a.priority - b.priority || String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
}

export {deadline};

/** v9.5: progress counts finished tasks (결과물 제출 -> 팀장 승인), not checklist items.
 *  Takes an aggregate from the server ({active_tasks, final_completed_tasks}). */
export const taskProgress = p => {
  const total = p?.active_tasks || 0, done = p?.final_completed_tasks || 0;
  return {done, total, percent: total ? Math.round(100 * done / total) : null};
};
/** A task without a checklist is a single task: say so instead of "산정 전 0/0" (guide 4-④). */
export const progressText = t => t.progress.total ? `체크 ${t.progress.done}/${t.progress.total}` : '단일 업무';
/** Reminder posted to the team chat for an overdue task, from the dashboard's today list. */
export function reminderText(t, who, today) {
  const late = deadline(t.due_date, today).label.replace(' · 마감 초과', '');
  return `[리마인드] ${who}님, '${t.title}' 마감(${t.due_date.slice(5).replace('-', '/')}, ${late})이 지났어요. 진행 상황을 이 채팅방에 공유해 주세요.`;
}

/** Month calendar for 'YYYY-MM': weeks (Sunday first) of ISO dates, null outside the month. */
export function monthGrid(ym) {
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Array(first.getUTCDay()).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({length: cells.length / 7}, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
/** 자료실 folder for a deliverable: ppt | doc | image | link | etc. */
export function fileKind(d) {
  if (d.kind === 'link') return 'link';
  const ext = (String(d.original_name || '').match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (['ppt', 'pptx', 'key'].includes(ext)) return 'ppt';
  if (['pdf', 'doc', 'docx', 'hwp', 'hwpx', 'txt', 'xls', 'xlsx', 'md'].includes(ext)) return 'doc';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  return 'etc';
}
/** Byte count as a short Korean label. */
export function sizeLabel(n) {
  if (n == null) return '';
  return n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(1)}MB`;
}
/** 통계: open tasks by how far their deadline is. */
export function deadlineBuckets(tasks, today) {
  const out = {overdue: 0, week: 0, twoWeeks: 0, later: 0, undated: 0};
  for (const t of tasks) {
    if (t.status === 'COMPLETED') continue;
    if (!t.due_date) { out.undated++; continue; }
    const days = (Date.parse(t.due_date) - Date.parse(today)) / 86400000;
    if (days < 0) out.overdue++; else if (days <= 7) out.week++; else if (days <= 14) out.twoWeeks++; else out.later++;
  }
  return out;
}
/** v9.2 Gantt rows for 'YYYY-MM': tasks with a start date, bar clipped to the month (day numbers, 1-based).
 *  A task without a due date is drawn on its start day only. */
export function ganttRows(tasks, ym) {
  const [y, m] = ym.split('-').map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${ym}-01`, last = `${ym}-${String(days).padStart(2, '0')}`;
  return tasks.filter(t => t.start_date).map(t => ({task: t, start: t.start_date, end: t.due_date && t.due_date >= t.start_date ? t.due_date : t.start_date}))
    .filter(r => r.start <= last && r.end >= first)
    .sort((a, b) => a.start.localeCompare(b.start) || a.task.id - b.task.id)
    .map(r => ({...r, from: r.start < first ? 1 : Number(r.start.slice(8)), to: r.end > last ? days : Number(r.end.slice(8)),
      cutStart: r.start < first, cutEnd: r.end > last}));
}
/** 'YYYY-MM' moved by n months. */
export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** v9.1 통계 (look-back, guide 4-③): each member's share of checked items and finished tasks. */
export function contribution(members, tasks) {
  // v9.5: share of finished tasks (no checklist any more); done/total = finished / assigned tasks
  const mine = m => tasks.filter(t => t.owner_id === m.id);
  const finished = m => mine(m).filter(t => t.status === 'COMPLETED').length;
  const doneAll = members.reduce((n, m) => n + finished(m), 0);
  return members.map(m => ({member: m, done: finished(m), total: mine(m).length, share: doneAll ? Math.round(1000 * finished(m) / doneAll) / 10 : 0,
    finished: finished(m)}))
    .sort((a, b) => b.done - a.done || b.total - a.total);
}
/** Deadline keeping: finished on time / late (completed_at vs due date) and still-open overdue tasks, per owner too. */
export function deadlineKeeping(tasks, today) {
  const out = {onTime: 0, late: 0, overdue: 0, rate: null, lateBy: {}};
  for (const t of tasks) {
    if (!t.due_date) continue;
    let late = false;
    if (t.status === 'COMPLETED') {
      if (!t.completed_at) continue;
      late = t.completed_at > t.due_date;
      late ? out.late++ : out.onTime++;
    } else if (t.due_date < today) { out.overdue++; late = true; }
    if (late) out.lateBy[t.owner_id ?? 'none'] = (out.lateBy[t.owner_id ?? 'none'] || 0) + 1;
  }
  const finished = out.onTime + out.late;
  out.rate = finished ? Math.round(100 * out.onTime / finished) : null;
  return out;
}
/** Cumulative finished tasks per day (completed_at), oldest first. */
export function cumulativeDone(tasks) {
  const days = tasks.filter(t => t.status === 'COMPLETED' && t.completed_at).map(t => t.completed_at).sort();
  const out = [];
  for (const d of days) {
    if (out.length && out.at(-1).day === d) out.at(-1).count++;
    else out.push({day: d, count: (out.at(-1)?.count || 0) + 1});
  }
  return out;
}

/** v9.1 owner hints for the AI analysis: each member with role tags, under the pseudonym the analysis uses
 *  for that member's speaker name (messages[i] -> transfer[i]). Members who did not speak are left out. */
export function teamRoleHints(members, messages, transfer) {
  const alias = new Map(messages.map((m, i) => [m.speaker, transfer[i]?.speaker]));
  return members.filter(m => m.roles?.length)
    .map(m => ({speaker: alias.get(m.kakao_name) || alias.get(m.display_name), roles: m.roles.slice(0, 5)}))
    .filter(r => r.speaker && /^참여자\d{1,2}$/.test(r.speaker)).slice(0, 8);
}
