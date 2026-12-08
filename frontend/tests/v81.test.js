import test from 'node:test';
import assert from 'node:assert/strict';
import {submitHint} from '../src/taskHints.js';

const task = (done, total, files, status = 'IN_PROGRESS') => ({status, deliverables: Array(files).fill({}),
  progress: {done, total, percent: total ? Math.round(100 * done / total) : null}});

test('검토 요청이 막힌 이유를 알려 준다', () => {
  assert.equal(submitHint(task(1, 2, 0)), '검토 요청 전에 필요: 체크 1/2 → 모두 체크 · 결과물(파일 또는 링크) 1개 이상');
  assert.equal(submitHint(task(0, 0, 1, 'UNMEASURED')), '검토 요청 전에 필요: 세부 업무를 1개 이상 추가');
  assert.equal(submitHint(task(2, 2, 0)), '검토 요청 전에 필요: 결과물(파일 또는 링크) 1개 이상');
  assert.equal(submitHint(task(2, 2, 1)), '모든 조건을 채웠습니다. 검토를 요청하세요.');
  assert.equal(submitHint(task(2, 2, 1, 'PENDING_REVIEW')), '팀장 검토를 기다리는 중입니다.');
  assert.equal(submitHint(task(2, 2, 1, 'COMPLETED')), '팀장 승인으로 완료된 업무입니다.');
});
