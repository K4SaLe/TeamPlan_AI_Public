const names = {name:'프로젝트 이름', tasks:'업무', subtasks:'세부 업무', title:'업무명', due_date:'마감일',
  completion_criterion:'완료 기준', reviewed:'검토 확인', project_summary:'프로젝트 목표', kakao_name:'카톡 이름',
  display_name:'표시 이름', username:'아이디', new_password:'새 비밀번호', current_password:'현재 비밀번호'};

export function fieldError(problem,tasks=[]) {
  const path = problem.loc || [];
  const index = path.indexOf('tasks'), sub = path.indexOf('subtasks');
  const ti = index >= 0 ? path[index+1] : null;
  const who = tasks[ti]?.assignee_name;
  const label = path.at(-1);
  return [Number.isInteger(ti) && `${who ? who+' · ':''}업무 ${ti+1}`,
    sub>=0 && Number.isInteger(path[sub+1]) && `세부 업무 ${path[sub+1]+1}`,
    sub>=0 && label==='title'?'세부 업무명':names[label],problem.msg].filter(Boolean).join(' · ');
}
export function validateDraft(name,tasks,fresh) {
  if(fresh&&!name.trim())throw Error('프로젝트 이름을 입력해 주세요.');
  if(!tasks.length)throw Error('업무를 한 개 이상 추가해 주세요.');
  const seen=new Set();
  const key=s=>(s||'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  tasks.forEach((t,i)=>{
    const fail=(field,msg,sub)=>{
      const problem={loc:['tasks',i,...(sub===undefined?[]:['subtasks',sub]),field],msg};
      throw Object.assign(Error(fieldError(problem,tasks)),{fields:[problem]});
    };
    if(!key(t.title))fail('title','입력해 주세요.');
    const sig=JSON.stringify([key(t.assignee_name),key(t.title)]);
    if(seen.has(sig))fail('title','같은 담당자의 중복 업무입니다.');
    seen.add(sig);
    if(t.needs_review&&!t.reviewed)fail('reviewed','⚑ 확인 질문의 칸을 고치거나 “이대로 둘게요”를 눌러 주세요.');
    if(t.due_date){
      const d=new Date(t.due_date+'T00:00:00Z');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(t.due_date)||Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==t.due_date)fail('due_date','날짜를 확인해 주세요.');
    }
    (t.subtasks||[]).forEach((s,j)=>{
      for(const f of ['title','completion_criterion'])if(!s[f]?.trim())fail(f,'입력하거나 빈 행을 제외해 주세요.',j);
    });
  });
}
