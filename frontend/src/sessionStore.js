import {validPlan} from './reviewContext.js';
/**
 * Local-only recovery for an unfinished, unapproved analysis draft.
 * sessionStorage is scoped to the browser tab, not a server/database.
 * Do not store API credentials or consent here.
 */
export const WORKSPACE_KEY = 'teamplan-ai:workspace:session:v1';

export function browserSessionStorage(userId) {
  try {
    if(typeof window==='undefined')return null;
    const key=WORKSPACE_KEY+':'+(userId||'guest');
    return {getItem:()=>window.sessionStorage.getItem(key),setItem:(_,v)=>window.sessionStorage.setItem(key,v),removeItem:()=>window.sessionStorage.removeItem(key)};
  }
  catch { return null; }
}

export function readWorkspace(storage) {
  try {
    const raw = storage?.getItem(WORKSPACE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (state?.version !== 1) return null;
    if (state.parsed && !Array.isArray(state.parsed.messages)) return null;
    if (!state.parsed && !Array.isArray(state.reviewDraft) && !state.edit && !state.reviewBase && !['review','team'].includes(state.view)) return null;
    const analysis = state.analysis && Array.isArray(state.analysis.tasks)
      && Array.isArray(state.analysis.classifications) ? state.analysis : null;
    const oldEdit=state.reviewBase&&validPlan(state.reviewBase,state.reviewBase.project_id)
      ? {base:state.reviewBase,tasks:state.reviewDraft,goal:state.reviewBase.project_summary,dirty:true}
      : null;
    const edit=state.edit||oldEdit;
    return {
      edit:edit&&validPlan(edit.base,edit.base?.project_id)&&Array.isArray(edit.tasks)?edit:null,
      draftId:typeof state.draftId==='string'?state.draftId:null,
      draftGoal:typeof state.draftGoal==='string'?state.draftGoal:'',
      draftDeleted:Array.isArray(state.draftDeleted)?state.draftDeleted:[],
      reviewSaved:state.reviewSaved===true,
      migrated:!!state.reviewBase,
      parsed: state.parsed || null,
      analysis,
      isSample: state.isSample === true,
      view: state.view === 'analysis' && !analysis ? 'workspace' :
        (['workspace','analysis','review','team'].includes(state.view) ? state.view : 'workspace'),
      reviewBase: state.reviewBase||null,
      reviewDraft: !state.reviewBase && Array.isArray(state.reviewDraft) ? state.reviewDraft : null,
    };
  } catch {
    // Storage may be disabled; corrupted snapshots must never prevent startup.
    return null;
  }
}

export function saveWorkspace(storage, state) {
  try {
    if (!state.parsed && !Array.isArray(state.reviewDraft) && !['team','review'].includes(state.view)) {
      storage?.removeItem(WORKSPACE_KEY);
      return true;
    }
    if (!storage) return false;
    storage.setItem(WORKSPACE_KEY, JSON.stringify({
      version: 1,
      parsed: state.parsed || null,
      analysis: state.analysis,
      isSample: state.isSample,
      view: state.view,
      reviewDraft: state.reviewDraft,
      reviewBase: state.reviewBase || null,
      edit:state.edit, draftId:state.draftId, draftGoal:state.draftGoal, draftDeleted:state.draftDeleted,
      reviewSaved:state.reviewSaved,
    }));
    return true;
  } catch {
    // Avoid restoring an outdated snapshot after a quota/storage error.
    try { storage?.removeItem(WORKSPACE_KEY); } catch { /* ignore */ }
    return false;
  }
}

export function clearWorkspace(storage) {
  try { storage?.removeItem(WORKSPACE_KEY); } catch { /* ignore */ }
}
