// v9 approval stamp (shows that a task was approved; the only decoration kept on data screens).
export function Stamp({children,sub,tone='',pop=false}){
  return <span className={'stamp '+tone+(pop?' stamp-pop':'')} role="img" aria-label={sub?`${children} (${sub})`:String(children)}>
    <span>{children}{sub&&<small>{sub}</small>}</span></span>;
}
