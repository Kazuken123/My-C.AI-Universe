import Link from 'next/link';

export function DiscoverModeNav({ active }: { active: 'characters' | 'stories' }) {
  return (
    <nav className="atlas-discover-mode-toggle" aria-label="Discover mode">
      <Link href="/" className={`discover-mode-btn ${active === 'characters' ? 'active' : ''}`} aria-current={active === 'characters' ? 'page' : undefined}>Characters</Link>
      <Link href="/stories" className={`discover-mode-btn ${active === 'stories' ? 'active' : ''}`} aria-current={active === 'stories' ? 'page' : undefined}>Stories</Link>
    </nav>
  );
}
