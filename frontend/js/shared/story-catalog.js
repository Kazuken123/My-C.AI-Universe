/**
 * @template {{title: string, createdAt: string, updatedAt: string, interactions: number, likes: number}} T
 * @param {T[]} stories
 * @param {string} sort
 */
export function sortStoryCatalog(stories, sort) {
  return [...stories].sort((a, b) => {
    if (sort === 'likes') return (Number(b.likes) || 0) - (Number(a.likes) || 0);
    if (sort === 'newest') return String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || ''));
    if (sort === 'name') return String(a.title || '').localeCompare(String(b.title || ''));
    return (Number(b.interactions) || 0) - (Number(a.interactions) || 0);
  });
}
