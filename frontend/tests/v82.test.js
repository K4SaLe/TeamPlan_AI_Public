import test from 'node:test';
import assert from 'node:assert/strict';
import {chatToParsed, shareText} from '../src/teamTools.js';
import {prepareTransfer} from '../src/privacy.js';

const chat = {project_id: 7, project_name: '가상 캡스톤 팀', role: 'leader', messages: [
  {id: 11, user_id: 1, speaker: '하늘', content: '발표 자료는 다음 주 월요일까지 부탁해', timestamp: '2026-11-20T10:00:00', mine: true},
  {id: 12, user_id: 2, speaker: '바다', content: '네 제가 맡을게요', timestamp: '2026-11-20T10:01:00', mine: false},
  {id: 15, user_id: 1, speaker: '하늘', content: '바다야 고마워', timestamp: '2026-11-20T10:02:00', mine: true}]};

test('팀 채팅을 TXT 업로드와 같은 형태로 바꾼다', () => {
  const parsed = chatToParsed(chat);
  assert.deepEqual(parsed.messages.map(m => m.id), ['m0001', 'm0002', 'm0003']);
  assert.deepEqual(parsed.speakers, ['바다', '하늘']);
  assert.equal(parsed.message_count, 3);
  assert.equal(parsed.room, '가상 캡스톤 팀');
  assert.equal(parsed.project_id, 7);
  assert.equal(parsed.source, 'team_chat');
  assert.ok(parsed.uploaded_bytes > 0);
  assert.equal(parsed.messages[1].timestamp, '2026-11-20T10:01:00');
});

test('팀 채팅도 AI 전송 전에 이름을 가린다', () => {
  const sent = prepareTransfer(chatToParsed(chat).messages);
  assert.ok(sent.every(m => !['하늘', '바다'].includes(m.speaker)));
  assert.ok(!sent[2].content.includes('바다'), sent[2].content);
});

const progress = (done, total) => ({done, total, percent: total ? Math.round(100 * done / total) : null});
const dash = {name: '가상 캡스톤 팀', version: 2, today: '2026-11-29', unmapped: 1,
  progress: {...progress(3, 8), final_completed_tasks: 1, active_tasks: 5},
  members: [{display_name: '하늘', kakao_name: '하늘', role: 'leader', progress: {...progress(2, 4), final_completed_tasks: 1, active_tasks: 2}},
            {display_name: 'sea', kakao_name: null, role: 'member', progress: {...progress(0, 0), final_completed_tasks: 0, active_tasks: 0}}],
  tasks: [
    {title: '자료 조사', assignee_name: '바다', due_date: '2026-11-27', status: 'IN_PROGRESS', progress: progress(1, 3)},
    {title: '발표 자료', assignee_name: '하늘', due_date: '2026-12-01', status: 'PENDING_REVIEW', progress: progress(2, 2)},
    {title: '최종 보고서', assignee_name: null, due_date: '2026-12-20', status: 'UNMEASURED', progress: progress(0, 0)},
    {title: '기획안', assignee_name: '하늘', due_date: '2026-11-25', status: 'COMPLETED', progress: progress(2, 2)},
    {title: '회의록', assignee_name: '바다', due_date: null, status: 'TODO', progress: progress(0, 1)}]};

test('카톡 공유 문구: 지연, 이번 주 마감, 팀원별 진행', () => {
  const text = shareText(dash);
  const lines = text.split('\n');
  assert.equal(lines[0], '[팀플 진행 현황] 가상 캡스톤 팀 · 계획 v2 (2026-11-29 기준)');
  assert.equal(lines[1], '전체 완료 1/5 (20%)');   // v9.5: finished tasks, not checks
  assert.ok(text.includes('■ 마감 지남\n- 11/27(금) 자료 조사 · 바다 · D+2 · 마감 초과'), text);
  assert.ok(text.includes('■ 이번 주 마감\n- 12/1(화) 발표 자료 · 하늘 · D-2 · 검토 대기'), text);
  assert.ok(!text.includes('최종 보고서'), '7일 뒤 마감은 이번 주에 넣지 않는다');
  assert.ok(!text.includes('기획안'), '완료된 업무는 넣지 않는다');
  assert.ok(text.includes('- 하늘(팀장) 완료 1/2 (50%)\n- sea 업무 없음'), text);
  assert.ok(text.endsWith('※ 담당자와 계정이 아직 연결되지 않은 업무 1개'));
});

test('이번 주 마감이 없으면 없음이라고 쓴다', () => {
  const text = shareText({...dash, unmapped: 0, tasks: dash.tasks.slice(2, 3)});
  assert.ok(text.includes('■ 이번 주 마감\n- 없음'));
  assert.ok(!text.includes('마감 지남') && !text.includes('※'));
});
