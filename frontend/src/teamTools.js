// v8.2 helpers without React, so node tests can load them.
import {deadline} from './deadline.js';
import {taskProgress} from './board.js';

/** Team chat -> the same shape /api/parse returns, so the usual AI analysis flow can use it. */
export function chatToParsed(chat) {
  const messages = chat.messages.map((m, i) => ({id: `m${String(i + 1).padStart(4, '0')}`, speaker: m.speaker,
    content: m.content, timestamp: m.timestamp, line_number: i + 1}));
  const text = messages.map(m => `${m.speaker}: ${m.content}`).join('\n');
  return {filename: `${chat.project_name} 팀 채팅`, encoding: 'utf-8', uploaded_bytes: new TextEncoder().encode(text).length,
    messages, speakers: [...new Set(messages.map(m => m.speaker))].sort((a, b) => a.localeCompare(b, 'ko')),
    message_count: messages.length, ignored_lines: [], system_lines: [], room: chat.project_name,
    source: 'team_chat', project_id: chat.project_id};
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const day = iso => { const d = new Date(iso + 'T00:00:00Z'); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAY[d.getUTCDay()]})`; };
const pct = agg => { const p = taskProgress(agg); return p.percent == null ? '업무 없음' : `완료 ${p.done}/${p.total} (${p.percent}%)`; };

/** C4: progress summary to paste into the team's KakaoTalk room. */
export function shareText(data) {
  const open = data.tasks.filter(t => t.status !== 'COMPLETED');
  const lines = [`[팀플 진행 현황] ${data.name} · 계획 v${data.version} (${data.today} 기준)`,
    `전체 ${pct(data.progress)}`];
  const who = t => t.assignee_name || '담당 미정';
  const state = t => ({PENDING_REVIEW: ' · 검토 대기', CHANGES_REQUESTED: ' · 수정 중'})[t.status] || '';
  const late = open.filter(t => t.due_date && t.due_date < data.today);
  const week = open.filter(t => t.due_date && t.due_date >= data.today &&
    (Date.parse(t.due_date) - Date.parse(data.today)) / 86400000 <= 7).sort((a, b) => a.due_date.localeCompare(b.due_date));
  if (late.length) lines.push('', '■ 마감 지남', ...late.map(t => `- ${day(t.due_date)} ${t.title} · ${who(t)} · ${deadline(t.due_date, data.today).label}${state(t)}`));
  lines.push('', '■ 이번 주 마감', ...(week.length ? week.map(t => `- ${day(t.due_date)} ${t.title} · ${who(t)} · ${deadline(t.due_date, data.today).label}` +
    state(t)) : ['- 없음']));
  lines.push('', '■ 팀원별 진행', ...data.members.map(m => `- ${m.kakao_name || m.display_name}${m.role === 'leader' ? '(팀장)' : ''} ${pct(m.progress)}`));
  if (data.unmapped) lines.push('', `※ 담당자와 계정이 아직 연결되지 않은 업무 ${data.unmapped}개`);
  return lines.join('\n');
}
