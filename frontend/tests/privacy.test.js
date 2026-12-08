import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareTransfer} from '../src/privacy.js';
import {readWorkspace,saveWorkspace} from '../src/sessionStore.js';

test('화자 가명, 본문 치환, 검토한 수정만 전송한다',()=>{
  const raw=[{id:'m1',speaker:'A.민',content:'A.민 010-0000-0000 team@example.invalid',line_number:3}];
  const [safe]=prepareTransfer(raw);
  assert.deepEqual(safe,{id:'m1',speaker:'참여자1',content:'참여자1 [전화번호] [이메일]',timestamp:null});
  assert.equal(prepareTransfer(raw,{m1:'검토 후 수정'})[0].content,'검토 후 수정');
  assert.equal(raw[0].speaker,'A.민');
});

test('검토 중 새로고침해도 대상 프로젝트와 버전을 복원한다',()=>{
  let saved;
  const store={setItem:(_,value)=>saved=value,getItem:()=>saved};
  const base={project_id:2,version:4,base_task_revisions:{'17':8}};
  saveWorkspace(store,{view:'review',reviewBase:base,reviewDraft:[{title:'보고서'}]});
  assert.deepEqual(readWorkspace(store).reviewBase,base);
});
