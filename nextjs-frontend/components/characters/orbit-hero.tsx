'use client';

import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { useCosmosTransition } from '@/components/layout/cosmos-backdrop';
import { consumeCosmosSnapshot, recordCosmosSnapshot } from '@/lib/cosmos-transition';
import { mountUniverseScene, seedUniverseScene } from '@/lib/scene/universe-scene';

export function OrbitHero() {
  const sceneRef = useRef<HTMLDivElement>(null);

  const { readLiveScene, notifyDashboardCosmosReady, dashboardHandoff } = useCosmosTransition();

  // Keep the warm-entry marker for this hero instance even after the old
  // scene is released; otherwise the original stagger can restart.
  const warmEntry = useRef(dashboardHandoff);
  useLayoutEffect(() => {
    const host = sceneRef.current;
    if (!host) return;
    const snapshot = consumeCosmosSnapshot('/') ?? readLiveScene();
    if (snapshot) {
      host.dataset.universeWarm = 'true';
      seedUniverseScene(host, {
        initialElapsed: snapshot.elapsed,
        initialPointer: snapshot.pointer,
        followSnapshot: readLiveScene,
      });
    }
    const scene = mountUniverseScene(host);
    const art = host.parentElement;
    if (snapshot && art) notifyDashboardCosmosReady(art.getBoundingClientRect());
    return () => {
      const lastFrame = scene.getSnapshot();
      recordCosmosSnapshot('/auth', () => lastFrame);
      scene.destroy();
    };
  }, [notifyDashboardCosmosReady, readLiveScene]);

  return (
    <>
      <section className="orbit-hero universe-hero" data-auth-handoff={warmEntry.current || undefined} aria-labelledby="orbit-title">
        <div className="orbit-art universe-art" aria-hidden="true">
          <div ref={sceneRef} className="universe-scene">
            <div className="universe-fallback">
              <video muted playsInline loop preload="none" />
            </div>
            <canvas className="universe-canvas" aria-hidden="true" />
          </div>
          <span className="universe-coordinate" aria-hidden="true">ORBIT 01</span>
          <div className="universe-waypoint far"><span /></div>
          <div className="universe-waypoint near"><span /></div>
          <span className="universe-horizon-line" />
        </div>
        <div className="orbit-hero-copy">
          <h1 id="orbit-title" className="orbit-title">AI roleplay.<em><span className="orbit-connector">Character</span> chat.</em></h1>
          <p className="orbit-description">Choose a character, begin a conversation, and write a story of your own.</p>
          <div className="hero-actions">
            <svg className="era-seal" viewBox="0 0 80 80" fill="none" stroke="currentColor" aria-hidden="true" focusable="false"><circle cx="40" cy="40" r="35" strokeDasharray="2 4"/><circle cx="40" cy="40" r="28"/><path d="M40 16 46 34 64 40 46 46 40 64 34 46 16 40 34 34Z"/><circle cx="40" cy="40" r="5"/></svg>
            <a className="btn-island" href="#character-roster"><span className="roll-link"><span>Explore characters</span><span aria-hidden="true">Explore characters</span></span><span className="btn-island-icon" aria-hidden="true">&#8599;</span></a>
            <Link className="btn-ghost" href="/create" id="hero-create-btn"><span className="roll-link"><span>Create a character</span><span aria-hidden="true">Create a character</span></span><span aria-hidden="true">&#8599;</span></Link>
          </div>
        </div>
        <a className="universe-scroll-cue" href="#character-roster"><span>Browse characters</span><span aria-hidden="true">&#8595;</span></a>
      </section>
    </>
  );
}
