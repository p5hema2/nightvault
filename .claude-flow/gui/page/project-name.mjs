// managed by the flow -- an update replaces this file
/** The words the board names its project with: the tab's title (the name before the page's own words) and the header. */
export function boardTitles(name, pageTitle) {
  const named = typeof name === 'string' ? name.trim() : '';
  if (!named) return { title: pageTitle, header: pageTitle, tip: '' };
  return { title: `${named} · ${pageTitle}`, header: named, tip: `${pageTitle} of ${named}` };
}
