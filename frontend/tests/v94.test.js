import test from 'node:test';
import assert from 'node:assert/strict';
import {taskSteps, nextAction, myTaskOrder} from '../src/taskHints.js';

const row = (over = {}) => ({id: 1, status: 'TODO', completion_rule: 'LEADER_APPROVAL', progress: {done: 0, total: 3}, deliverable_count: 0, ...over});

test('v9.5 steps: 결과물 준비 -> 제출·팀장 승인 (a legacy checklist adds its step first)', () => {
  assert.deepEqual(taskSteps(row({progress: {done: 0, total: 0}})).map(s => s.key), ['file', 'review']);
  assert.deepEqual(taskSteps(row()).map(s => s.key), ['check', 'file', 'review']);
});

test('the first unfinished step is current', () => {
  const plain = over => row({progress: {done: 0, total: 0}, ...over});
  assert.deepEqual(taskSteps(plain()).map(s => s.state), ['current', 'todo']);
  assert.deepEqual(taskSteps(plain({status: 'IN_PROGRESS', deliverable_count: 1})).map(s => s.state), ['done', 'current']);
  assert.equal(taskSteps(plain({status: 'PENDING_REVIEW'}))[1].detail, '팀장이 확인 중');
  assert.equal(taskSteps(plain({status: 'PENDING_REVIEW'}))[0].state, 'done', 'a note-only submission counts as prepared');
  assert.deepEqual(taskSteps(plain({status: 'COMPLETED'})).map(s => s.state), ['done', 'done']);
  assert.equal(taskSteps({...plain(), deliverables: [{id: 1}]})[0].state, 'done');
  assert.equal(taskSteps(plain({status: 'CHANGES_REQUESTED', deliverable_count: 1}))[1].detail, '고친 뒤 다시 제출');
});

test('next action in plain words', () => {
  const plain = over => row({progress: {done: 0, total: 0}, ...over});
  assert.match(nextAction(plain()).text, /완료 메모/);
  assert.match(nextAction(plain({deliverable_count: 2})).text, /\[제출\]/);
  assert.equal(nextAction(row()).text, '체크 3개 남음');
  assert.match(nextAction(plain({status: 'CHANGES_REQUESTED'})).text, /수정/);
  assert.equal(nextAction(plain({status: 'PENDING_REVIEW'})).tone, 'wait');
});

test('my tasks: changes requested and overdue first, finished last', () => {
  const list = [
    row({id: 1, due_date: '2026-12-10'}), row({id: 2, status: 'COMPLETED', due_date: '2026-11-01'}),
    row({id: 3, due_date: '2026-11-20'}), row({id: 4, status: 'CHANGES_REQUESTED', due_date: '2026-12-20'}),
    row({id: 5}), row({id: 6, status: 'PENDING_REVIEW', due_date: '2026-12-01'}),
  ];
  assert.deepEqual(myTaskOrder(list, '2026-11-30').map(t => t.id), [4, 3, 1, 5, 6, 2]);
});

import {insertSuggestedTasks, planTasks} from '../src/suggestions.js';
test('v9.5: AI picks become tasks after their source, same owner and deadline', () => {
  const prev = [{draftKey: 'a', title: 'DB 설계', assignee_name: '준겸', due_date: '2026-12-05', evidence_ids: ['m1']}, {draftKey: 'b', title: '발표'}];
  const next = insertSuggestedTasks(prev, 'a', [{title: 'ERD 작성', completion_criterion: 'ERD 1장'}, {title: ' 발표 '}, {title: 'ERD  작성'}, {title: '명세서'}]);
  assert.deepEqual(next.map(t => t.title), ['DB 설계', 'ERD 작성', '명세서', '발표']);
  assert.equal(next[1].assignee_name, '준겸');
  assert.equal(next[1].due_date, '2026-12-05');
  assert.equal(next[1].deliverable, 'ERD 1장');
  assert.equal(next[2].deliverable, null);
  assert.deepEqual(insertSuggestedTasks(prev, 'zz', [{title: 'x'}]), prev);
  assert.ok(planTasks(next).every(t => t.completion_rule === 'LEADER_APPROVAL' && !('draftKey' in t)));
});
