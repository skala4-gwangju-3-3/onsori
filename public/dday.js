// D-day badge for the result glance card; a classic script (sets a global) so the page and npm test share it.
globalThis.onsoriDdayBadge = function ddayBadge(dday, label = '기한') {
  if (dday === null || dday === undefined) return null;
  if (dday < 0) return { text: `${label} 지남`, sr: `${label}이 ${-dday}일 지남`, tone: 'danger' };
  if (dday === 0) return { text: '오늘까지', sr: '오늘까지', tone: 'warning' };
  if (dday === 1) return { text: '내일까지', sr: '1일 남음', tone: 'warning' };
  return { text: `D-${dday}`, sr: `${dday}일 남음`, tone: dday <= 3 ? 'warning' : 'neutral' };
};
