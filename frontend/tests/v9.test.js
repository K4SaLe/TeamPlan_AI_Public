import test from 'node:test';
import assert from 'node:assert/strict';
import {PROJECT_MENU, projectScreens, DASHBOARD_VIEWS} from '../src/menu.js';

test('v9 menu follows the mockup order and leaves peer evaluation out', () => {
  assert.deepEqual(PROJECT_MENU.map(m => m[0]),
    ['dashboard', 'kanban', 'schedule', 'chat', 'files', 'roles']);   // v9.3: 9 -> 6 items
  assert.ok(!PROJECT_MENU.some(m => /평가|피드백|제출/.test(m[1])));
  assert.ok(projectScreens().includes('submit'), 'old #submit links open the kanban review view');
  for (const v of ['minutes', 'stats', 'team']) assert.ok(projectScreens().includes(v), v + ' opens from a tab or button');
  assert.ok(projectScreens().includes('team'));
  for (const v of DASHBOARD_VIEWS) assert.ok(projectScreens().includes(v));
  // screens still marked as planned are not openable
  for (const m of PROJECT_MENU.filter(m => m[3])) assert.ok(!projectScreens().includes(m[0]));
});

import {projectTodo, statusCounts, progressText, reminderText} from '../src/board.js';
const dash = {user_id: 1, role: 'leader', today: '2026-11-30', members: [{id: 1, role: 'leader', linked: true}, {id: 2, role: 'member', linked: false}],
  tasks: [
    {id: 1, title: 'A', owner_id: 1, status: 'IN_PROGRESS', due_date: '2026-12-01', completion_rule: 'CHECKLIST'},
    {id: 2, title: 'B', owner_id: 3, assignee_name: '하은', status: 'PENDING_REVIEW', due_date: '2026-12-05', completion_rule: 'LEADER_APPROVAL'},
    {id: 3, title: 'C', owner_id: 3, assignee_name: '서준', status: 'TODO', due_date: '2026-11-20', completion_rule: 'LEADER_APPROVAL'},
    {id: 4, title: 'D', owner_id: 1, status: 'COMPLETED', due_date: '2026-11-01', completion_rule: 'LEADER_APPROVAL'},
  ]};
test('project todo follows the home list rules', () => {
  const kinds = projectTodo(dash).map(x => x.kind);
  assert.deepEqual(kinds, ['review', 'soon', 'link', 'team_overdue']);
  assert.deepEqual(projectTodo({...dash, role: 'member'}).map(x => x.kind), ['soon']);
});
test('status counts, single tasks and the chat reminder', () => {
  const c = statusCounts(dash.tasks);
  assert.equal(c.PENDING_REVIEW, 1); assert.equal(c.COMPLETED, 1); assert.equal(c.UNMEASURED, 0);
  assert.equal(progressText({progress: {done: 0, total: 0}}), '단일 업무');
  assert.equal(progressText({progress: {done: 2, total: 3}}), '체크 2/3');
  assert.equal(reminderText(dash.tasks[2], '서준', dash.today), "[리마인드] 서준님, 'C' 마감(11/20, D+10)이 지났어요. 진행 상황을 이 채팅방에 공유해 주세요.");
});

