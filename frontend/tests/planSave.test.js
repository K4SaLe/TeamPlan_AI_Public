import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateDraft,fieldError} from '../src/planSave.js';

test('빈 행과 담당자 위치를 한국어로 표시',()=>{
  assert.throws(()=>validateDraft('팀',[{title:'조사',assignee_name:'팀원',subtasks:[{title:'   ',completion_criterion:''}]}],true),/팀원 · 업무 1 · 세부 업무 1 · 세부 업무명/);
  assert.match(fieldError({loc:['body','tasks',1,'subtasks',2,'completion_criterion'],msg:'필수 입력입니다.'}),/업무 2 · 세부 업무 3 · 완료 기준/);
});
test('프로젝트 이름, 중복, 달력 날짜, 검토 누락 처리',()=>{
  for(const [name,tasks] of [[' ',[{title:'업무'}]],['팀',[{title:'A'},{title:' a '}]],['팀',[{title:'업무',due_date:'2026-02-29'}]],['팀',[{title:'업무',needs_review:true}]]]){
    assert.throws(()=>validateDraft(name,tasks,true));
  }
  assert.doesNotThrow(()=>validateDraft('팀',[{title:'업무',assignee_name:null,due_date:null,subtasks:[]}],true));
});
