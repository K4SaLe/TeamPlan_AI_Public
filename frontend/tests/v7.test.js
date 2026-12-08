import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deadline,schedule} from '../src/deadline.js';
import {accountName,kakaoLabel} from '../src/names.js';
import {withDraftKeys,planTasks,recommendationInputs,reviewSignature,checkSelection} from '../src/suggestions.js';

test('카톡 이름은 계정 표시 이름의 대체값이 아니다',()=>{
  const account={display_name:'테스트 팀장',username:'leader'};
  for(const kakao_name of ['김서윤','준겸',null]){
    assert.equal(accountName({...account,kakao_name}),'테스트 팀장');
    assert.equal(kakaoLabel({kakao_name}),'카톡 이름 '+(kakao_name||'미설정'));
  }
  assert.equal(accountName({...account,display_name:' ',kakao_name:'준겸'}),'leader');
});
test('한국 서버의 달력 날짜 기준 D-day와 임박 경계',()=>{
  const today='2024-02-29';
  for(const [date,label,tone] of [
    ['2024-02-28','D+1 · 마감 초과','late'],[today,'D-DAY','soon'],
    ['2024-03-01','D-1','soon'],['2024-03-03','D-3','soon'],['2024-03-04','D-4','neutral'],
    [null,'마감 미정','neutral']]){
    assert.deepEqual(deadline(date,today),{label,tone});
  }
  assert.equal(deadline('2027-01-01','2026-12-31').label,'D-1');
  assert.deepEqual(schedule([{id:2,due_date:today},{id:1,due_date:today,status:'PENDING_REVIEW'},
    {id:3,due_date:today,status:'COMPLETED'},{id:4,due_date:null}]).map(t=>t.id),[1,2]);
});
test('초안 키는 재정렬에도 불변, 전송 내용·삭제·프로젝트 전환은 구분하고 확정 요청에서 제거',()=>{
  const tasks=withDraftKeys([{title:'하나'},{title:'둘'}]);
  const signature=(tasks,project='1')=>reviewSignature(project,'목표',recommendationInputs(tasks));
  assert.equal(signature(tasks),signature([...tasks].reverse()));
  assert.notEqual(signature(tasks),signature(tasks.slice(1)));
  assert.notEqual(signature(tasks),signature([{...tasks[0],title:'수정'},tasks[1]]));
  assert.notEqual(signature(tasks),signature(tasks,'2'));
  assert.deepEqual(planTasks(tasks),[{title:'하나',completion_rule:'LEADER_APPROVAL'},{title:'둘',completion_rule:'LEADER_APPROVAL'}]);   // v9.5: one rule for all
});
test('선택한 항목만 정리하며 공백, 중복, 길이와 최대 개수 검증',()=>{
  const item=(id,title,criterion='기준')=>({id,title,completion_criterion:criterion,selected:true});
  const current=[{subtask_id:4,title:'기존 제목',done:true}];
  const items=[item(1,' 새 제목 ',' 기준 '),item(2,'기존  제목'),item(3,' '),item(4,'새 제목'),
    {...item(5,'미선택'),selected:false},{...item(6,'반영 완료'),applied:true},item(7,'긴'.repeat(181))];
  const result=checkSelection(items,current);
  assert.deepEqual(result.add,[{title:'새 제목',completion_criterion:'기준'}]);
  assert.deepEqual(Object.keys(result.errors),['2','3','4','7']);
  assert.deepEqual(current,[{subtask_id:4,title:'기존 제목',done:true}]);
  assert.match(checkSelection([item(1,'추가')],Array.from({length:100},(_,i)=>({title:String(i)}))).errors[1],/최대 100/);
});
