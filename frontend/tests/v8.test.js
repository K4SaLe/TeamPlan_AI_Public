import test from 'node:test';
import assert from 'node:assert/strict';
import {pendingKey,routeProject,validPlan} from '../src/reviewContext.js';
import {readWorkspace,saveWorkspace} from '../src/sessionStore.js';
import {projectName} from '../src/names.js';

const base={project_id:4,version:2,base_metadata_revision:1,base_task_revisions:{10:2},
  tasks:[{task_id:10,revision:2,title:'확정 업무',evidence_ids:['m1']}]};
test('신규 작성 경로는 최근 프로젝트가 있어도 따라가지 않는다',()=>{
  for(const page of ['workspace','analysis','review'])assert.equal(routeProject(page,4,5),null);
  assert.equal(routeProject('edit',null,5),null);
  assert.equal(routeProject('edit',4,5),4);
  assert.equal(routeProject('dashboard',null,5),5);
  assert.notEqual(pendingKey(4,'a'),pendingKey(4,'b'));
  assert.notEqual(pendingKey(4,'a'),pendingKey(5,'a'));
});
test('확정본 ID, 버전과 revision을 교차 검증한다',()=>{
  assert.equal(validPlan(base,4),true);
  assert.equal(validPlan(base,5),false);
  assert.equal(validPlan({...base,version:0},4),false);
  assert.equal(validPlan({...base,base_task_revisions:{10:3}},4),false);
  assert.equal(validPlan({...base,tasks:[...base.tasks,...base.tasks]},4),false);
});
test('저장 및 복원 시 V7 확정 업무를 V8 신규 초안에 섞지 않는다',()=>{
  const storage={raw:null,getItem(){return this.raw;},setItem(_,value){this.raw=value;},removeItem(){this.raw=null;}};
  saveWorkspace(storage,{view:'review',reviewBase:base,reviewDraft:base.tasks,parsed:{messages:[{id:'m1',content:'다른 대화'}]}});
  const legacy=readWorkspace(storage);
  assert.equal(legacy.reviewDraft,null);
  assert.deepEqual(legacy.edit.tasks,base.tasks);
  saveWorkspace(storage,{view:'edit',edit:legacy.edit,reviewDraft:[{title:'신규 초안'}],draftId:'draft-1',draftGoal:'신규 목표'});
  const current=readWorkspace(storage);
  assert.equal(current.edit.base.project_id,4);
  assert.equal(current.reviewDraft[0].title,'신규 초안');
  assert.equal(current.draftGoal,'신규 목표');
});
test('프로젝트 이름만 괄호로 구분하고 동일 이름 및 빈 별칭은 생략한다',()=>{
  const user={display_name:'테스트 팀장',username:'leader'};
  assert.equal(projectName({...user,kakao_name:'김서윤'}),'테스트 팀장(김서윤)');
  assert.equal(projectName({...user,kakao_name:'준겸'}),'테스트 팀장(준겸)');
  assert.equal(projectName({...user,kakao_name:' 테스트  팀장 '}),'테스트 팀장');
  assert.equal(projectName(user),'테스트 팀장');
});
