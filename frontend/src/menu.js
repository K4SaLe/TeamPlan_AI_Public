// v9 project menu. v9.3 (menu diet, 9 -> 6): chat + minutes share one item with tabs, roles + team
// management share one item with tabs, and the stats report opens from the dashboard. Peer evaluation is
// left out on purpose. The 4th field (optional) marks a screen that is not built yet.
export const PROJECT_MENU = [
  ['dashboard', '진행 상황', 'board'],
  ['kanban', '칸반 보드', 'kanban'],
  ['schedule', '일정', 'calendar'],
  ['chat', '소통 · 회의록', 'chat'],
  ['files', '자료실', 'folder'],
  ['roles', '팀원', 'team'],   // v9.5.1: role tags dropped from the screens
];
/** Screens each menu item stands for (the item is highlighted on any of them). */
export const MENU_GROUPS = {dashboard: ['dashboard', 'task', 'stats'], kanban: ['kanban', 'submit'], chat: ['chat', 'minutes'], roles: ['roles', 'team']};
export const menuActive = (item, view) => (MENU_GROUPS[item] || [item]).includes(view);
/** Screens the project area can open: the menu, the screens behind its tabs, and #submit (kanban's review view). */
export const projectScreens = () => [...new Set([...PROJECT_MENU.filter(m => !m[3]).map(m => m[0]), ...Object.values(MENU_GROUPS).flat()])].filter(v => v !== 'task');
/** Screens BoardView draws with the project's dashboard data. */
export const DASHBOARD_VIEWS = ['dashboard', 'kanban', 'submit', 'schedule', 'files', 'stats', 'roles', 'minutes'];
