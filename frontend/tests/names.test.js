import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareTransfer, restoreNames, transferHits} from '../src/privacy.js';

// Fictional chat. Speakers (in order): 지원, 유리, 별, 서준, 하은, 태오, 박 지 호, 담, 다올
const speakers = ['지원', '유리', '별', '서준', '하은', '태오', '박 지 호', '담', '다올'];
const msg = (speaker, content, i) => ({id: 'm' + i, speaker, content, timestamp: null});
const send = content => {
  const msgs = [...speakers.map((s, i) => msg(s, '안녕', i)), msg('서준', content, 99)];
  return prepareTransfer(msgs).at(-1).content;
};

// [input, expected text sent to the AI]
export const CASES = [
  ['개별 발표는 각자 하자', '개별 발표는 각자 하자'],                    // "별" inside a word
  ['별로 어렵진 않아', '별로 어렵진 않아'],                              // bare "로" is not a particle here
  ['담이 도면 언제까지 가능?', '참여자8이 도면 언제까지 가능?'],          // one-letter name used as a nickname
  ['설계안 - 담, 유찬', '설계안 - 참여자8, 유찬'],
  ['포스터는 다올이로 바꾸자', '포스터는 참여자9이로 바꾸자'],
  ['유리한 쪽으로 정리하자', '유리한 쪽으로 정리하자'],                  // "유리" + 한 (not a particle)
  ['자료지원 요청서 올렸어', '자료지원 요청서 올렸어'],                  // glued to a word
  ['지원하는 사람 있어?', '지원하는 사람 있어?'],
  ['서준아 이거 해줄래?', '참여자4아 이거 해줄래?'],
  ['태오가 발표하기로 했어', '참여자6가 발표하기로 했어'],
  ['하은님 확인 부탁드려요', '참여자5님 확인 부탁드려요'],
  ['하은 님 확인 부탁드려요', '참여자5 님 확인 부탁드려요'],
  ['PPT는 서준이랑 같이 하자', 'PPT는 참여자4이랑 같이 하자'],
  ['유리한테 물어봐', '참여자2한테 물어봐'],
  ['지원이가 정리할게', '참여자1이가 정리할게'],
  ['박 지 호는 재무 맡아줘', '참여자7는 재무 맡아줘'],
  ['태오, 서준 둘이 해', '참여자6, 참여자4 둘이 해'],
  ['@태오 확인', '@참여자6 확인'],
  ['연락처 010-0000-0000', '연락처 [전화번호]'],
];

test('이름과 겹치는 일반 단어는 바꾸지 않고, 이름으로 쓰인 곳만 바꾼다', () => {
  for (const [input, expected] of CASES) assert.equal(send(input), expected, input);
});

test('화자 칸은 한 글자 이름도 항상 가명이고, 본문의 "별로"는 그대로다', () => {
  const out = prepareTransfer([msg('별', '별로야', 1)]);
  assert.equal(out[0].speaker, '참여자1');
  assert.equal(out[0].content, '별로야');
});

test('미리보기용: 어느 이름을 바꿨는지 알려 준다 (전송 내용에는 들어가지 않음)', () => {
  const msgs = [msg('서준', '하은아 PPT 부탁해', 1), msg('하은', '응', 2)];
  assert.deepEqual(transferHits(msgs), {m1: ['하은 → 참여자2']});
  assert.deepEqual(Object.keys(prepareTransfer(msgs)[0]).sort(), ['content', 'id', 'speaker', 'timestamp']);
});

test('AI 결과의 모든 글자 칸에서 가명을 실명으로 되돌린다', () => {
  const real = new Map([['참여자1', '지원'], ['참여자2', '하은'], ['참여자12', '태오']]);
  const back = restoreNames({
    classifications: [{message_id: 'm1', label: 'WORK', reason: '참여자1의 요청'}],
    tasks: [{title: 'PPT 제작', assignee_name: '참여자2', review_question: '참여자12, 참여자 1와(과) 같은 업무인지을(를) 확인해 주세요.',
             change_note: '담당자 참여자2 → 참여자12 변경 제안 (미확정)', evidence_summary: '참여자2가 PPT를 맡기로 함', deliverable: null,
             evidence_ids: ['m1'], needs_review: true}],
    notes: ['참여자3 언급'],
  }, real);
  const t = back.tasks[0];
  assert.equal(t.assignee_name, '하은');
  assert.equal(t.review_question, '태오, 지원와(과) 같은 업무인지을(를) 확인해 주세요.');
  assert.equal(t.change_note, '담당자 하은 → 태오 변경 제안 (미확정)');
  assert.equal(t.evidence_summary, '하은가 PPT를 맡기로 함');
  assert.equal(back.classifications[0].reason, '지원의 요청');
  assert.equal(back.notes[0], '참여자3 언급');          // unknown alias stays as it is
  assert.deepEqual(t.evidence_ids, ['m1']);
});
