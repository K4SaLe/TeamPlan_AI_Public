import {Meter} from './ProjectDashboard.jsx';

export default function AnalysisAction({busy,consent,status,progress,state,onRun,onCancel,reanalyze}){
  const running=busy==='analyze';
  return <div className="analysis-action">
    <div className="action-line">
      <button className="primary-button" disabled={!!busy||!consent||!status?.ai_configured} onClick={onRun}>{running?'분석 중…':state.kind==='error'?'다시 분석':reanalyze?'AI로 새로 분석':'AI 분석 실행'}</button>
      {running&&<button className="secondary-button" onClick={onCancel} disabled={state.kind==='cancelling'}>분석 취소</button>}
    </div>
    {running&&<div className="batch-status" role="status">
      {state.kind==='cancelling'?'분석 취소 요청 중…':progress?.total>0?`${progress.done} / ${progress.total} 구간 완료`:<><span className="spinner" aria-hidden="true"/> 서버에서 분석을 준비하고 있습니다.</>}
      {state.kind!=='cancelling'&&progress?.total>0&&<Meter value={Math.round(progress.done/progress.total*100)}/>}
    </div>}
    {!running&&state.text&&<div role={state.kind==='error'?'alert':'status'} className={state.kind==='error'?'error-notice':'info-notice'}>{state.text}</div>}
    <small>{status?.model ? `모델 · ${status.model}` : ''} {status?.ai_setup_error || (!status?.ai_configured?' AI 키와 모델 설정을 확인해 주세요.':!consent?' 대화 업로드 화면에서 전송 내용을 검토하고 동의해 주세요.':'')}</small>
  </div>;
}
