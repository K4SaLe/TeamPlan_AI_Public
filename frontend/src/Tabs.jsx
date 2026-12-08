/** v9.3: tabs at the top of a screen that holds two related views (소통: 팀 채팅 | 회의록, 팀원: 역할 | 초대·연결). */
export default function SectionTabs({tabs,current,onPick,label}){
  return <nav className="view-tabs section-tabs" role="tablist" aria-label={label}>
    {tabs.map(([key,text])=><button key={key} role="tab" aria-selected={current===key} onClick={()=>current!==key&&onPick(key)}>{text}</button>)}
  </nav>;
}
