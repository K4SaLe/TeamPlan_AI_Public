const isRevision = value => Number.isInteger(value) && value > 0;

export function validPlan(plan,projectId){
  if(!plan || plan.project_id!==projectId || !isRevision(plan.version) ||
      !isRevision(plan.base_metadata_revision) || !Array.isArray(plan.tasks) ||
      !plan.base_task_revisions || typeof plan.base_task_revisions!=='object')return false;
  const ids=new Set();
  return plan.tasks.every(task=>{
    if(!isRevision(task.task_id) || ids.has(task.task_id) ||
       !isRevision(task.revision) || plan.base_task_revisions[task.task_id]!==task.revision)return false;
    ids.add(task.task_id);return true;
  }) && ids.size===Object.keys(plan.base_task_revisions).length;
}

export function routeProject(view,id,selected){
  if(['workspace','analysis','review','home'].includes(view))return null;
  if(view==='edit'||view==='task')return id||null;
  return id||selected||null;
}

export const pendingKey=(uid,id)=>'teamplan-ai:workspace:pending:'+uid+':'+id;
