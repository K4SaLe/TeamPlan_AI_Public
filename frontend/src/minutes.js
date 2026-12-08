// v9.2 meeting-minutes helpers without React, so node tests can load them.
import {maskNames} from './privacy.js';

const scrub = text => text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[이메일]')
  .replace(/01[016789][- .]?\d{3,4}[- .]?\d{4}/g, '[전화번호]');

/** Member i (dashboard order = account id order, same as the server) -> 참여자(i+1); both chat and account names. */
export function memberAliases(members) {
  const out = new Map();
  members.forEach((m, i) => {
    for (const name of [m.kakao_name, m.display_name]) if (name?.trim() && !out.has(name.trim())) out.set(name.trim(), '참여자' + (i + 1));
  });
  return out;
}

/** Second pass for AI summaries (no edit box there): any name of 2+ letters still in the text is replaced,
 *  even inside a longer word ("지우님이"). Over-masking is the safe side for privacy. */
export function maskLeftovers(text, aliases) {
  let out = text;
  for (const [name, alias] of [...aliases].filter(([n]) => n.length >= 2).sort((a, b) => b[0].length - a[0].length))
    out = out.split(name).join(alias);
  return out;
}

/** What is sent to the AI for a minutes summary: member names masked, e-mails and phone numbers scrubbed. */
export function maskMinute(minute, members) {
  const aliases = memberAliases(members);
  const mask = text => maskLeftovers(scrub(maskNames(text || '', aliases).text), aliases);
  return {title: mask(minute.title), attendees: mask(minute.attendees), notes: mask(minute.body)};
}

/** Minutes -> the /api/parse shape, so the usual analysis flow can extract tasks (like the team chat import).
 *  A line "이름: 내용" keeps its speaker; other lines are said by the writer. */
export function minutesToParsed(minute, project) {
  const lines = minute.body.split(/\r?\n/).map(l => l.replace(/^\s*[-*•·]\s*/, '').trim()).filter(Boolean);
  const stamp = minute.meeting_date ? `${minute.meeting_date}T09:00:00` : null;
  const messages = lines.map((line, i) => {
    const m = line.match(/^([^:：\s][^:：]{0,19})\s*[:：]\s*(.+)$/);
    return {id: `m${String(i + 1).padStart(4, '0')}`, speaker: m ? m[1].trim() : minute.author, content: m ? m[2].trim() : line,
      timestamp: stamp, line_number: i + 1};
  });
  const text = messages.map(m => `${m.speaker}: ${m.content}`).join('\n');
  return {filename: `${project.name} 회의록 · ${minute.title}`, encoding: 'utf-8', uploaded_bytes: new TextEncoder().encode(text).length,
    messages, speakers: [...new Set(messages.map(m => m.speaker))].sort((a, b) => a.localeCompare(b, 'ko')),
    message_count: messages.length, ignored_lines: [], system_lines: [], room: project.name,
    source: 'minutes', project_id: project.id};
}