import {monthGrid, shiftMonth} from '../src/board.js';
test('month grid starts on Sunday and pads the month', () => {
  const w = monthGrid('2026-11');           // 2026-11-01 is a Sunday
  assert.equal(w[0][0], '2026-11-01');
  assert.equal(w.flat().filter(Boolean).length, 30);
  assert.equal(w.flat().length % 7, 0);
  assert.equal(monthGrid('2026-12')[0][2], '2026-12-01');   // Tuesday
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

import {fileKind, sizeLabel} from '../src/board.js';
test('file drive folders and size labels', () => {
  assert.equal(fileKind({kind: 'link', url: 'https://x'}), 'link');
  assert.equal(fileKind({kind: 'file', original_name: '발표.PPTX'}), 'ppt');
  assert.equal(fileKind({kind: 'file', original_name: '보고서.hwp'}), 'doc');
  assert.equal(fileKind({kind: 'file', original_name: 'shot.jpeg'}), 'image');
  assert.equal(fileKind({kind: 'file', original_name: 'src.zip'}), 'etc');
  assert.equal(sizeLabel(2048), '2.0KB'); assert.equal(sizeLabel(null), '');
});

import {deadlineBuckets} from '../src/board.js';
test('deadline buckets count open tasks only', () => {
  const b = deadlineBuckets([...dash.tasks, {status: 'TODO', due_date: null}, {status: 'TODO', due_date: '2026-12-20'}, {status: 'TODO', due_date: '2026-12-10'}], dash.today);
  assert.deepEqual(b, {overdue: 1, week: 2, twoWeeks: 1, later: 1, undated: 1});
});

import {ganttRows} from '../src/board.js';
test('gantt rows clip to the month and skip tasks without a start date', () => {
  const rows = ganttRows([
    {id: 1, start_date: '2026-11-20', due_date: '2026-12-03'},
    {id: 2, start_date: '2026-10-25', due_date: '2026-11-02'},
    {id: 3, start_date: null, due_date: '2026-11-10'},
    {id: 4, start_date: '2026-11-05', due_date: null},
    {id: 5, start_date: '2026-12-05', due_date: '2026-12-09'},
  ], '2026-11');
  assert.deepEqual(rows.map(r => [r.task.id, r.from, r.to, r.cutStart, r.cutEnd]),
    [[2, 1, 2, true, false], [4, 5, 5, false, false], [1, 20, 30, false, true]]);
});

import {memberAliases, maskMinute, minutesToParsed} from '../src/minutes.js';
test('minutes are masked with member aliases in account order', () => {
  const members = [{id: 1, display_name: '도현', kakao_name: '도현'}, {id: 2, display_name: '서준이', kakao_name: '서준'}];
  assert.deepEqual([...memberAliases(members)], [['도현', '참여자1'], ['서준', '참여자2'], ['서준이', '참여자2']]);
  const out = maskMinute({title: '회의', attendees: '도현, 서준', body: '서준: 초안은 서준이가 맡음 (team@example.invalid)'}, members);
  assert.equal(out.attendees, '참여자1, 참여자2');
  assert.equal(out.notes, '참여자2: 초안은 참여자2가 맡음 ([이메일])');
});
test('minutes become analysis input with speakers from "이름:" lines', () => {
  const p = minutesToParsed({title: '3차', author: '도현', meeting_date: '2030-01-08', body: '- 서준: 서버 고치기\n발표 순서 정하기\n\n'}, {id: 7, name: '팀'});
  assert.deepEqual(p.messages.map(m => [m.speaker, m.content, m.timestamp]),
    [['서준', '서버 고치기', '2030-01-08T09:00:00'], ['도현', '발표 순서 정하기', '2030-01-08T09:00:00']]);
  assert.equal(p.source, 'minutes'); assert.equal(p.project_id, 7); assert.equal(p.message_count, 2);
});

import {maskLeftovers} from '../src/minutes.js';
test('second masking pass catches names the particle rule leaves', () => {
  const m = maskMinute({title: 't', attendees: '', body: '지우님이 대본 초안을 쓰기로 함'}, [{display_name: '도현'}, {display_name: '지우'}]);
  assert.equal(m.notes, '참여자2님이 대본 초안을 쓰기로 함');
  assert.equal(maskLeftovers('김지우와 지우', new Map([['지우', '참여자1'], ['김지우', '참여자2']])), '참여자2와 참여자1');
});

import {contribution, deadlineKeeping, cumulativeDone} from '../src/board.js';
test('look-back stats: contribution, deadline keeping, cumulative finished tasks', () => {
  const members = [{id: 1, progress: {done: 6, total: 8}}, {id: 2, progress: {done: 2, total: 3}}, {id: 3, progress: {done: 0, total: 0}}];
  const tasks = [
    {id: 1, owner_id: 1, status: 'COMPLETED', due_date: '2026-11-20', completed_at: '2026-11-19'},
    {id: 2, owner_id: 2, status: 'COMPLETED', due_date: '2026-11-20', completed_at: '2026-11-22'},
    {id: 3, owner_id: 2, status: 'IN_PROGRESS', due_date: '2026-11-25'},
    {id: 4, owner_id: 1, status: 'COMPLETED', due_date: null, completed_at: '2026-11-22'},
    {id: 5, owner_id: null, status: 'TODO', due_date: '2026-12-10'}];
  const c = contribution(members, tasks);
  // v9.5: shares count finished tasks (2 of 3 for member 1, 1 of 3 for member 2)
  assert.deepEqual(c.map(r => [r.member.id, r.share, r.done, r.total, r.finished]), [[1, 66.7, 2, 2, 2], [2, 33.3, 1, 2, 1], [3, 0, 0, 0, 0]]);
  const k = deadlineKeeping(tasks, '2026-11-30');
  assert.deepEqual([k.onTime, k.late, k.overdue, k.rate], [1, 1, 1, 50]);
  assert.deepEqual(k.lateBy, {2: 2});
  assert.deepEqual(cumulativeDone(tasks), [{day: '2026-11-19', count: 1}, {day: '2026-11-22', count: 3}]);
});

import {teamRoleHints} from '../src/board.js';
test('role hints go out under pseudonyms only', () => {
  const members = [{kakao_name: '하은', display_name: 'haeun', roles: ['디자인']}, {kakao_name: '태오', roles: ['발표']}, {kakao_name: '서준', roles: []}];
  const messages = [{speaker: '서준'}, {speaker: '하은'}];
  const transfer = [{speaker: '참여자1'}, {speaker: '참여자2'}];
  assert.deepEqual(teamRoleHints(members, messages, transfer), [{speaker: '참여자2', roles: ['디자인']}]);
});
