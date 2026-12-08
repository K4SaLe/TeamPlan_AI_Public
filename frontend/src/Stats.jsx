import {projectName} from './names.js';
import {contribution,deadlineKeeping,cumulativeDone} from './board.js';
import {Donut} from './Charts.jsx';

const COLORS=['var(--bar-green)','var(--bar-blue)','var(--bar-yellow)','var(--bar-pink)','var(--bar-orange)','#9A7BB5','#5FA8A0','var(--bar-grey)'];

/** Cumulative finished tasks as a step line, in SVG (no chart library). */
function Trend({points,total}){
  if(!points.length)return <p className="empty-note">아직 완료된 업무가 없습니다. 업무가 완료되면 날짜별로 쌓입니다.</p>;
  const w=560,h=200,l=34,b=170,top=16,max=Math.max(total,points.at(-1).count,1);
  const xs=points.length===1?[l+(w-l)/2]:points.map((_,i)=>l+12+i*(w-l-24)/(points.length-1));
  const y=v=>b-(v/max)*(b-top);
  const path=points.map((p,i)=>`${i?'L':'M'}${xs[i]},${y(p.count)}`).join(' ');
  return <div className="trend"><svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={points.map(p=>`${p.day} 누적 ${p.count}개`).join(', ')}>
    {[0,.5,1].map(f=><g key={f}><line x1={l} x2={w} y1={y(max*f)} y2={y(max*f)} stroke="#E4DDD0" strokeDasharray={f?'3 4':''}/>
      <text x={l-6} y={y(max*f)+4} textAnchor="end" className="axis">{Math.round(max*f)}</text></g>)}
    <path d={path} fill="none" stroke="#7FB069" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>
    {points.map((p,i)=><g key={p.day}><circle cx={xs[i]} cy={y(p.count)} r="4.5" fill="#FFFDF9" stroke="#7FB069" strokeWidth="2.5"/>
      <text x={xs[i]} y={y(p.count)-10} textAnchor="middle" className="val">{p.count}</text>
      <text x={xs[i]} y={b+18} textAnchor="middle" className="axis">{p.day.slice(5).replace('-','/')}</text></g>)}
  </svg></div>;
}

/** v9.1 통계 (guide 4-③): look-back numbers for the final presentation, not a second dashboard.
 *  Contribution share, deadline keeping and cumulative finished tasks. */
export default function Stats({data,onBack}){
  const {tasks,members,today}=data;
  const share=contribution(members,tasks), keep=deadlineKeeping(tasks,today), trend=cumulativeDone(tasks);
  const finished=tasks.filter(t=>t.status==='COMPLETED').length;
  const name=id=>{const m=members.find(x=>x.id===id);return m?projectName(m):'담당 미정';};
  return <div className="v-board v9-stats"><button className="v-back" onClick={onBack}>‹ 진행 상황</button>
    <header className="screen-head"><div><p className="v-crumb">{data.name} · {today} 기준</p><h1 className="page-title">팀 통계 · 회고</h1>
      <p>발표와 회고에 쓸 지표입니다. 오늘 할 일은 "진행 상황"에서 봅니다.</p></div></header>
    <div className="stats-grid">
      <section className="paper stats-card"><h2 className="card-title">기여도 비중</h2>
        <p className="stat-note">팀 전체 완료 업무 가운데 각자 완료한 비율 · 오른쪽은 본인이 완료한 업무 / 맡은 업무</p>
        <div className="share-bars">{share.map((r,i)=><div key={r.member.id} className="share-row">
          <span title={projectName(r.member)}>{projectName(r.member).slice(0,8)}</span>
          <i><b style={{width:r.share+'%',background:COLORS[i%COLORS.length]}}/></i>
          <em>{r.share}%<small>완료 {r.done}/{r.total}</small></em></div>)}</div>
        {!share.some(r=>r.done)&&<p className="empty-note">아직 완료된 업무가 없습니다.</p>}</section>
      <section className="paper stats-card"><h2 className="card-title">마감 준수율</h2>
        <p className="stat-note">마감일이 있는 업무 중 완료한 날이 마감일 이전인 비율</p>
        <div className="ontime"><Donut value={keep.rate} size={110} stroke={14} empty="기록 없음" label={'마감 준수율 '+(keep.rate==null?'아직 없음':keep.rate+'%')}/>
          <dl><div><dt>제때 완료</dt><dd>{keep.onTime}개</dd></div><div><dt>늦게 완료</dt><dd>{keep.late}개</dd></div>
            <div><dt>지금 마감 지남</dt><dd>{keep.overdue}개</dd></div></dl></div>
        {Object.keys(keep.lateBy).length>0&&<><h3 className="card-title" style={{fontSize:14,margin:'16px 0 8px'}}>지연 횟수</h3>
          <ul className="role-tasks">{Object.entries(keep.lateBy).sort((a,b)=>b[1]-a[1]).map(([id,n])=><li key={id}><span>{id==='none'?'담당 미정':name(Number(id))}</span><em>{n}회</em></li>)}</ul></>}
      </section>
      <section className="paper stats-card wide"><h2 className="card-title">누적 완료 추이 <small>완료 {finished}/{tasks.length}개</small></h2>
        <p className="stat-note">팀장이 승인한 날 기준</p>
        <Trend points={trend} total={tasks.length}/></section>
    </div>
  </div>;
}
