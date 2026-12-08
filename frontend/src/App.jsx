import {pendingKey,routeProject,validPlan} from './reviewContext.js';
import Icon from './Icon.jsx';
import AnalysisAction from './AnalysisAction.jsx';
import {withDraftKeys} from './suggestions.js';
import {prepareTransfer,restoreNames,transferHits} from './privacy.js';
import BoardView from './BoardView.jsx';
import {api} from './api.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { browserSessionStorage, readWorkspace, saveWorkspace } from './sessionStore.js';
import PeopleTasks from './PeopleTasks.jsx';
import TeamFlow from './TeamFlow.jsx';
import TopAccount from './TopAccount.jsx';
import TopTools from './TopTools.jsx';
import {chatToParsed} from './teamTools.js';
import {teamRoleHints} from './board.js';
import {PROJECT_MENU,projectScreens as menuScreens,menuActive} from './menu.js';
import {setAiConsentUser,aiConsented,rememberAiConsent} from './aiConsent.js';
import SectionTabs from './Tabs.jsx';

const WORK_LABELS = { WORK: '업무 관련', CHAT: '일반 대화', REVIEW: '확인 필요' };
const API_BASE = '/api';
const POLL_MS = 1500;
const MESSAGE_PAGE = 300;           // render long chats in pages, not all at once
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function formatTime(message) {
  if (message.timestamp) {
    const parts = message.timestamp.split('T');
    return `${parts[0]}  ${parts[1].slice(0,5)}`;
  }
  return message.raw_time ? `날짜 미확인 · ${message.raw_time}` : '시간 미확인';
}

async function jsonResponse(response) {
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('서버 응답을 읽을 수 없습니다. 백엔드 실행 상태를 확인해 주세요.'); }
  if (!response.ok) {
    const detail = data?.detail;
    const text = typeof detail === 'string' ? detail
      : Array.isArray(detail) ? detail.map(d => d?.msg).filter(Boolean).join(', ') : '';
    throw Object.assign(new Error(text || '요청에 실패했습니다.'),{status:response.status});
  }
  return data;
}

// v9: project screens. 'soon' items are shown greyed in the menu until they are built.
const boardViews=['home','dashboard','task','chat','kanban','submit','schedule','files','stats','roles','minutes'];
function route(){
  const [view,p,t]=window.location.hash.slice(1).split('/');
  return {view:[...boardViews,'workspace','analysis','review','edit','team'].includes(view)?view:null,p:Number(p)||null,t:Number(t)||null};
}

export default function App(){
  const [auth,setAuth]=useState(undefined),[error,setError]=useState('');
  const refresh=async(guestDraft)=>{
    try{
      const st=await api('/auth/status');
      clearPreviousAccount(st.user);
      if(st.user && guestDraft?.draftId){
        saveWorkspace(browserSessionStorage(st.user.id),guestDraft);
      }
      // v8.2 (B-3): the menu shows plan-making steps to leaders and to accounts without a project.
      const user=st.user&&{...st.user,projects:st.projects.map(p=>({id:p.id,name:p.name,role:p.role})),leads_any:st.projects.some(p=>p.role==='leader'),has_projects:st.projects.length>0};
      setAuth(user);setError('');return user;
    }
    catch(e){setError(e.message);setAuth(undefined);}
  };
  useEffect(()=>{
    refresh();const check=()=>refresh();window.addEventListener('focus',check);
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('teamplan-auth'):null;
    if(channel)channel.onmessage=check;
    return()=>{window.removeEventListener('focus',check);channel?.close();};
  },[]);
  const notify=async(guestDraft)=>{
    const user=await refresh(guestDraft);
    if(typeof BroadcastChannel==='function'){const c=new BroadcastChannel('teamplan-auth');c.postMessage('refresh');c.close();}
    return user;
  };
  function clearPreviousAccount(auth){
    const id=String(auth?.id||'guest');
    try{
      const previous=sessionStorage.getItem('teamplan-owner');
      if(previous!==id){for(const key of Object.keys(sessionStorage)){if(key.startsWith('teamplan-ai:workspace:'))sessionStorage.removeItem(key);}}
      sessionStorage.setItem('teamplan-owner',id);
    }catch{}
  }
  if(auth===undefined)return <main className="v-boot"><h1>TeamPlan AI</h1><p>{error||'계정을 확인하고 있습니다.'}</p>{error&&<button onClick={refresh}>다시 연결</button>}</main>;
  return <Workspace key={auth?.id||'guest'} authUser={auth} onAuth={notify}/>;
}

