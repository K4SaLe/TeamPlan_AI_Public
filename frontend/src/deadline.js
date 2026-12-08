export function deadline(date,today){
  if(!date||!today)return {label:'마감 미정',tone:'neutral'};
  const days=(Date.parse(date)-Date.parse(today))/86400000;
  if(!Number.isFinite(days))return {label:'마감 미정',tone:'neutral'};
  if(days<0)return {label:`D+${-days} · 마감 초과`,tone:'late'};
  if(days===0)return {label:'D-DAY',tone:'soon'};
  return {label:`D-${days}`,tone:days<=3?'soon':'neutral'};
}
export function schedule(tasks){
  return tasks.filter(t=>t.due_date&&t.status!=='COMPLETED')
    .sort((a,b)=>a.due_date.localeCompare(b.due_date)||a.id-b.id);
}
