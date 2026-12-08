import {pendingKey} from './reviewContext.js';
import {planTasks,insertSuggestedTasks} from './suggestions.js';
import {accountName,projectName} from './names.js';
import {validateDraft,fieldError} from './planSave.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PeopleTasks from './PeopleTasks.jsx';
import {copyText} from './clipboard.js';
import { api, post } from './api.js';

const inviteFromUrl=()=>new URLSearchParams(window.location.search).get('invite') || '';
// v9.4: a per-person invite link carries &name=<chat name> so the joiner's name is picked already
const inviteNameFromUrl=()=>new URLSearchParams(window.location.search).get('name') || '';
const clearInviteFromUrl=()=>window.history.replaceState({},'',window.location.pathname);
const nameKey=n=>(n||'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();

/** Pick a KakaoTalk name from the plan's assignee names, or type one. Names already used are shown disabled. */
function KakaoNamePicker({label,names=[],taken=[],value,onChange,optional=false}) {
  const [custom,setCustom]=useState(false);
  const listed=names.includes(value);
  const selectValue=custom||(value&&!listed)?'__custom':(value||'');
  return <label>{label}
    <select value={selectValue} onChange={e=>{const v=e.target.value;
      if(v==='__custom'){setCustom(true);onChange('');} else {setCustom(false);onChange(v);}}}>
      <option value="">{optional?'선택 안 함':'이름 선택'}</option>
      {names.map(n=><option key={n} value={n}>{n}</option>)}
      {taken.map(n=><option key={`taken-${n}`} value={`__taken-${n}`} disabled>{n} (이미 사용 중)</option>)}
      <option value="__custom">직접 입력…</option>
    </select>
    {selectValue==='__custom' && <input value={value} onChange={e=>onChange(e.target.value)} maxLength={40} autoFocus
      placeholder="카톡 대화방에 표시되는 이름 그대로" style={{marginTop:6}}/>}
  </label>;
}

/** Plain account: sign up (username, name, password) or log in. */
export function AccountBox({title,intro,defaultTab='signup',onDone,compact=false}) {
  const [tab,setTab]=useState(defaultTab);
  const [username,setUsername]=useState('');
  const [name,setName]=useState('');
  const [signupCode,setSignupCode]=useState('');
  const [password,setPassword]=useState('');
  const [showPassword,setShowPassword]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const send=async e=>{
    e.preventDefault();setBusy(true);setError('');
    try {
      if(tab==='signup') await post('/auth/signup',{username,display_name:name,password,signup_code:signupCode});
      else await post('/auth/login',{username,password});
      await onDone();
    } catch(e) {setError(e.message);} finally {setBusy(false);}
  };
  return <div className="collab-auth">
    {compact ? <h3>{title}</h3> : <h2>{title}</h2>}
    {intro && <p className="help-text">{intro}</p>}
    <div className="action-line" style={{marginBottom:12}}>
      <button type="button" className={tab==='signup'?'primary-button':'secondary-button small'} onClick={()=>{setTab('signup');setError('');}}>새 계정 만들기</button>
      <button type="button" className={tab==='login'?'primary-button':'secondary-button small'} onClick={()=>{setTab('login');setError('');}}>기존 계정 로그인</button>
    </div>
    {error && <div role="alert" className="error-notice">{error}</div>}
    <form className="auth-form" onSubmit={send}>
      <label>아이디 (영문 소문자·숫자, 3글자 이상)<input value={username} onChange={e=>setUsername(e.target.value)} required minLength={3} autoComplete="username"/></label>
      {tab==='signup' && <label>이름<input value={name} onChange={e=>setName(e.target.value)} required maxLength={60}/></label>}
      {tab==='signup'&&<label>시연 가입 코드<input type="password" value={signupCode} onChange={e=>setSignupCode(e.target.value)}/></label>}
      <label>비밀번호 (8글자 이상)<input type={showPassword?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} autoComplete={tab==='signup'?'new-password':'current-password'}/></label>
      <label className="checkbox-line"><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/>비밀번호 보기</label>
      <button className="primary-button" disabled={busy}>{busy?'처리 중…':tab==='signup'?'계정 만들기':'로그인'}</button>
    </form>
  </div>;
}

/** Someone opened an invite link: join with a new account, an existing account, or the logged-in one. */
function InviteGate({token,user,onDone,onLogout}) {
  const [info,setInfo]=useState(null);
  const [tab,setTab]=useState('register');
  const [kakao,setKakao]=useState('');
  const [username,setUsername]=useState('');
  const [password,setPassword]=useState('');
  const [displayName,setDisplayName]=useState(''),[displayTouched,setDisplayTouched]=useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  // v9.6: the link's name is matched the way the server matches names (NFC, spaces, case) and the
  // server's spelling is used, so a link made from a slightly different spelling still preselects.
  const linkName=inviteNameFromUrl();
  const listedName=info&&(info.assignee_names||[]).find(x=>nameKey(x)===nameKey(linkName));
  const load=useCallback(()=>api(`/invites/check?token=${encodeURIComponent(token)}`)
    .then(r=>{setInfo(r);const n=inviteNameFromUrl(),hit=n&&(r.assignee_names||[]).find(x=>nameKey(x)===nameKey(n));if(hit)setKakao(k=>k||hit);}).catch(e=>setError(e.message)),[token]);   // keep any submit error visible
  // v9.6: the account name starts as the chat name, so the team sees one name (not 'jiwoo(지우)') unless it is changed
  const shownName=displayTouched?displayName:kakao;
  useEffect(()=>{load();},[load,user?.id]);

  const finish=async()=>{clearInviteFromUrl();await onDone();};
  const run=async(fn)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);load();}finally{setBusy(false);}};
  const join=()=>run(async()=>{await post('/invites/join',{invite_token:token,kakao_name:kakao.trim()||null});await finish();});
  const send=e=>{e.preventDefault();run(async()=>{
    if(!kakao.trim())throw Error('카톡 대화방에서 쓰는 이름을 선택하거나 입력해 주세요.');
    if(tab==='register') {
      await post('/auth/register',{invite_token:token,username,password,display_name:shownName.trim()||kakao.trim(),kakao_name:kakao.trim()});
      await finish();
    } else {
      await post('/auth/login',{username,password});
      await post('/invites/join',{invite_token:token,kakao_name:kakao.trim()});
      await finish();
    }
  });};

  const picker=info && <KakaoNamePicker label="카톡 대화방에서 쓰는 이름 (참여 후 계정 설정에서 변경 가능)"
    names={info.assignee_names} taken={info.taken_names} value={kakao} onChange={setKakao}/>;
  return <section className="panel collab-auth">
    
    <h2>{info?`‘${info.project_name}’ 팀 초대`:'팀 초대 확인 중…'}</h2>
    {error && <div role="alert" className="error-notice">{error}</div>}
    {info && <>
      {/* v9.6: a person's link opened by someone already in the team, or by another signed-in account, no longer
          shows two conflicting names; a name that is taken or not in the plan says so instead of failing silently */}
      {info.me?.already_member?null:linkName?(listedName
          ?<div className="info-notice">‘{listedName}’ 님에게 보낸 초대 링크입니다.{user?<> 지금 <b>@{user.username}</b> 계정으로 로그인되어 있어요. ‘{listedName}’ 님 본인이 아니면 “다른 계정으로 참여”를 눌러 주세요.</>:' 이름이 미리 선택되어 있어 가입하면 내 업무가 바로 연결됩니다.'}</div>
          :<div className="info-notice">‘{linkName}’ 이름은 이미 다른 계정과 연결됐거나 계획에 없는 이름입니다. 아래에서 본인 이름을 고르고, 목록에 없으면 팀장에게 확인해 주세요.</div>)
        :<p className="help-text">카톡 이름은 팀장이 확정한 업무의 담당자 이름과 연결됩니다. 한 프로젝트에서 같은 이름은 한 사람만 쓸 수 있습니다.</p>}
      {user ? (info.me?.already_member
        ? <><div className="info-notice">이미 이 팀에 ‘{info.me.kakao_name||user.display_name}’(으)로 참여하고 있습니다.</div>
            <div className="action-line"><button className="primary-button" disabled={busy} onClick={join}>이 프로젝트 열기</button></div></>
        : <div className="auth-form">
            <div className="info-notice">현재 <b>@{user.username}</b> 계정으로 로그인되어 있습니다. 이 계정으로 참여하면 내 프로젝트 목록에 추가됩니다.</div>
            {picker}
            <div className="action-line"><button className="primary-button" disabled={busy||!kakao.trim()} onClick={join}>{busy?'처리 중…':kakao.trim()?`‘${kakao.trim()}’ 이름으로 참여`:'이 계정으로 참여'}</button>
              <button className="secondary-button small" disabled={busy} onClick={onLogout}>다른 계정으로 참여 (로그아웃)</button></div>
          </div>)
      : <>
        <div className="action-line" style={{marginBottom:12}}>
          <button type="button" className={tab==='register'?'primary-button':'secondary-button small'} onClick={()=>{setTab('register');setError('');}}>새 계정으로 참여</button>
          <button type="button" className={tab==='login'?'primary-button':'secondary-button small'} onClick={()=>{setTab('login');setError('');}}>기존 계정으로 참여</button>
        </div>
        <form className="auth-form" onSubmit={send}>
          {picker}
          {tab==='register'&&<label>계정 표시 이름 <small>(팀 화면에 보이는 이름 · 기본은 카톡 이름)</small><input required value={shownName} maxLength={60} onChange={e=>{setDisplayTouched(true);setDisplayName(e.target.value);}}/></label>}
          <label>아이디 (영문 소문자·숫자, 3글자 이상)<input value={username} onChange={e=>setUsername(e.target.value)} required minLength={3} autoComplete="username"/></label>
          <label>비밀번호 (8글자 이상)<input type={showPassword?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} autoComplete={tab==='register'?'new-password':'current-password'}/></label>
          <label className="checkbox-line"><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/>비밀번호 보기</label>
          <button className="primary-button" disabled={busy||!kakao.trim()}>{busy?'처리 중…':tab==='register'?'가입하고 참여':'로그인하고 참여'}</button>
        </form>
      </>}
    </>}
  </section>;
}

