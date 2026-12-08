const paths={
  home:'M3 10.5 12 3l9 7.5V21H3z M9 21v-7h6v7',
  board:'M3 4h18v16H3z M9 4v16 M15 4v16',
  file:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  spark:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  check:'M3 4h18v16H3z M7 12l3 3 7-7',
  team:'M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3 M16 4a4 4 0 0 1 0 8 m2 2a4 4 0 0 1 4 4v3',
  calendar:'M3 6h18v15H3z M7 3v6 M17 3v6 M3 11h18 M8 16h2 M14 16h2',
  menu:'M4 6h16 M4 12h16 M4 18h16',
  kanban:'M3 4h18v16H3z M9 4v16 M15 4v16 M5 8h2 M11 8h2 M11 11h2 M17 8h2',
  folder:'M3 6h6l2 2h10v12H3z M3 10h18',
  note:'M5 3h11l3 3v15H5z M8 8h8 M8 12h8 M8 16h5',
  stamp:'M9 3h6v5l3 4H6l3-4z M5 15h14v3H5z M7 21h10',
  chart:'M4 20V10 M10 20V4 M16 20v-7 M3 20h18',
  roles:'M7 4h10v16H7z M10 8h4 M9 12h6 M9 15h6',
  chat:'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
  search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M16.5 16.5 21 21',
  bell:'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z M10 20a2 2 0 0 0 4 0',
};
export default function Icon({name,size=19}){
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
