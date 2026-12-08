import {useEffect,useState} from 'react';
import {api,post} from './api.js';
import {Modal} from './NewTaskDialog.jsx';
import {fileKind,sizeLabel} from './board.js';
import {owner} from './ProjectDashboard.jsx';

export const FOLDERS=[['ppt','PPT · 발표'],['doc','문서'],['image','이미지'],['link','링크'],['etc','기타']];
const THUMB={ppt:'PPT',doc:'DOC',image:'IMG',link:'LINK',etc:'FILE'};
const LOCKED=['COMPLETED','PENDING_REVIEW'];
const ACCEPT='.pdf,.pptx,.docx,.hwp,.hwpx,.xlsx,.txt,.png,.jpg,.jpeg,.zip';

/** v9.1: upload from the file drive too: pick the task it belongs to, then a file or a link
 *  (the same upload APIs as the task page). Tasks under review or completed stay on the task page. */
function UploadDialog({p,tasks,onClose,onDone}){
  const open=tasks.filter(t=>!LOCKED.includes(t.status));
  const [task,setTask]=useState(open[0]?.id||''),[mode,setMode]=useState('file'),[file,setFile]=useState(null),[url,setUrl]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function save(e){
    e.preventDefault();
    if(!task)return;
    if(mode==='file'&&!file){setError('올릴 파일을 골라 주세요.');return;}
    setBusy(true);setError('');
    try{
      const base=`/projects/${p}/tasks/${task}`, rev=(await api(base)).revision;
      if(mode==='file'){const form=new FormData();form.append('file',file);form.append('expected_revision',rev);form.append('reopen',false);
        await api(base+'/deliverables',{method:'POST',body:form});}
      else await post(base+'/deliverables/link',{expected_revision:rev,url:url.trim()});
      onDone();
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <Modal title="자료 올리기" onClose={onClose}>
    {!open.length?<p className="empty-note">자료를 올릴 수 있는 업무가 없습니다. 검토 중이거나 완료된 업무는 업무 상세에서 다시 연 뒤 올립니다.</p>
    :<form className="minutes-form" onSubmit={save}>
      <label>연결할 업무<select value={task} onChange={e=>setTask(Number(e.target.value))}>
        {tasks.map(t=><option key={t.id} value={t.id} disabled={LOCKED.includes(t.status)}>{t.title}{LOCKED.includes(t.status)?' (검토·완료: 업무 상세에서)':''}</option>)}</select></label>
      <div className="view-tabs" role="tablist" aria-label="올릴 방식"><button type="button" role="tab" aria-selected={mode==='file'} onClick={()=>setMode('file')}>파일</button>
        <button type="button" role="tab" aria-selected={mode==='link'} onClick={()=>setMode('link')}>링크</button></div>
      {mode==='file'?<label>파일 <small className="v-muted">최대 20MiB · 업무당 5개</small><input type="file" accept={ACCEPT} onChange={e=>setFile(e.target.files[0]||null)}/></label>
        :<label>공유 링크<input type="url" required placeholder="https://…" value={url} onChange={e=>setUrl(e.target.value)}/></label>}
      {error&&<p role="alert" className="error-notice">{error}</p>}
      <div className="action-line"><button className="primary-button" disabled={busy}>{busy?'올리는 중…':'올리기'}</button>
        <button type="button" className="secondary-button" onClick={onClose}>취소</button></div>
    </form>}
  </Modal>;
}

/** v9.1 자료실 (guide 2-⑤): folder tabs and thumbnail cards for every deliverable of the tasks I can open,
 *  and "+ 자료 올리기" to add a file or link to one of those tasks without leaving the screen. */
export default function FileDrive({data,p,openTask}){
  const [items,setItems]=useState(null),[error,setError]=useState(''),[folder,setFolder]=useState('all'),[tick,setTick]=useState(0),[uploading,setUploading]=useState(false);
  const openable=data.tasks.filter(t=>t.can_open);
  const responsible=owner(data);
  useEffect(()=>{let live=true;setItems(null);setError('');
    Promise.allSettled(openable.map(t=>api(`/projects/${p}/tasks/${t.id}`).then(d=>d.deliverables.map(f=>({...f,task:t,folder:fileKind(f)})))))
      .then(results=>{if(!live)return;setItems(results.flatMap(r=>r.status==='fulfilled'?r.value:[]));
        const failed=results.filter(r=>r.status==='rejected').length;if(failed)setError(`업무 ${failed}개의 자료를 불러오지 못했습니다. 새로고침해 보세요.`);});
    return()=>{live=false;};
  },[p,tick]);
  const count=k=>items?items.filter(f=>f.folder===k).length:0;
  const shown=items?(folder==='all'?items:items.filter(f=>f.folder===folder)):[];
  const href=f=>f.kind==='file'?`/api/projects/${p}/tasks/${f.task.id}/deliverables/${f.id}`:f.url;
  const hidden=data.tasks.length-openable.length;
  return <div className="v-board v9-files">
    <header className="screen-head"><div><p className="v-crumb">{data.name} · 열람 가능한 업무 {openable.length}개</p><h1 className="page-title">자료실</h1>
      <p>업무마다 올린 결과물(파일·링크)을 종류별로 모아 봅니다. 여기서 바로 올리거나 업무 상세의 "결과물"에서 올릴 수 있습니다.</p></div>
      <div className="action-line"><button className="primary-button small" disabled={!openable.length} onClick={()=>setUploading(true)}>+ 자료 올리기</button>
        <button className="secondary-button small" onClick={()=>setTick(t=>t+1)}>새로고침</button></div></header>
    {uploading&&<UploadDialog p={p} tasks={openable} onClose={()=>setUploading(false)} onDone={()=>{setUploading(false);setTick(t=>t+1);}}/>}
    {error&&<p role="alert" className="error-notice">{error}</p>}
    <div className="folder-tabs" role="tablist" aria-label="자료 종류">
      <button role="tab" aria-selected={folder==='all'} className="folder-tab" onClick={()=>setFolder('all')}>전체 <b>{items?items.length:'…'}</b></button>
      {FOLDERS.map(([k,name])=><button role="tab" key={k} aria-selected={folder===k} className="folder-tab" onClick={()=>setFolder(k)}>{name} <b>{items?count(k):'…'}</b></button>)}
    </div>
    <section className="paper file-sheet" aria-live="polite">
      {!items&&!error&&<p className="v-muted" role="status">업무별 결과물을 모으는 중입니다…</p>}
      {items&&!shown.length&&<p className="empty-note">{items.length?'이 폴더에는 아직 자료가 없습니다.':'아직 올린 결과물이 없습니다. "+ 자료 올리기"로 첫 자료를 올려 보세요.'}</p>}
      {shown.length>0&&<div className="file-grid">{shown.map(f=><article key={f.task.id+'-'+f.id} className="file-card">
        <div className={'file-thumb f-'+f.folder} aria-hidden="true">{THUMB[f.folder]}</div>
        <div className="file-body"><a href={href(f)} target={f.kind==='link'?'_blank':undefined} rel="noreferrer" title={f.original_name||f.url}>{f.original_name||f.url}</a>
          <small>{f.kind==='link'?'링크':sizeLabel(f.size_bytes)} · {responsible(f.task)}</small>
          <button className="link-button" style={{fontSize:12}} onClick={()=>openTask(f.task.id)}>{f.task.title} ›</button></div>
      </article>)}</div>}
      {hidden>0&&<p className="v-muted file-note">담당자·팀장만 볼 수 있는 업무 {hidden}개의 자료는 보이지 않습니다.</p>}
    </section>
  </div>;
}
