import {useEffect,useRef,useState} from 'react';
import {api} from './api.js';
import {accountName} from './names.js';

const emptyPasswords={profile:'',current:'',next:'',again:'',deletion:'',confirm:''};
export default function AccountSettings({onChange,onClose}){
  const dialog=useRef(null),sending=useRef(false);
  const [state,setState]=useState(null),[active,setActive]=useState(''),[feedback,setFeedback]=useState({});
  const [name,setName]=useState(''),[login,setLogin]=useState(''),[secrets,setSecrets]=useState(emptyPasswords);
  const [aliases,setAliases]=useState({});
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    const previous=document.body.style.overflow;
    document.body.style.overflow='hidden';
    let active=true;
    api('/auth/status').then(data=>{
      if(!active)return;
      setState(data);setName(data.user?.display_name||'');setLogin(data.user?.username||'');
      setAliases(Object.fromEntries(data.projects.map(p=>[p.id,p.kakao_name||''])));
    }).catch(e=>{if(active)setFeedback({load:{error:e.message}});});
    return()=>{active=false;node.close();document.body.style.overflow=previous;};
  },[]);
  const usernameChanged=!!state?.user&&login.trim()!==state.user.username;
  const profileChanged=!!state?.user&&(name.trim()!==state.user.display_name||usernameChanged);
  const dirty=profileChanged||state?.projects.some(p=>aliases[p.id]!== (p.kakao_name||''))||Object.values(secrets).some(Boolean);
  function close(){
    if(sending.current)return;
    if(!dirty||window.confirm('저장하지 않은 계정 설정을 닫을까요?'))onClose();
  }
  const message=(key)=>feedback[key]&&<p role={feedback[key].error?'alert':'status'} className={feedback[key].error?'error-notice':'settings-confirm'}>{feedback[key].error||'변경 사항을 저장했습니다.'}</p>;
  const password=(key,label,type='current-password')=><label>{label}<input type="password" autoComplete={type}
    value={secrets[key]} onChange={e=>setSecrets(prev=>({...prev,[key]:e.target.value}))}/></label>;
  async function submit(key,path,method,body){
    if(sending.current)return;
    sending.current=true;setActive(key);setFeedback(prev=>({...prev,[key]:null}));
    try{
      const result=await api(path,{method,body:JSON.stringify(body)});
      if(method==='DELETE'||result.relogin){await onChange();onClose();return;}
      const data=await api('/auth/status');
      setState(data);
      if(key==='profile'){
        setName(data.user.display_name);setLogin(data.user.username);
      }else{
        const p=data.projects.find(p=>p.id===key);
        if(p)setAliases(prev=>({...prev,[key]:p.kakao_name||''}));
      }
      setFeedback(prev=>({...prev,[key]:{saved:true}}));
      await onChange();
    }catch(e){setFeedback(prev=>({...prev,[key]:{error:e.message}}));}
    finally{setActive('');sending.current=false;}
  }
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby="settings-title" onCancel={e=>{e.preventDefault();close();}}>
    <header className="v-head"><h2 id="settings-title">계정 설정</h2><button className="secondary-button small" onClick={close} disabled={!!active} autoFocus>닫기</button></header>
    {message('load')}
    {!state&&!feedback.load&&<p role="status">계정을 불러오는 중…</p>}
    {state?.user&&<fieldset className="settings-fields" disabled={!!active}>
      <p className="settings-account"><b>{accountName(state.user)}</b> @{state.user.username} · 내부 ID {state.user.id}</p>
      <section className="settings-section"><h3>프로필</h3><div className="settings-row">
        <label>표시 이름<input value={name} maxLength={60} onChange={e=>setName(e.target.value)}/></label>
        <label>아이디<input value={login} maxLength={32} onChange={e=>setLogin(e.target.value)}/></label>
      </div>
        {usernameChanged&&password('profile','현재 비밀번호 (아이디 변경)')}
        <button className="primary-button" disabled={!profileChanged||!name.trim()||(usernameChanged&&!secrets.profile)}
          onClick={()=>submit('profile','/account','PATCH',{display_name:name,...(usernameChanged?{username:login,current_password:secrets.profile}:{})})}>프로필 저장</button>
        {message('profile')}
      </section>
      <details className="settings-section"><summary>보안 · 비밀번호 변경</summary>
        <div className="settings-row">{password('current','현재 비밀번호')}{password('next','새 비밀번호','new-password')}{password('again','새 비밀번호 확인','new-password')}</div>
        <small>변경하면 모든 기기에서 다시 로그인합니다.</small>
        <button className="secondary-button small" disabled={!secrets.current||!secrets.next||!secrets.again}
          onClick={()=>secrets.next!==secrets.again?setFeedback(prev=>({...prev,password:{error:'새 비밀번호 두 칸을 동일하게 입력해 주세요.'}})):
            submit('password','/account/password','POST',{current_password:secrets.current,new_password:secrets.next})}>비밀번호 저장</button>
        {message('password')}
      </details>
      <details className="settings-section"><summary>프로젝트별 대화방 이름</summary>
        {state.projects.length?<><small>이름을 변경하면 팀장이 담당자를 다시 연결해야 합니다.</small>
        {state.projects.map(p=><div className="settings-project" key={p.id}>
          <label>{p.name}<input value={aliases[p.id]||''} maxLength={40} onChange={e=>setAliases(prev=>({...prev,[p.id]:e.target.value}))}/></label>
          <button className="secondary-button small" disabled={aliases[p.id]===(p.kakao_name||'')} onClick={()=>submit(p.id,'/projects/'+p.id+'/me/kakao-name','PATCH',{kakao_name:aliases[p.id]})}>이름 저장</button>
          {message(p.id)}</div>)}</>:<p>참여 중인 프로젝트가 없습니다.</p>}
      </details>
      <details className="settings-section settings-danger"><summary>계정 삭제</summary>
        <p>팀장인 활성 프로젝트를 먼저 정리해 주세요. 팀의 기존 계획과 파일은 보존됩니다.</p>
        <div className="settings-row">{password('deletion','현재 비밀번호 (삭제)')}
          <label>확인 문구 ‘계정 삭제’<input value={secrets.confirm} onChange={e=>setSecrets(prev=>({...prev,confirm:e.target.value}))}/></label>
        </div>
        <button className="danger-link" disabled={secrets.confirm!=='계정 삭제'||!secrets.deletion}
          onClick={()=>submit('delete','/account','DELETE',{current_password:secrets.deletion,confirm:secrets.confirm})}>계정 삭제 확정</button>
        {message('delete')}
      </details>
    </fieldset>}
  </dialog>;
}