/** Shown when the leader approves the reviewed plan: account -> project -> approve. */
/** v9.4: one invite link per plan name not linked yet; opening it preselects that name, so the
 *  member is linked the moment they join (the server's auto-link). */
function PersonInvites({url,names,onCopied}){
  const [copied,setCopied]=useState('');
  if(!names.length)return null;
  const linkFor=name=>`${url}&name=${encodeURIComponent(name)}`;
  async function copy(name){
    try{if(!await copyText(linkFor(name)))throw Error('blocked');setCopied(name);onCopied?.(`‘${name}’ 님 전용 초대 링크를 복사했습니다. 카톡으로 그 사람에게 보내 주세요.`);}
    catch{setCopied('fail:'+name);}
  }
  return <div className="person-invites"><b>사람별 초대 링크 <small>받은 사람이 가입하면 담당 업무가 자동으로 연결돼요</small></b>
    <ul>{names.map(n=><li key={n}><span>{n}</span>
      {copied==='fail:'+n?<input readOnly value={linkFor(n)} onFocus={e=>e.target.select()} autoFocus/>
        :<button className="secondary-button small" onClick={()=>copy(n)}>{copied===n?'복사됨 ✓':'링크 복사'}</button>}</li>)}</ul></div>;
}

function ApproveGate({status,tasks,people,defaultName,defaultTarget,onRefresh,onApproved,onCancel,reviewBase,analysisSource,onInvalid,draftId,draftGoal,setGoal}) {
  const leaderProjects=(status.projects||[]).filter(p=>p.role==='leader');
  const sending=useRef(false);
  // v8.2: a plan drawn from a project's team chat goes back to that project by default.
  const [target,setTarget]=useState(reviewBase?.project_id || (leaderProjects.some(p=>p.id===defaultTarget)?defaultTarget:'new'));
  const [name,setName]=useState(defaultName);
  // The leader is usually one of the speakers: preselect the speaker named like the account.
  const [kakao,setKakao]=useState(()=>people.find(n=>nameKey(n)===nameKey(status.user?.display_name))||'');
  const panel=useRef(null);
  useEffect(()=>{   // the form opens below the button: bring it into view and focus it
    panel.current?.scrollIntoView({behavior:'smooth',block:'center'});
    panel.current?.querySelector('input:not([type=radio]),select')?.focus({preventScroll:true});
  },[]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [snapshot,setSnapshot]=useState(reviewBase||null);
  const [summary,setSummary]=useState(draftGoal||'');
  useEffect(()=>{
    let alive=true;
    if(reviewBase){setSnapshot(reviewBase);return;}
    if(target==='new'){setSnapshot(null);return;}
    setSnapshot(null);
    api('/projects/'+target+'/plans/current').then(r=>{if(alive){setSnapshot(r);}}).catch(e=>{if(alive)setError(e.message);});
    return()=>{alive=false;};
  },[target,reviewBase]);

  if(!status.user) return <div className="approve-gate"><AccountBox title="팀장 계정 만들기"
    intro="업무 배정이 끝났습니다. 확정한 계획을 팀원과 공유하려면 팀장 계정과 프로젝트가 필요합니다. 이미 계정이 있다면 로그인하세요."
    onDone={onRefresh}/>
    <button className="secondary-button small" style={{marginTop:12}} onClick={onCancel}>취소</button></div>;

  async function confirm(){
    if(sending.current)return;
    sending.current=true;setBusy(true);setError('');
    const fresh=target==='new';
    const storageKey=pendingKey(status.user.id,draftId);
    let combined=tasks;
    try{
      let saved;
      if(fresh){
        let pending=JSON.parse(sessionStorage.getItem(storageKey)||'null');
        if(!pending){
          validateDraft(name,tasks,true);
          pending={name:name.trim(),kakao_name:kakao.trim()||null,project_summary:summary.trim(),
            tasks:planTasks(tasks),analysis_source:analysisSource,request_id:crypto.randomUUID()};
          sessionStorage.setItem(storageKey,JSON.stringify(pending));
        }else if(!window.confirm('이전에 보낸 첫 계획의 저장 결과가 확인되지 않았습니다. 처음 보낸 내용으로 확인할까요? 이후 수정은 이 재시도에 포함되지 않습니다.')){
          return;
        }
        saved=await post('/projects/approve-new',pending);
        sessionStorage.removeItem(storageKey);
      }else{
        if(!reviewBase&&sessionStorage.getItem(storageKey))throw Error('먼저 새 프로젝트를 선택해 이전 저장 결과를 확인해 주세요.');
        if(!snapshot||snapshot.project_id!==target)throw Error('대상 계획과 기준 버전을 다시 확인해 주세요.');
        combined=reviewBase?tasks:[...snapshot.tasks,...tasks];
        validateDraft('',combined,false);
        saved=await post('/projects/'+target+'/plans/approve',{tasks:planTasks(combined),base_plan_version:snapshot.version,base_metadata_revision:snapshot.base_metadata_revision,
          base_task_revisions:snapshot.base_task_revisions,project_summary:reviewBase?summary:snapshot.project_summary,analysis_source:analysisSource});
      }
      onApproved(saved.version,name,saved.project_id);
    }catch(e){
      if(fresh&&[400,401,403,404,409,422].includes(e.status))sessionStorage.removeItem(storageKey);
      if(e.fields){const loc=e.fields[0]?.loc||[],index=loc.indexOf('tasks');if(index>=0){const item=combined[loc[index+1]];if(item?.draftKey)onInvalid?.(item.draftKey);}}
      setError(e.fields?e.fields.map(x=>fieldError(x,combined)).join(' / '):e.message+
        (e.status===409?' 현재 초안은 유지됩니다. 최신 확정본을 확인해 주세요.':''));
    }finally{sending.current=false;setBusy(false);}
  }
  return <div className="approve-gate" ref={panel}>
    <h3>{reviewBase?`${reviewBase.project_name} · v${reviewBase.version} → v${reviewBase.version+1}`:'저장 대상'}</h3>
    {error && <div role="alert" className="error-notice">{error}</div>}
    <div className="auth-form">
      {!reviewBase&&leaderProjects.map(p=><label key={p.id} className="choice-row"><input type="radio" disabled={!!reviewBase||busy} checked={target===p.id} onChange={()=>setTarget(p.id)}/>
        <span><b>{p.name}</b> · {p.version ? "기존 프로젝트에 반영": "미확정 프로젝트에 반영"} · v{p.version} → v{p.version+1} · 팀원 {p.member_count}명</span></label>)}
      {!reviewBase&&<label className="choice-row"><input type="radio" disabled={busy} checked={target==='new'} onChange={()=>setTarget('new')}/><span><b>새 프로젝트 만들기 → 최초 계획 v1 저장</b></span></label>}
      {target==='new' && <>
        <label>프로젝트 이름<input value={name} onChange={e=>setName(e.target.value)} maxLength={100} required/></label>
        <KakaoNamePicker label="내 카톡 대화방 이름 (선택 · 이 프로젝트의 담당 연결에 사용)" names={people} value={kakao} onChange={setKakao} optional/>
      </>}
      {(reviewBase||target==='new')&&<label>프로젝트 목표<input title="업무 실행 가이드에 반영할 팀의 목표" value={summary} maxLength={1000} onChange={e=>{setSummary(e.target.value);if(reviewBase||target==='new')setGoal(e.target.value);}}/></label>}
      {target!=='new'&&snapshot&&<p>검토 기준 v{snapshot.version} · {reviewBase?'기존 업무 편집':'기존 업무를 보존하고 초안 업무를 추가합니다.'}</p>}
      <div className="action-line">
        <button className="primary-button" disabled={busy||(target!=='new'&&snapshot?.project_id!==target)} onClick={confirm}>{busy?'확정 중…':'✓ 이 프로젝트로 계획 확정'}</button>
        <button className="secondary-button small" disabled={busy} onClick={onCancel}>취소</button>
      </div>
    </div>
  </div>;
}

function defaultProjectName(parsed) {
  if(parsed?.room?.trim())return parsed.room.trim().slice(0,100);   // "<room> 님과 카카오톡 대화"
  const stem=(parsed?.filename||'').replace(/\.txt$/i,'');
  if(stem && !/^kakaotalk/i.test(stem) && stem!=='sample_chat') return stem.slice(0,100);
  return '우리 팀 프로젝트';
}

export default function TeamFlow({openTask,fixedProject,reviewBase,mode,analysis,parsed,messagesById,draftTasks,setDraftTasks,draftId,draftGoal,setGoal,deleted,setDeleted,onReturn,onCancelEdit,reviewSaved,publicUrl,onApproved,authTick=0,onAuthChange}) {
  const [status,setStatus]=useState(null);   // { user, projects }
  const [plan,setPlan]=useState(null);
  const [roster,setRoster]=useState(null);
  const [mine,setMine]=useState(null);
  const [inviteUrl,setInviteUrl]=useState('');
  const [mappingSelections,setMappingSelections]=useState({});
  useEffect(()=>setMappingSelections({}),[fixedProject]);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [success,setSuccess]=useState('');
  const [gate,setGate]=useState(false);
  const [invalid,setInvalid]=useState(null);
  const [invite,setInvite]=useState(inviteFromUrl());

  const refreshId=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++refreshId.current;
    const st=await api('/auth/status');
    if(id!==refreshId.current)return;
    const selected=st.projects.find(pr=>pr.id===fixedProject);
    if(selected&&st.user)st.user={...st.user,project_id:selected.id,project_name:selected.name,role:selected.role,kakao_name:selected.kakao_name};
    if(fixedProject && st.user && !selected)st.user={...st.user,project_id:null,project_name:null,role:null};
    setStatus(st);
    if(mode==='review')return;
    const u=st.user;
    if(u?.project_id && u.role==='leader') {
      const [p,r,my]=await Promise.all([api('/projects/'+u.project_id+'/plans/current'),api('/projects/'+u.project_id+'/team'),api('/projects/'+u.project_id+'/tasks/mine')]);
      if(id!==refreshId.current)return;
      setPlan(p);setRoster(r);setMine(my);
    } else if(u?.project_id) {
      const my=await api('/projects/'+u.project_id+'/tasks/mine');
      if(id!==refreshId.current)return;
      setMine(my);setPlan(null);setRoster(null);
    }
    else {setPlan(null);setRoster(null);setMine(null);}
    setInvite(inviteFromUrl());
  },[fixedProject,mode]);
  useEffect(()=>{
    setStatus(null);setPlan(null);setRoster(null);setMine(null);setInviteUrl('');
    refresh().catch(e=>setError(e.message));
    return ()=>{refreshId.current++;};
  },[refresh,authTick,mode]);
  const refreshAndNotify=useCallback(async()=>{await refresh();onAuthChange?.();},[refresh,onAuthChange]);
  const act=async(name,func)=>{setBusy(name);setError('');setSuccess('');try{await func();}catch(e){setError(e.message);}finally{setBusy('');}};

  const tasks=draftTasks||[];
  const pendingReviews=tasks.filter(t=>t.needs_review&&!t.reviewed).length;
  const jumpToPending=()=>{
    const card=document.querySelector('.task-card[data-pending="true"]');
    card?.scrollIntoView({behavior:'smooth',block:'center'});
    card?.querySelector('.quick-confirm button')?.focus({preventScroll:true});
  };
  const scope=reviewBase?`edit:${reviewBase.project_id}:${reviewBase.version}`:`new:${draftId}`;
  // v9.5: an AI recommendation becomes a task of its own, right after the task it came from,
  // with the same owner and deadline; the AI's 완료 기준 becomes the task's 결과물.
  const addTasks=(key,picked)=>setDraftTasks(prev=>insertSuggestedTasks(prev,key,picked));
  const update=(index, task)=>setDraftTasks(prev=>prev.map((t,i)=>index===i?task:t));
  const remove=index=>{
    const task=tasks[index];
    if(!task)return;
    setDeleted(d=>[...d,{task,index}]);
    setDraftTasks(prev=>prev.filter((_,i)=>index!==i));
  };
  const restore=entry=>{
    setDraftTasks(prev=>{const next=[...(prev||[])];next.splice(Math.min(entry.index,next.length),0,entry.task);return next;});
    setDeleted(d=>d.filter(x=>x!==entry));
  };
  const add=()=>setDraftTasks(prev=>[...(prev||[]),{title:'새 업무',assignee_name:null,due_date:null,deliverable:null,
    evidence_ids:[],needs_review:false,review_question:null,change_note:null,reviewed:true,source:'manual'}]);
  // Candidates for the assignee dropdown: chat speakers + names already used in the draft.
  const candidates=useMemo(()=>[...new Set([...(parsed?.speakers||[]),...tasks.map(t=>t.assignee_name).filter(Boolean)])]
    .sort((a,b)=>a.localeCompare(b,'ko')),[parsed,tasks]);
  const planPeople=useMemo(()=>[...new Map((plan?.tasks||[]).filter(t=>t.assignee_name).map(t=>[nameKey(t.assignee_name),t.assignee_name])).values()],[plan]);
  // v8.1 (B-1): plan names not linked yet whose member picked exactly that chat name when joining.
  const bulkLinks=useMemo(()=>{
    if(!roster)return [];
    const used=new Set(roster.mappings.map(m=>m.user_id));
    return planPeople.filter(name=>!roster.mappings.some(m=>nameKey(m.alias)===nameKey(name)))
      .map(name=>({name,member:roster.members.find(m=>!used.has(m.id)&&m.kakao_name&&nameKey(m.kakao_name)===nameKey(name))}))
      .filter(x=>x.member);
  },[roster,planPeople]);
  const user=status?.user;
  const leader=user?.role==='leader';
  const projects=status?.projects||[];

  const approved=(version,projectName,pid)=>{
    setGate(false);setDeleted(()=>[]);onApproved?.(pid);
  };
  const createInvite=()=>act('invite',async()=>{
    const r=await post('/projects/'+user.project_id+'/invites',{});
    const base=(r.base_url||publicUrl||`${window.location.origin}${window.location.pathname}`).replace(/\/+$/,'');
    setInviteUrl(`${base}/?invite=${encodeURIComponent(r.token)}`);
    setSuccess(`‘${r.project_name}’ 팀원 초대 링크가 생성됐습니다(7일간 사용 가능). 신뢰하는 팀원에게만 전달하세요.`);
  });
  const mapPerson=(alias,selected,previous)=>act('mapping',async()=>{
    const userId=selected?.id;
    if(!userId)throw Error('연결할 팀원 계정을 선택해 주세요.');
    if(previous && userId!==previous.id && !window.confirm(`‘${alias}’ 연결을 ${accountName(previous)} (@${previous.username}) → ${accountName(selected)} (@${selected.username})으로 변경할까요?`))return;
    await post('/projects/'+user.project_id+'/team/map',{alias,user_id:userId,expected_previous_user_id:previous?.id??null});
    setMappingSelections(o=>{const n={...o};delete n[alias];return n;});
    setSuccess(`‘${alias}’ 이름을 팀원 계정에 연결했습니다.`);
    await refresh();
  });
  const linkAll=()=>act('mapping',async()=>{
    for(const {name,member} of bulkLinks)
      await post('/projects/'+user.project_id+'/team/map',{alias:name,user_id:member.id,expected_previous_user_id:null});
    setMappingSelections({});
    setSuccess(`이름이 일치하는 ${bulkLinks.length}명을 연결했습니다: ${bulkLinks.map(x=>x.name).join(', ')}`);
    await refresh();
  });
  const unmapPerson=alias=>act('mapping',async()=>{
    await post('/projects/'+user.project_id+'/team/unmap',{alias});
    setSuccess(`‘${alias}’ 연결을 해제했습니다.`);await refresh();
  });
  const removeMember=m=>act('remove',async()=>{
    if(!window.confirm(`${accountName(m)}(@${m.username}) 님을 이 프로젝트에서 내보낼까요? 연결된 담당자도 해제됩니다. 새 초대 링크로 다시 참여할 수 있습니다.`))return;
    await post('/projects/'+user.project_id+'/team/remove',{user_id:m.id});
    setSuccess('팀원을 내보냈습니다.');await refresh();
  });
  const switchProject=id=>act('switch',async()=>{
    await post('/projects/select',{project_id:Number(id)});
    window.location.hash="team/"+id;
    setInviteUrl('');setMappingSelections({});await refreshAndNotify();
  });
  const logout=()=>act('logout',async()=>{await post('/auth/logout',{});setInviteUrl('');await refreshAndNotify();});

  // The review screen works without an account, so it never waits for the login check.
  if(!status && mode!=='review') return <section className="panel"><h2>계정 상태 확인 중…</h2>{error && <div role="alert" className="error-notice">{error}</div>}</section>;
  const onColabProxy=/colab|googleusercontent|prod\.colab\.dev/.test(window.location.hostname);
  const notices=<>{error && <div role="alert" className="error-notice">{error}</div>}{success && <div className="info-notice">{success}</div>}</>;

  // ---------- STEP 3: review (no login needed until approval) ----------
  if(mode==='review') return <div className="team-flow">
    {notices}
    <section className="panel">
      <div className="review-context"><div><strong>{reviewBase?`${reviewBase.project_name} · v${reviewBase.version}`:'신규 분석 초안'}</strong>
        {!reviewBase&&parsed&&<small>{parsed.filename}</small>}</div>
        <div className="action-line">{onReturn&&<button className="secondary-button small" onClick={onReturn}>신규 분석 초안으로 돌아가기</button>}
          {onCancelEdit&&<button className="secondary-button small" onClick={onCancelEdit}>편집 취소</button>}</div></div>
      {analysis?.source==='static_demo' && <div className="demo-banner">시연용 분석 데이터입니다. 실제 팀 합의로 간주하지 마세요.</div>}
      {deleted.length>0 && <div className="info-notice" role="status">
        <b>삭제한 업무 {deleted.length}개</b> · 확정 전까지 되돌릴 수 있습니다.
        <div className="action-line" style={{marginTop:8,flexWrap:'wrap'}}>
          <button className="primary-button" onClick={()=>restore(deleted[deleted.length-1])}>↶ 마지막 삭제 되돌리기</button>
          {deleted.slice().reverse().map((entry,i)=><button key={i} className="secondary-button small" onClick={()=>restore(entry)}>
            ↶ {entry.task.title}{entry.task.assignee_name?` (${entry.task.assignee_name})`:''}</button>)}
        </div></div>}
      <PeopleTasks key={scope} tasks={tasks} messagesById={messagesById} editable invalid={invalid} people={candidates} onEdit={update} onRemove={remove} onAdd={add}
        suggest={{enabled:!!user,summary:draftGoal,setGoal,apply:addTasks}} empty={reviewSaved&&!reviewBase?"이 초안은 확정됐습니다. 업무를 추가하거나 새 대화를 분석하세요.":"AI 분석을 하거나 업무를 추가하세요."}/>
      <div className="approval-footer"><div><strong>팀장 최종 승인</strong><p>업무 {tasks.length}개 · 담당 미정 {tasks.filter(t=>!t.assignee_name).length}개 · 마감 미정 {tasks.filter(t=>!t.due_date).length}개</p></div>
        <div className="action-line">
          {pendingReviews>0&&<button className="secondary-button warn-button" onClick={jumpToPending}>⚑ 남은 확인 {pendingReviews}건 → 이동</button>}
          <button className="primary-button" disabled={!!busy||!tasks.length||gate||!status} onClick={()=>{setError('');setSuccess('');setGate(true);}}>✓ 계획 확정 및 버전 저장</button></div></div>
      {gate && status && <ApproveGate draftId={draftId} draftGoal={draftGoal} setGoal={setGoal} reviewBase={reviewBase} analysisSource={reviewBase?'manual':analysis?.source==='static_demo'?'sample':analysis?.partial?'partial':analysis?.cached?'cache':analysis?'live':'manual'} status={status} tasks={tasks} people={candidates} defaultName={defaultProjectName(parsed)} defaultTarget={parsed?.project_id}
        onInvalid={key=>setInvalid({key})} onRefresh={()=>onAuthChange?.(tasks)} onApproved={approved} onCancel={()=>setGate(false)}/>}
    </section>
  </div>;

  // ---------- STEP 4: team ----------
  if(!user) return <div className="team-flow">
    {notices}
    {invite ? <InviteGate token={invite} user={null} onDone={refreshAndNotify} onLogout={logout}/>
      : <section className="panel"><AccountBox title="로그인" defaultTab="login"
          intro="팀장은 3단계에서 계획을 확정하면 계정과 프로젝트가 만들어집니다. 팀원은 팀장에게 받은 초대 링크로 들어오세요."
          onDone={refreshAndNotify}/></section>}
  </div>;

  return <div className="team-flow">
    {invite && <InviteGate token={invite} user={user} onDone={refreshAndNotify} onLogout={logout}/>}
    <section className="panel profile-panel">
      <div>
        <h2>{user.project_name || '참여 중인 프로젝트 없음'}</h2>
        <p className="help-text">{projectName(user)} (@{user.username}) · {user.project_id ? (leader?'팀장':'팀원') : '계정만 있음'}</p>
        {projects.length>1 && <label className="project-switch">프로젝트 전환
          <select value={user.project_id||''} disabled={!!busy} onChange={e=>switchProject(e.target.value)}>
            {projects.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role==='leader'?'팀장':'팀원'} · v{p.version}</option>)}
          </select></label>}
      </div>
      <button className="secondary-button small" disabled={!!busy} onClick={logout}>로그아웃</button>
    </section>
    {notices}
    {!user.project_id && <div className="info-notice">아직 참여 중인 프로젝트가 없습니다. 1~3단계에서 대화를 분석·검토하고 확정하면 새 프로젝트가 만들어집니다. 다른 팀에 참여하려면 그 팀장에게 초대 링크를 받으세요.</div>}
    {leader && <section className="panel"><div className="panel-title"><div><h2>팀원 초대 및 담당자 연결</h2><p>초대 링크를 만든 뒤 <b>사람별 링크</b>를 각자에게 보내면, 가입하는 순간 담당 업무가 자동으로 연결됩니다. 공용 링크로 들어온 팀원만 아래에서 연결해 주세요.</p></div></div>
      <div className="action-line"><button className="primary-button" disabled={!!busy||!plan?.version} onClick={createInvite}>+ 팀원 초대 링크 생성</button><button className="secondary-button" onClick={()=>act('refresh',refresh)}>팀원 목록 새로고침</button></div>
      {onColabProxy && !publicUrl && <div className="error-notice">지금 주소는 코랩 전용 주소라 다른 사람은 구글 로그인 때문에 열 수 없습니다. 노트북 5번 셀이 출력한 <b>공개 주소(trycloudflare.com)</b>로 접속해서 초대 링크를 만드세요.</div>}
      {!!inviteUrl && <PersonInvites url={inviteUrl} names={planPeople.filter(name=>!roster?.mappings.some(m=>nameKey(m.alias)===nameKey(name)))} onCopied={setSuccess}/>}
      {!!inviteUrl && <div className="invite-link"><label>공용 링크 (이름을 직접 고름)<input readOnly value={inviteUrl}/></label><button className="secondary-button small" onClick={()=>act('copy',async()=>{try{await navigator.clipboard.writeText(inviteUrl);setSuccess('초대 링크를 복사했습니다.');}catch{throw Error('링크 입력란에서 주소를 선택해 복사해 주세요.');}})}>복사</button></div>}
      <div className="result-heading"><h3>참여 계정 <span>{roster?.members.length||0}/8명</span></h3></div>
      <div className="member-pills">{roster?.members.map(m=><span key={m.id}>
        {projectName(m)} · {m.role==='leader'?'팀장':'팀원'}
        {m.role!=='leader' && <button className="danger-link" style={{marginLeft:6}} disabled={!!busy} onClick={()=>removeMember(m)}>내보내기</button>}</span>)}</div>
      {plan?.version ? <>
        <h3 className="subsection-title">담당자 연결 <small>{planPeople.filter(name=>roster?.mappings.some(m=>nameKey(m.alias)===nameKey(name))).length}/{planPeople.length}</small></h3>
        {bulkLinks.length>0&&<div className="bulk-link"><span>가입할 때 고른 카톡 이름이 계획 속 담당자 이름과 <b>똑같은 팀원 {bulkLinks.length}명</b>: {bulkLinks.map(x=>x.name).join(', ')}</span>
          <button className="primary-button" disabled={!!busy} onClick={linkAll}>✓ {bulkLinks.length}명 모두 연결</button></div>}
        <div className="mapping-heading"><span>대화 속 담당자</span><span>연결할 계정</span><span>상태 / 동작</span></div>
        {!planPeople.length && <p className="help-text">확정 계획에 담당자가 지정된 업무가 없습니다.</p>}
        {planPeople.map(name=>{
          const mapped=roster?.mappings.find(m=>nameKey(m.alias)===nameKey(name));
          const mappedMember=roster?.members.find(m=>m.id===mapped?.user_id);
          const usedIds=new Set((roster?.mappings||[]).filter(m=>nameKey(m.alias)!==nameKey(name)).map(m=>m.user_id));
          const options=(roster?.members||[]).filter(m=>!usedIds.has(m.id));
          const suggested=options.find(m=>nameKey(m.kakao_name)===nameKey(name));
          const selection=mappingSelections[name];
          const selected=options.find(m=>String(m.id)===String(selection?.id??mappedMember?.id??suggested?.id??''));
          const differs=!!selected && nameKey(selected.kakao_name)!==nameKey(name);
          const alreadyLinked=!!mapped && mapped.user_id===selected?.id;
          const select=(id,confirmed=false)=>setMappingSelections(prev=>({...prev,[name]:{id,confirmed}}));
          return <article className="mapping-row" key={name}>
            <b className="mapping-name">{name}</b>
            <div className="mapping-select"><select aria-label={`${name} 담당 계정`} value={selected?.id ?? ''} onChange={e=>select(e.target.value)}>
              <option value="">계정 선택</option>
              {options.map(m=><option value={m.id} key={m.id}>{projectName(m)} @{m.username} · {m.role==='leader'?'팀장':'팀원'}</option>)}
            </select>{selected&&projectName(selected).length+selected.username.length>20&&<small>{projectName(selected)} @{selected.username}</small>}</div>
            <span className={'mapping-state status-badge '+(mapped?'ready':'warn')}>{mapped?'연결됨':selected&&differs?'확인 필요':'연결 필요'}</span>
            <div className="mapping-actions">
              {selected&&!alreadyLinked&&<button className="secondary-button small" disabled={!!busy||(differs&&!selection?.confirmed)} onClick={()=>mapPerson(name,selected,mappedMember)}>{mapped?'연결 변경':'연결 확인'}</button>}
              {mapped && <button className="danger-link" disabled={!!busy} onClick={()=>{if(window.confirm('연결을 해제하면 해당 계정의 업무와 파일 접근이 중단됩니다. 해제할까요?'))unmapPerson(name);}}>연결 해제</button>}
            </div>
            {mappedMember&&!alreadyLinked&&<small className="mapping-confirm">현재 연결 · {projectName(mappedMember)} @{mappedMember.username}</small>}
            {differs&&!alreadyLinked && <label className="checkbox-line mapping-confirm"><input type="checkbox" checked={!!selection?.confirmed} onChange={e=>select(String(selected.id),e.target.checked)}/>
                대화방 이름 ‘{selected.kakao_name||'미설정'}’과 다릅니다. 동일인임을 확인했습니다.</label>}
          </article>;
        })}
      </> : <div className="info-notice">먼저 3단계에서 계획을 확정해야 초대할 수 있습니다.</div>}
    </section>}
    {user.project_id && <section className="panel"><div className="panel-title"><div><h2>내 업무 조회</h2><p>팀장이 승인하고 계정과 연결된 업무만 표시됩니다.</p></div><button className="secondary-button small" onClick={()=>act('refresh',refresh)}>새로고침</button></div>
      <div className="info-notice">최신 확정 버전: <b>{mine?.version||'없음'}</b> · {mine?.mapping_verified?`‘${mine.aliases.join(', ')}’ 이름으로 연결됐습니다.`:'아직 팀장이 내 카톡 이름과 계정 연결을 확인하지 않았습니다.'}</div>
      {(mine?.tasks||[]).map(t=><button key={t.id} className="v-taskrow" onClick={()=>openTask(user.project_id,t.id)}><span>{t.title}<small>{t.due_date||'마감 미정'}</small></span><b>{({PENDING_REVIEW:'검토 대기',CHANGES_REQUESTED:'수정 요청',COMPLETED:'완료'})[t.status]||'할 일'} ›</b></button>)}
      {!mine?.tasks?.length&&<p>현재 연결된 확정 업무가 없습니다. 팀장에게 담당자 연결을 확인해 주세요.</p>}
    </section>}
  </div>;
}