function Workspace({authUser,onAuth}) {
  setAiConsentUser(authUser?.id);   // v9.6: screens below read this account's remembered AI consent
  const inputRef = useRef(null);
  const store=()=>browserSessionStorage(authUser?.id);
  const [restored] = useState(() => readWorkspace(store()));
  const [parsed, setParsed] = useState(restored?.parsed ?? null);
  const [analysis, setAnalysis] = useState(restored?.analysis ?? null);
  const [reviewDraft, storeReviewDraft] = useState(()=>withDraftKeys(restored?.reviewDraft ?? (restored?.reviewSaved?null:restored?.analysis?.tasks?.map(t=>({...t,approved_evidence_summary:t.evidence_summary||'',reviewed:!t.needs_review,source:'ai'})))));
  const setReviewDraft=next=>storeReviewDraft(prev=>withDraftKeys(typeof next==='function'?next(prev):next));
  const [unappliedAnalysis,setUnappliedAnalysis]=useState(null);
  const [aiStatus, setAiStatus] = useState(null);
  const [isSample, setIsSample] = useState(restored?.isSample ?? false);
  const [busy, setBusy] = useState('');
  const [drag, setDrag] = useState(false);
  const [transferEdits,setTransferEdits]=useState({});
  const [page,setPage]=useState(0);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).has('invite') ? 'team' : (route().view || 'home'));
  const [target,setTarget]=useState(()=>routeProject(view,route().p,authUser?.project_id));
  const [taskId,setTaskId]=useState(()=>route().t);
  const [draftId,setDraftId]=useState(()=>restored?.draftId||crypto.randomUUID());
  const [draftGoal,setDraftGoal]=useState(restored?.draftGoal||'');
  const [draftDeleted,setDraftDeleted]=useState(restored?.draftDeleted||[]);
  const [reviewSaved,setReviewSaved]=useState(restored?.reviewSaved||false);
  const [edit,setEdit]=useState(()=>restored?.edit ? {...restored.edit,tasks:withDraftKeys(restored.edit.tasks)}:null);
  const [editAccess,setEditAccess]=useState(null);
  const [replaceEdit,setReplaceEdit]=useState(null);
  const [editError,setEditError]=useState('');
  const [editAttempt,setEditAttempt]=useState(0);
  const editing=view==='edit';
  const activeEdit=editing&&edit?.base.project_id===target&&editAccess===target?edit:null;
  useEffect(()=>{
    if(!editing||!target||!authUser)return;
    let active=true;
    setEditAccess(null);setEditError('');
    // Hold a previous edit while the user decides whether to replace it.
    if(edit && edit.base.project_id!==target&&replaceEdit!==target)return;
    api('/projects/'+target+'/plans/current').then(base=>{
      if(!active)return;
      if(!validPlan(base,target))throw Error('확정된 계획과 기준 버전을 확인할 수 없습니다.');
      setEdit(previous=>previous?.base.project_id===target&&previous.dirty?previous:
        {base,tasks:withDraftKeys(base.tasks),goal:base.project_summary||'',deleted:[],dirty:false});
      setEditAccess(target);
    }).catch(e=>{if(active)setEditError(e.message);});
    return ()=>{active=false;};
  },[editing,target,authUser?.id,edit?.base.project_id,editAttempt,replaceEdit]);
  function updateEdit(patch){
    setEdit(prev=>prev?.base.project_id===target?{...prev,...patch(prev),dirty:true}:prev);
  }
  function resetNewReview(){
    setReviewDraft(null);setDraftDeleted([]);setDraftGoal('');setReviewSaved(false);setDraftId(crypto.randomUUID());
  }
  function mayReplaceDraft(){
    try{return !authUser||!sessionStorage.getItem(pendingKey(authUser.id,draftId));}catch{return true;}
  }
  useEffect(()=>{
    if(!authUser||!restored?.reviewDraft||restored.draftId||restored.migrated)return;
    try{
      const legacy='teamplan-ai:workspace:pending:'+authUser.id;
      const payload=sessionStorage.getItem(legacy);
      const key=pendingKey(authUser.id,draftId);
      if(payload&&!sessionStorage.getItem(key)){
        sessionStorage.setItem(key,payload);sessionStorage.removeItem(legacy);
      }
    }catch{}
  },[]);
  const [savedProject,setSavedProject]=useState(null);
  const [menuOpen,setMenuOpen]=useState(false);
  const navigate=(screen,p=null,t=null)=>{
    p=routeProject(screen,p,authUser?.project_id);
    if(screen!=='edit'||p!==target)setEditAccess(null);
    setMenuOpen(false);setTarget(p);setTaskId(t);setView(screen);
    window.location.hash=[screen,p,t].filter(Boolean).join('/');
    window.scrollTo(0,0);   // v9.1: a new screen starts at its title, not under the sticky top bar
  };
  useEffect(()=>{
    const sync=()=>{const r=route();setView(r.view||'home');setTarget(routeProject(r.view||'home',r.p,authUser?.project_id));setTaskId(r.t);window.scrollTo(0,0);};
    window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync);
  },[authUser?.project_id]);
  const openEdit=id=>{
    if(edit&&edit.base.project_id!==id){
      if(edit.dirty&&!window.confirm('저장하지 않은 기존 편집을 새 대상이 열리면 대체할까요?'))return;
      setReplaceEdit(id);
    }
    navigate('edit',id);
  };
  const leaveEdit=()=>{
    if(edit?.dirty&&!window.confirm('이 프로젝트의 저장하지 않은 편집을 지울까요?'))return;
    setEdit(null);setEditAccess(null);navigate('home');
  };
  const [storageWarning, setStorageWarning] = useState('');
  const [progress, setProgress] = useState(null);   // { done, total } while analysing
  const [visibleCount, setVisibleCount] = useState(MESSAGE_PAGE);
  const activeAnalysis = useRef(null);
  const [analysisState,setAnalysisState]=useState({kind:'idle',text:''});
  const [authTick, setAuthTick] = useState(0);          // bumps when someone logs in/out anywhere
  const [statView, setStatView] = useState(null);       // WORK | CHAT | REVIEW: messages shown under the counters
  const [statCount, setStatCount] = useState(MESSAGE_PAGE);

  // Save only to this browser tab, and only after state changes.
  // External AI transfer consent must be checked again after refresh.
  useEffect(() => {
    const saved = saveWorkspace(store(), {parsed,analysis,isSample,view,reviewDraft,edit,draftId,draftGoal,draftDeleted,reviewSaved});
    setStorageWarning(saved ? '' : '브라우저 임시 저장 공간이 부족하거나 차단되어 새로고침 후 복원할 수 없습니다. 필요한 결과는 JSON으로 저장해 주세요.');
  }, [parsed,analysis,isSample,view,reviewDraft,edit,draftId,draftGoal,draftDeleted,reviewSaved]);

  const [appVersion,setAppVersion]=useState('');   // v9.3: shown under the logo
  useEffect(()=>{fetch(`${API_BASE}/health`).then(r=>r.json()).then(h=>setAppVersion(h.version||'')).catch(()=>{});},[]);
  useEffect(() => {
    fetch(`${API_BASE}/status`).then(jsonResponse).then(setAiStatus).catch(() => setAiStatus({ ai_configured: false, offline: true }));
  }, []);

  const messages = parsed?.messages || [];
  const transfer=useMemo(()=>prepareTransfer(parsed?.messages||[],transferEdits),[parsed,transferEdits]);
  const nameHits=useMemo(()=>transferHits(parsed?.messages||[]),[parsed]);
  const nameHitCount=Object.values(nameHits).reduce((n,list)=>n+list.length,0);
  const messagesById = useMemo(() => new Map(messages.map(m => [m.id, m])), [messages]);
  const labels = useMemo(() => new Map((analysis?.classifications || []).map(c => [c.message_id, c.label])), [analysis]);
  const filtered = useMemo(() => messages.filter(m => {
    const keyword = `${m.speaker} ${m.content}`.toLowerCase();
    return keyword.includes(query.toLowerCase()) && (filter === 'ALL' || labels.get(m.id) === filter);
  }), [messages, query, filter, labels]);
  useEffect(() => { setVisibleCount(MESSAGE_PAGE); }, [query, filter, parsed]);
  useEffect(() => { setStatView(null); }, [analysis]);
  useEffect(() => { setStatCount(MESSAGE_PAGE); }, [statView]);
  const reasons = useMemo(() => new Map((analysis?.classifications || []).map(c => [c.message_id, c.reason])), [analysis]);
  const statMessages = useMemo(() => statView ? messages.filter(m => labels.get(m.id) === statView) : [], [statView, messages, labels]);
  const counters = useMemo(() => ({
    WORK: (analysis?.classifications || []).filter(x => x.label === 'WORK').length,
    CHAT: (analysis?.classifications || []).filter(x => x.label === 'CHAT').length,
    REVIEW: (analysis?.classifications || []).filter(x => x.label === 'REVIEW').length,
  }), [analysis]);

  async function importFile(file, demo=false) {
    if (!file || busy) return;
    if(!mayReplaceDraft()){setError('저장 결과가 확인되지 않은 요청이 있습니다. 팀장 검토에서 먼저 확인해 주세요.');return;}
    if((parsed||reviewDraft?.length)&&!window.confirm('새 TXT로 현재 신규 분석 초안을 교체할까요?')){if(inputRef.current)inputRef.current.value='';return;}
    setError('');
    // Don't wipe the prior upload until the replacement parses successfully.
    if (!file.name.toLowerCase().endsWith('.txt')) { setError('TXT 파일만 업로드할 수 있습니다.'); return; }
    if (file.size > 1024*1024) { setError('파일 크기는 1MB 이하여야 합니다.'); return; }
    setBusy('parse');
    try {
      const data = new FormData(); data.append('file', file);
      const response = await fetch(`${API_BASE}/parse`, { method: 'POST', body: data });
      const nextParsed = await jsonResponse(response);
      // Only a successfully parsed *new* file replaces the current draft.
      setPage(0);setTransferEdits({});setParsed(nextParsed); setAnalysis(null); setUnappliedAnalysis(null); setAnalysisState({kind:'idle',text:''}); resetNewReview(); setIsSample(demo);
      setConsent(false); setQuery(''); setFilter('ALL'); navigate('workspace',target);
    } catch (e) { setError(`${e.message} 기존 대화와 분석 결과는 유지했습니다.`); }
    finally { setBusy(''); if (inputRef.current) inputRef.current.value = ''; }
  }

  async function loadSample() {
    setError('');
    try {
      const r = await fetch('/sample_chat.txt');
      if (!r.ok) throw new Error('샘플 파일을 불러오지 못했습니다.');
      const blob = await r.blob();
      await importFile(new File([blob], 'sample_chat.txt', { type: 'text/plain' }), true);
    } catch (e) { setError(e.message); }
  }

  // v8.2: the leader sends a project's team chat to the usual upload -> AI analysis -> review flow.
  function importChat(chat) {
    if (busy) return;
    if(!mayReplaceDraft()){setError('저장 결과가 확인되지 않은 요청이 있습니다. 팀장 검토에서 먼저 확인해 주세요.');navigate('workspace');return;}
    if((parsed||reviewDraft?.length)&&!window.confirm((chat.source==='minutes'?'회의록':'팀 채팅')+'으로 현재 신규 분석 초안을 교체할까요?'))return;
    // v9.2: meeting minutes arrive already in the parsed shape (source 'minutes')
    setPage(0);setTransferEdits({});setParsed(chat.source==='minutes'?chat:chatToParsed(chat));setAnalysis(null);setUnappliedAnalysis(null);setAnalysisState({kind:'idle',text:''});resetNewReview();setIsSample(false);
    setConsent(false);setQuery('');setFilter('ALL');setError('');navigate('workspace');
  }

  async function runAnalysis(forceRefresh = false) {
    if (!parsed || !aiStatus?.ai_configured || !consentOk || busy || activeAnalysis.current) return;
    if(!mayReplaceDraft()){setAnalysisState({kind:'error',text:'팀장 검토에서 먼저 저장 결과를 확인해 주세요.'});return;}
    if (forceRefresh && !window.confirm('새 분석에 성공하면 현재 분석 결과와 검토 초안이 새 후보로 바뀝니다. 계속할까요?')) return;
    const run={cancelled:false};
    activeAnalysis.current=run;
    setBusy('analyze'); setProgress(null); setAnalysisState({kind:'running',text:''});
    try {
      // v9.1: a chat or minutes from a project also sends each speaker's role tags under the pseudonym (owner hints)
      const team_roles=parsed?.project_id?await api('/projects/'+parsed.project_id+'/dashboard').then(d=>teamRoleHints(d.members,messages,transfer)).catch(()=>[]):[];
      const start = await jsonResponse(await fetch(`${API_BASE}/analyze`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: transfer, force_refresh: forceRefresh, consent_version:'v5-reviewed', ...(team_roles.length?{team_roles}:{}) }),
        signal:AbortSignal.timeout(20000),
      }));
      run.id=start.job_id;
      if(run.cancelled)await requestCancel(run);
      let failures=0;
      const deadline=Date.now()+30*60*1000;
      while(true){
        if(Date.now()>deadline)throw Error('분석 시간이 너무 오래 걸립니다. 대화를 나누어 다시 시도해 주세요.');
        let job;
        try{
          job=await jsonResponse(await fetch(`${API_BASE}/analyze/${start.job_id}`,{signal:AbortSignal.timeout(15000)}));
          failures=0;
        }catch(e){
          if(++failures>=4||[401,403,404].includes(e.status))throw e;
          await sleep(POLL_MS);continue;
        }
        if(job.status==='cancelled'){
          setAnalysisState({kind:'cancelled',text:'분석을 취소했습니다. 기존 대화와 초안은 유지됩니다.'});break;
        }
        if(job.status==='running'){
          setProgress({done:job.done,total:job.total});await sleep(POLL_MS);continue;
        }
        if(job.status!=='done')throw Error(job.error||'분석에 실패했습니다.');
        if(run.cancelled){
          setAnalysisState({kind:'cancelled',text:'취소 요청 이후에 도착한 결과는 반영하지 않았습니다.'});break;
        }
        // Pseudonyms are only for the trip to the AI: every text shown or saved gets the real names back.
        const originalNames=new Map(transfer.map((m,i)=>[m.speaker,messages[i].speaker]));
        const result=restoreNames(job.result,originalNames);
        setAnalysis(result);
        const candidates=result.tasks.map(t=>({...t,approved_evidence_summary:t.evidence_summary||'',
          reviewed:!t.needs_review,source:'ai'}));
        const retain=reviewDraft?.length&&(job.result.partial||job.result.cached);
        if(retain)setUnappliedAnalysis(candidates);
        else{resetNewReview();setReviewDraft(candidates);setUnappliedAnalysis(null);}
        const completed=job.result.partial?'일부 구간만 분석됐습니다. 결과와 원문을 확인해 주세요.':job.result.cached?'저장된 분석 결과를 불러왔습니다.':'분석을 완료했습니다.';
        setAnalysisState({kind:'done',text:completed});
        if(['workspace','analysis','review'].includes(route().view))navigate('analysis');
        break;
      }
    }catch(e){
      const detail=e.name==='TimeoutError'?'서버 응답 시간이 초과됐습니다.':e instanceof TypeError?'서버에 연결하지 못했습니다.':e.message;
      const next=e.status===401?'로그인 후 다시 실행하세요.':e.status===403?'계정의 AI 권한과 요청 주소를 확인하세요.':e.status===429?'사용 한도를 확인하고 다시 시도하세요.':'원인을 확인한 뒤 다시 시도하세요.';
      setAnalysisState({kind:'error',text:`${detail} ${next} 이전 분석 결과와 초안은 유지됩니다.`});
    }finally{activeAnalysis.current=null;setProgress(null);setBusy('');}
  }

  async function requestCancel(run){
    try{await api('/analyze/'+run.id,{method:'DELETE',signal:AbortSignal.timeout(10000)});}
    catch{setAnalysisState({kind:'cancelling',text:'서버의 취소 확인을 받지 못했습니다. 도착한 결과는 초안에 반영하지 않습니다.'});}
  }
  function cancelAnalysis(){
    const run=activeAnalysis.current;
    if(!run||run.cancelled)return;
    run.cancelled=true;setAnalysisState({kind:'cancelling',text:''});
    if(run.id)requestCancel(run);
  }
  // v9.6: consent given once (remembered per account) counts; the checkbox is only shown the first time
  const consentOk=consent||aiConsented();
  // v9.6: a draft that came from a project's team chat or minutes adds tasks to that project, not a new one
  // (only until it is saved: afterwards the sidebar and the upload box go back to 'new project')
  const addingTo=!reviewSaved&&parsed?.project_id&&['team_chat','minutes'].includes(parsed.source)?{id:parsed.project_id,name:parsed.room,from:parsed.source==='minutes'?'회의록':'팀 채팅'}:null;
  const analysisAction=reanalyze=><AnalysisAction busy={busy} consent={consentOk} status={aiStatus} progress={progress}
    state={analysisState} reanalyze={reanalyze} onRun={()=>runAnalysis(reanalyze)} onCancel={cancelAnalysis}/>;

  function clearDraft() {
    if (busy || !mayReplaceDraft() || !window.confirm('이 탭에 보관한 TXT 대화와 분석 결과를 모두 지울까요? 이 작업은 되돌릴 수 없습니다.')) return;
    setPage(0);setTransferEdits({});setParsed(null); setAnalysis(null); setUnappliedAnalysis(null); setAnalysisState({kind:'idle',text:''}); resetNewReview(); setIsSample(false); setConsent(false);
    setQuery(''); setFilter('ALL'); navigate('workspace',target); setError('');
  }


  function exportJSON() {
    if (!analysis) return;
    const blob = new Blob([JSON.stringify({
      notice: '팀장 승인을 거치지 않은 미확정 분석 초안',
      analysis, messages, filename: parsed?.filename,
    }, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href=url; anchor.download='teamplan-analysis-draft.json'; anchor.click();
    URL.revokeObjectURL(url);
  }

  // v9: the project the sidebar's project area shows: the open one, else the last one opened in this tab.
  const projects=authUser?.projects||[];
  const projectKey='teamplan-v9:project:'+(authUser?.id||'guest');
  const [lastProject,setLastProject]=useState(()=>{try{return Number(sessionStorage.getItem(projectKey))||null;}catch{return null;}});
  useEffect(()=>{
    if(target&&projects.some(p=>p.id===target)){setLastProject(target);try{sessionStorage.setItem(projectKey,String(target));}catch{}}
  },[target,projects.length]);
  const current=[target,lastProject,authUser?.project_id].find(id=>id&&projects.some(p=>p.id===id))||projects[0]?.id||null;
  const currentProject=projects.find(p=>p.id===current);
  const projectScreens=menuScreens();
  const foldKey='teamplan-v9:sidebar';
  const [folds,setFolds]=useState(()=>{try{return JSON.parse(localStorage.getItem(foldKey))||{};}catch{return {};}});
  // B-3: members only see what they use; the plan steps stay visible while a draft is open.
  const planMenu=!authUser||authUser.leads_any||!authUser.has_projects||['workspace','analysis','review','edit'].includes(view)||!!parsed||!!reviewDraft?.length;
  // v9.1: the open project's menu comes first; both sections fold (remembered in this browser).
  // The plan-making steps stay open while you are in them, and start folded once you have a project.
  const creating=['workspace','analysis','review','edit'].includes(view);
  const createOpen=creating||(folds.create??!currentProject), projectOpen=folds.project??true;
  const fold=(key,open)=>setFolds(f=>{const next={...f,[key]:!open};try{localStorage.setItem(foldKey,JSON.stringify(next));}catch{}return next;});
  const createSection=<><button className="side-section side-toggle" aria-expanded={createOpen} disabled={creating&&createOpen} onClick={()=>fold('create',createOpen)}>
      <span>{addingTo?'대화로 업무 추가':'새 프로젝트 만들기'}</span><span className="caret" aria-hidden="true">{createOpen?'▾':'▸'}</span></button>
    {createOpen&&<nav className="side-steps" aria-label={addingTo?'대화로 업무 추가 단계':'새 프로젝트 만들기 단계'}>
      {[['workspace','대화 업로드','file'],['analysis','AI 분석 결과','spark'],['review','팀장 검토 · 확정','check']].map(([screen,label,icon],i)=>
        <button key={screen} className={'side-item '+(view===screen?'active':'')} onClick={()=>navigate(screen,target)}><Icon name={icon}/> {i+1}. {label}</button>)}
    </nav>}</>;
  const projectSection=currentProject&&<><button className="side-section side-toggle" aria-expanded={projectOpen} onClick={()=>fold('project',projectOpen)}>
      <span>프로젝트 진행</span><span className="caret" aria-hidden="true">{projectOpen?'▾':'▸'}</span></button>
    {projectOpen&&<><div className="side-project">{projects.length>1?<label><small>지금 보는 프로젝트</small>
        <select value={current} onChange={e=>navigate(projectScreens.includes(view)?view:'dashboard',Number(e.target.value))}>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        :<><small>지금 보는 프로젝트</small><b>{currentProject.name}</b></>}</div>
      <nav aria-label="프로젝트 메뉴">{PROJECT_MENU.map(([screen,label,icon,soon])=>soon
        ?<div key={screen} className="side-item soon" aria-disabled="true" title={soon+'에서 열릴 화면입니다.'}><Icon name={icon}/> {label}<span className="soon-badge">{soon} 예정</span></div>
        :<button key={screen} className={'side-item '+(menuActive(screen,view)?'active':'')} onClick={()=>navigate(screen,current)}><Icon name={icon}/> {label}</button>)}
      </nav></>}</>;
  return <div className="app-layout">
    <aside className={"sidebar "+(menuOpen?"mobile-open":"")}>
      <div className="brand"><div className="brand-icon"><Icon name="spark"/></div><div><strong>TeamPlan <span>AI</span></strong><small>대화에서 실행 계획까지{appVersion?` · v${appVersion}`:''}</small></div></div>
      <button className={'side-item '+(view==='home'?'active':'')} onClick={()=>navigate('home')}><Icon name="home"/> 내 프로젝트</button>
      {currentProject&&projectSection}
      {planMenu&&createSection}
      {!currentProject&&<button className={'side-item '+(view==='team'?'active':'')} onClick={()=>navigate('team',target)}><Icon name="team"/> 팀원 관리 · 내 업무</button>}
    </aside>

    <main className="main-content">
      <div className="topbar"><button className="v-menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(!menuOpen)}><Icon name="menu"/> 메뉴</button>{authUser&&<TopTools project={currentProject?current:null} projectName={currentProject?.name} navigate={navigate} tick={authTick}/>}<TopAccount projectId={target} tick={authTick} onChange={async()=>{setAuthTick(t=>t+1);await onAuth();}} onOpenTeam={() => navigate('team',target)}/></div>
      {boardViews.includes(view)?<BoardView savedProject={savedProject} key={[view,target,taskId,authTick].join(':')} view={view} p={target} t={taskId} user={authUser} onAuth={onAuth} navigate={navigate} onNew={()=>navigate('workspace')} onEditPlan={openEdit} team={p=>navigate('team',p)} onChatAnalyze={importChat}/>:<>
      <header className="workspace-heading"><h1>{{workspace:addingTo?'가져온 대화 확인':'대화 업로드',analysis:'AI 분석 결과',review:addingTo?'검토 후 업무 추가':'팀장 검토 및 확정',edit:'기존 계획 수정',team:'팀원'}[view]}</h1>
        {view==='team'&&currentProject&&<SectionTabs label="팀원 화면" current="team" onPick={v=>navigate(v,current)} tabs={[['roles','팀원 현황'],['team',currentProject.role==='leader'?'초대 · 연결':'내 업무']]}/>}
        {['workspace','analysis','review'].includes(view)&&<nav className="workflow" aria-label="계획 작성 단계">
          {[['workspace','대화 업로드'],['analysis','AI 분석'],['review','검토 및 확정']].map(([screen,label],i)=><button key={screen} aria-current={view===screen?'step':undefined} onClick={()=>navigate(screen,target)}><span>{i+1}</span>{label}</button>)}
        </nav>}</header>
      {addingTo&&['workspace','analysis','review'].includes(view)&&<div className="context-banner" role="note">
        <span><b>‘{addingTo.name}’에 업무 추가 중</b> · {addingTo.from}에서 가져온 대화입니다. 새 프로젝트를 만드는 것이 아니라, 검토를 마치면 이 프로젝트의 기존 계획 뒤에 업무가 더해집니다.</span>
        <span className="action-line"><button className="secondary-button small" onClick={()=>navigate(addingTo.from==='회의록'?'minutes':'chat',addingTo.id)}>‹ 소통 · 회의록으로</button>
          <button className="secondary-button small" disabled={!!busy} onClick={clearDraft} title="가져온 대화와 분석 결과를 지우고 TXT 업로드 화면으로 갑니다">새 TXT로 새 프로젝트 만들기</button></span></div>}

      
      {aiStatus?.offline && <div className="info-notice">백엔드 서버가 연결되지 않았습니다. 먼저 <code>uvicorn main:app --reload</code>을 실행해 주세요.</div>}
      {restored?.migrated&&view==='review'&&<p className="info-notice">이전 버전의 확정 프로젝트 편집은 별도로 복원했습니다. 기존 분석에서 복구할 수 없는 수동 변경은 표시되지 않습니다.</p>}
      {storageWarning && <div className="error-notice" role="alert"><span>!</span><div>{storageWarning}</div></div>}
      {parsed && ['workspace','analysis'].includes(view) && <div className="session-notice"><div><strong>현재 탭의 작업 내용 임시 보관</strong><span>새로고침해도 TXT·분석 결과를 복원합니다. 서버나 DB에는 저장하지 않습니다. 공용 PC·개인정보 포함 대화는 주의하세요. 탭 종료·브라우저 설정에 따라 사라질 수 있습니다.</span></div><button className="secondary-button small" disabled={!!busy} onClick={clearDraft}>대화·결과 지우기</button></div>}
      {parsed&&view==='workspace'&&<section className="stats-grid">
        <div className="stat-card"><span className="stat-symbol blue">▤</span><small>불러온 메시지</small><strong>{parsed?.message_count ?? 0}<em>개</em></strong></div>
        <div className="stat-card"><span className="stat-symbol violet">♙</span><small>참여한 화자</small><strong>{parsed?.speakers.length ?? 0}<em>명</em></strong></div>
        <div className="stat-card"><span className="stat-symbol amber">✦</span><small>추출된 업무 후보</small><strong>{analysis?.tasks?.length ?? 0}<em>개</em></strong></div>
        <div className="stat-card"><span className="stat-symbol green">✓</span><small>처리 상태</small><strong className="state-word">{busy ? '처리 중' : analysis ? '분석 완료' : parsed ? '파싱 완료' : '준비 중'}</strong></div>
      </section>}

      <div className="content-grid">
        <div className="primary-column">
          {editing&&!activeEdit ? <section className="panel">
            {edit?.base.project_id&&edit.base.project_id!==target&&replaceEdit!==target?<><p>‘{edit.base.project_name}’의 편집 초안이 보관되어 있습니다.</p>
              <div className="action-line"><button className="secondary-button" onClick={()=>openEdit(edit.base.project_id)}>편집 초안으로 돌아가기</button>
              <button className="secondary-button" onClick={()=>{if(!edit.dirty||window.confirm('보관 중인 편집 초안을 지우고 다른 확정 계획을 열까요?')){setReplaceEdit(target);}}}>다른 계획 열기</button>
              <button onClick={()=>navigate('home')}>취소</button></div></>:
              <p role={editError?'alert':'status'}>{editError||(!target||!authUser?'팀장 계정으로 내 프로젝트에서 확정 계획을 선택해 주세요.':'확정 계획을 불러오는 중…')}</p>}
            {editError&&<button className="secondary-button" onClick={()=>setEditAttempt(n=>n+1)}>다시 불러오기</button>}
            <button className="secondary-button small" onClick={()=>navigate('review')}>신규 분석 초안으로 돌아가기</button>
          </section> : view === 'workspace' ? <>
            <section className="panel"><div className="panel-title"><div><h2>{addingTo?'가져온 대화':'카카오톡 대화 불러오기'}</h2><p>{addingTo?'아래 "AI 업무 분석"에서 전송 내용을 확인하고 분석을 실행하세요.':'대화 내보내기로 저장한 TXT 파일을 선택하세요.'}</p></div></div>
              {error&&<p role="alert" className="error-notice">{error}</p>}
              {/* v9.6: a draft from the team chat or minutes needs no file, so the upload box steps aside */}
              {!addingTo&&<><div className={`dropzone ${drag ? 'dragging' : ''}`} onDragOver={e => {e.preventDefault();setDrag(true)}} onDragLeave={() => setDrag(false)} onDrop={e => {e.preventDefault();setDrag(false);importFile(e.dataTransfer.files[0])}}>
                <div className="upload-icon"><Icon name="file" size={28}/></div><strong>파일을 여기에 끌어다 놓거나 선택하세요</strong><p>카카오톡 대화 내보내기 · .txt · 최대 1MB</p>
                <input ref={inputRef} type="file" accept=".txt,text/plain" hidden onChange={e => importFile(e.target.files?.[0])}/>
                <button className="primary-button" disabled={!!busy} onClick={() => inputRef.current?.click()}>{busy === 'parse' ? '불러오는 중…' : 'TXT 파일 선택'}</button>
              </div>
              <div className="sample-cta"><div><b>카톡 대화 파일이 아직 없나요?</b><p>가상 팀 대화로 'AI 분석 → 계획 확정'을 바로 체험해 볼 수 있습니다.</p></div><button className="primary-button" onClick={loadSample} disabled={!!busy}>✦ 샘플 대화로 바로 체험하기</button></div></>}
              {parsed?.source==='minutes'&&<p className="info-notice">‘{parsed.room}’ 회의록에서 {parsed.message_count}줄을 불러왔습니다. "이름: 내용" 줄은 그 이름이 말한 것으로, 나머지 줄은 작성자가 말한 것으로 봅니다. 확정할 때 기본 저장 대상은 이 프로젝트이고, 분석된 업무는 기존 계획 뒤에 추가됩니다.</p>}
              {parsed?.source==='team_chat'&&<p className="info-notice">‘{parsed.room}’ 팀 채팅 {parsed.message_count}개를 불러왔습니다. 확정할 때 기본 저장 대상은 이 프로젝트이고, 분석된 업무는 기존 계획 뒤에 추가됩니다. 이미 있는 업무는 검토 단계에서 지워 주세요.</p>}
              {parsed && <div className="file-summary"><div className="file-icon">TXT</div><div className="file-description"><strong>{parsed.filename}</strong><span>{(parsed.uploaded_bytes/1024).toFixed(1)} KB · {parsed.encoding.toUpperCase()} · {parsed.message_count}개 메시지</span></div><span className="parsed-tag">✓ 파싱 성공</span></div>}
            </section>
            {parsed && <section className="panel"><div className="panel-title"><div><h2>AI 업무 분석</h2><p>원문에서 업무 후보를 찾고 확인할 내용을 표시합니다.</p></div></div>
              <div className="ai-privacy">{aiConsented()?<p className="consent-done"><strong>Gemini 전송</strong> 처음에 동의하셨어요. 가명으로 바뀐 아래 내용만 보냅니다. 남은 실명이 있으면 "전송할 대화 검토·수정"에서 지워 주세요.</p>:<><strong>외부 AI API 전송 확인 <small>(처음 한 번만)</small></strong><p>아래의 화자 가명, 본문, 시각, 메시지 ID가 Gemini로 전송됩니다. 이름·전화번호·이메일의 일부 표기를 자동 치환합니다. 실제 전송할 본문을 읽고 남은 실명이나 민감한 내용을 직접 지워 주세요.{parsed?.project_id?' 팀원에게 역할이 지정돼 있으면 “참여자N: 역할” 정보도 함께 보내 담당자 추천에 씁니다(이름은 보내지 않습니다).':''}</p></>}
                {nameHitCount>0&&<p className="name-hit-summary">본문에서 이름 <b>{nameHitCount}곳</b>을 가명으로 바꿨습니다. 이름이 아닌데 바뀐 곳이 있으면 아래에서 고쳐 주세요.</p>}
                <details><summary>전송할 대화 검토·수정 ({transfer.length}개)</summary>
                  {transfer.slice(page*15,(page+1)*15).map(m=><label className="transfer-row" key={m.id}>
                    <b>{m.speaker} · {m.id} · {m.timestamp||'시각 미정'}</b>
                    {nameHits[m.id]&&!transferEdits[m.id]&&<small className="name-hit">이름 가림: {nameHits[m.id].join(', ')}</small>}
                    <textarea disabled={!!busy} value={m.content} onChange={e=>{setConsent(false);setTransferEdits(prev=>({...prev,[m.id]:e.target.value}));}}/></label>)}
                  <div className="action-line"><button disabled={page===0} onClick={()=>setPage(page-1)}>이전</button>
                    <span>{page+1} / {Math.max(1,Math.ceil(transfer.length/15))}</span><button disabled={(page+1)*15>=transfer.length} onClick={()=>setPage(page+1)}>다음</button></div></details>
                {!aiConsented()&&<label className="checkbox-line"><input type="checkbox" checked={consent} onChange={e => {setConsent(e.target.checked);if(e.target.checked)rememberAiConsent();}}/><span>화자와 본문을 비식별 처리했고 전송할 내용을 확인했습니다. Gemini 전송에 동의합니다(다음부터는 묻지 않습니다).</span></label>}
              </div>
              {analysisAction(false)}
            </section>}
            {parsed && <section className="panel"><div className="panel-title compact"><div><h2>파싱된 대화 원문</h2><p>시간과 화자를 분리하고 메시지 ID를 부여했습니다.</p></div><span className="counter">{filtered.length} / {messages.length}</span></div>
              <div className="toolbar"><div className="search-box"><span>⌕</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="화자 또는 메시지 검색"/></div><select value={filter} onChange={e=>setFilter(e.target.value)} disabled={!analysis}><option value="ALL">전체 메시지</option><option value="WORK">업무 관련</option><option value="CHAT">일반 대화</option><option value="REVIEW">판단 보류</option></select></div>
              <div className="message-list">{filtered.slice(0, visibleCount).map(m => <div className="message-item" key={m.id}><div className="avatar">{m.speaker.slice(0,1)}</div><div className="message-body"><div className="message-header"><strong>{m.speaker}</strong><small>{formatTime(m)}</small>{labels.get(m.id) && <span className={`message-label ${labels.get(m.id).toLowerCase()}`}>{WORK_LABELS[labels.get(m.id)]}</span>}</div><p>{m.content}</p><div className="message-foot">{m.id} · TXT {m.line_number}행</div></div></div>)}
                {filtered.length === 0 && <div className="no-messages">검색 조건에 맞는 메시지가 없습니다.</div>}
                {filtered.length > visibleCount && <button className="secondary-button small" onClick={() => setVisibleCount(c => c + MESSAGE_PAGE)}>더 보기 ({visibleCount} / {filtered.length})</button>}</div>
              {parsed.ignored_lines.length > 0 && <div className="inline-hint">참고: 최초 메시지 앞에서 인식하지 못한 텍스트 {parsed.ignored_lines.length}행이 있습니다.</div>}
            </section>}
          </> : view === 'analysis' ? <section className="panel"><div className="panel-title"><div><h2>대화 분석 결과</h2><p>모든 업무는 팀장 검토 이전의 미확정 후보입니다.</p></div>{analysis && <span className="sub-badge">{analysis.source === 'static_demo' ? '시연용 예시' : '실제 LLM 결과'}</span>}</div>
              {analysis ? <>
                {analysis.source === 'static_demo' && <div className="demo-banner">⚑ 정적 시연 데이터입니다. 현재 화면의 업무는 LLM이 생성한 결과가 아닙니다.</div>}
                {analysis.source === 'live_llm' && <div className="info-notice">실제 LLM의 분석 결과지만 사실 여부는 검증되지 않았습니다. 원문과 반드시 대조하세요.</div>}
                {analysis.cached&&<span className="status-badge ready">저장된 결과</span>}
                {analysis.partial&&<span className="status-badge warn">부분 완료</span>}
                <div className="next-top"><span>업무 후보 <b>{analysis.tasks.length}개</b>{analysis.tasks.some(t=>t.needs_review)?` · 확인 필요 ${analysis.tasks.filter(t=>t.needs_review).length}개`:''}</span>
                  <button className="primary-button" onClick={()=>navigate('review',target)}>③ 검토하러 가기 →</button></div>
                {analysisAction(true)}
                {unappliedAnalysis&&<div className="info-notice">기존 검토 초안을 유지했습니다.
                  <button className="secondary-button small" onClick={()=>{if(mayReplaceDraft()&&window.confirm('이 분석 후보로 기존 검토 초안을 바꿀까요?')){resetNewReview();setReviewDraft(unappliedAnalysis);setUnappliedAnalysis(null);}}}>이 결과로 검토 초안 교체</button></div>}
                <div className="result-stats">{[['WORK','업무 메시지'],['CHAT','일반 대화'],['REVIEW','판단 보류']].map(([key, name]) =>
                  <button key={key} className={statView === key ? 'active' : ''} aria-pressed={statView === key} onClick={() => setStatView(v => v === key ? null : key)}>
                    <strong>{counters[key]}</strong><span>{name}</span><small>{statView === key ? '대화 접기 ▲' : '대화 보기 ▼'}</small></button>)}</div>
                {statView && <div className="stat-messages">
                  <div className="stat-messages-head"><b>{({WORK:'업무 메시지',CHAT:'일반 대화',REVIEW:'판단 보류'})[statView]} {statMessages.length}개</b><button className="secondary-button small" onClick={() => setStatView(null)}>닫기</button></div>
                  <div className="message-list">{statMessages.slice(0, statCount).map(m => <div className="message-item" key={m.id}><div className="avatar">{m.speaker.slice(0,1)}</div><div className="message-body"><div className="message-header"><strong>{m.speaker}</strong><small>{formatTime(m)}</small><span className={`message-label ${statView.toLowerCase()}`}>{WORK_LABELS[statView]}</span></div><p>{m.content}</p><div className="message-foot">{m.id} · TXT {m.line_number}행{reasons.get(m.id) ? ` · ${reasons.get(m.id)}` : ''}</div></div></div>)}
                    {statMessages.length === 0 && <div className="no-messages">이 분류에 해당하는 메시지가 없습니다.</div>}
                    {statMessages.length > statCount && <button className="secondary-button small" onClick={() => setStatCount(c => c + MESSAGE_PAGE)}>더 보기 ({statCount} / {statMessages.length})</button>}</div>
                </div>}
                <div className="result-heading"><h3>추출된 업무 후보 <span>{analysis.tasks.length}</span></h3><button className="secondary-button small" onClick={exportJSON}>JSON 초안 저장 ↓</button></div>
                <PeopleTasks tasks={analysis.tasks} messagesById={messagesById} empty="업무 후보가 없습니다. 원문이나 입력 형식을 확인해 주세요."/>
                {analysis.notes?.length > 0 && <div className="notes-block"><strong>분석 참고 사항</strong>{analysis.notes.map((n,i)=><p key={i}>• {n}</p>)}</div>}
                <div className="next-phase"><b>다음 단계: 사람별 초안 검토 → 팀장 최종 승인</b><span>왼쪽의 '팀장 검토 · 확정' 메뉴에서 수정·저장할 수 있습니다. 지금 표시된 내용은 아직 확정된 계획이 아닙니다.</span></div>
                <button className="primary-button" onClick={()=>navigate('review',target)}>03 단계에서 계획 검토하기 →</button>
              </> : parsed ? analysisAction(false) : <div className="no-messages">먼저 카카오톡 TXT를 불러오세요. <button onClick={()=>navigate('workspace',target)}>대화 업로드</button></div>}
            </section> : <TeamFlow key={editing?`edit-${target}`:view==='review'?`new-${draftId}`:'team'}
              openTask={(pid,tid)=>navigate('task',pid,tid)} fixedProject={target} reviewBase={activeEdit?.base}
              mode={editing?'review':view} analysis={editing?null:analysis} parsed={editing?null:parsed}
              messagesById={editing?null:messagesById} draftTasks={editing?activeEdit?.tasks:reviewDraft}
              draftId={draftId} draftGoal={editing?activeEdit?.goal:draftGoal}
              setGoal={goal=>editing?updateEdit(()=>({goal})):setDraftGoal(goal)}
              deleted={editing?activeEdit?.deleted||[]:draftDeleted}
              setDeleted={next=>editing?updateEdit(p=>({deleted:next(p.deleted||[])})):setDraftDeleted(next)}
              setDraftTasks={next=>editing?updateEdit(p=>({tasks:withDraftKeys(typeof next==='function'?next(p.tasks):next)})):setReviewDraft(next)}
              onReturn={editing&&(parsed||reviewDraft?.length)?()=>navigate('review'):null} onCancelEdit={editing?leaveEdit:null}
              reviewSaved={reviewSaved} publicUrl={aiStatus?.public_url} onApproved={(pid) => {
                if(editing){setEdit(null);setEditAccess(null);setReplaceEdit(null);}else{resetNewReview();setReviewSaved(true);}
                setSavedProject(pid);navigate('dashboard',pid);setAuthTick(n=>n+1);onAuth();window.scrollTo(0,0);
              }} authTick={authTick} onAuthChange={async(guestTasks)=>{await onAuth(Array.isArray(guestTasks)?{view:'review',parsed,analysis,isSample,reviewDraft:guestTasks,draftId,draftGoal,draftDeleted}:undefined);setAuthTick(t=>t+1);}}/>}
        </div>


      </div>
      </>}
    </main>
  </div>;
}
