import {accountName,projectName} from './names.js';
import AccountSettings from './AccountSettings.jsx';
import { useEffect, useRef, useState } from 'react';
import { api, post } from './api.js';
import { AccountBox } from './TeamFlow.jsx';

/** Account box fixed in the top-right corner: log in / sign up, or who is logged in. */
export default function TopAccount({ tick, onChange, onOpenTeam, projectId }) {
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [settings,setSettings]=useState(false);
  const box = useRef(null);
  const chip=useRef(null);

  useEffect(() => { api('/auth/status').then(setStatus).catch(() => setStatus({ user: null, projects: [] })); }, [tick]);
  useEffect(() => {   // close the popover when clicking elsewhere
    if (!open) return;
    const close = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const user = status?.user;
  const project = status?.projects.find(p=>p.id===projectId);
  const changed = async () => { setOpen(false); onChange?.(); };
  const logout = async () => { await post('/auth/logout', {}).catch(() => {}); await changed(); };

  return <div className="top-account" ref={box}>
    {user
      ? <button ref={chip} className="account-chip" onClick={() => setOpen(o => !o)} aria-expanded={open}>
          <span className="account-avatar">{accountName(user).slice(0, 1)}</span>
          <span className="account-text"><b>{accountName(user)}</b>
            <small>@{user.username}</small></span>
          <span className="account-caret">{open ? '▲' : '▼'}</span>
        </button>
      : <button className="primary-button small-pill" onClick={() => setOpen(o => !o)} aria-expanded={open}>로그인</button>}
    {settings && user && <AccountSettings onChange={onChange} onClose={()=>{setSettings(false);requestAnimationFrame(()=>chip.current?.focus());}}/>}
    {open && <div className="account-pop" role="dialog">
      {user ? <>
        <div className="account-pop-head"><b>{accountName(user)}</b> (@{user.username})
          <small>{project ? `${project.name} · ${projectName({...user,kakao_name:project.kakao_name})}` : 'TeamPlan 계정'}</small></div>
        <button className="secondary-button small" onClick={() => { setOpen(false); onOpenTeam?.(); }}>내 업무 · 프로젝트 보기</button>
        <button className="secondary-button small" onClick={()=>{setOpen(false);setSettings(true);}}>계정 설정</button>
        <button className="secondary-button small" onClick={logout}>로그아웃</button>
      </> : <AccountBox compact title="TeamPlan 계정" defaultTab="login"
          intro="팀장은 3단계에서 계획을 확정할 때 계정을 만들 수도 있습니다." onDone={changed}/>}
    </div>}
  </div>;
}
