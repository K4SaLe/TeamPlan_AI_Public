// v9: small SVG charts with no library.
export function Donut({value,size=92,stroke=13,color='#7FB069',track='#EFE8DB',label,empty='산정 전'}){
  const r=(size-stroke)/2,c=2*Math.PI*r,v=value==null?0:Math.max(0,Math.min(100,value));
  return <svg className="donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label||(value==null?'산정 전':`${value}%`)}>
    <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={track} strokeWidth={stroke}/>
    {value!=null&&<circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
      strokeDasharray={`${c*v/100} ${c}`} transform={`rotate(-90 ${size/2} ${size/2})`}/>}
    <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="donut-text">{value==null?empty:value+'%'}</text>
  </svg>;
}
