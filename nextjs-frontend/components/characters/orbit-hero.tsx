'use client';

import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { Brain, GitBranch, Infinity as InfinityIcon } from 'lucide-react';
import '@/app/atlas-scene.css';
import { useCosmosTransition } from '@/components/layout/cosmos-backdrop';
import { consumeCosmosSnapshot, recordCosmosSnapshot } from '@/lib/cosmos-transition';
import { mountUniverseScene, seedUniverseScene } from '@/lib/scene/universe-scene';

export function OrbitHero() {
  const sceneRef = useRef<HTMLDivElement>(null);

  const { readLiveScene, notifyDashboardCosmosReady } = useCosmosTransition();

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
      <section className="orbit-hero universe-hero" aria-labelledby="orbit-title">
        <div className="orbit-art universe-art" aria-hidden="true">
          <div ref={sceneRef} className="universe-scene">
            <div className="universe-fallback">
              <video muted playsInline loop preload="none" />
            </div>
            <canvas className="universe-canvas" aria-hidden="true" />
          </div>
          <span className="universe-coordinate">BEYOND THE EDGE OF THE FAMILIAR</span>
          <div className="universe-waypoint far"><span />A thousand worlds away.</div>
          <div className="universe-waypoint near"><span />Somewhere, your story begins.</div>
          <span className="universe-horizon-line" />
        </div>
        <div className="orbit-hero-copy">
          <div className="orbit-eyebrow">Your imagination has no edge</div>
          <h1 id="orbit-title" className="orbit-title">AI roleplay.<em><span className="orbit-connector">Character</span> chat.</em></h1>
          <p className="orbit-description">Beyond every star, another world. Behind every character, a story only you can tell. Find a connection and see how far it takes you.</p>
          <div className="hero-actions">
            <svg className="era-seal" viewBox="0 0 80 80" fill="none" stroke="currentColor" aria-hidden="true" focusable="false"><circle cx="40" cy="40" r="35" strokeDasharray="2 4"/><circle cx="40" cy="40" r="28"/><path d="M40 16 46 34 64 40 46 46 40 64 34 46 16 40 34 34Z"/><circle cx="40" cy="40" r="5"/></svg>
            <a className="btn-island" href="#character-roster"><span className="roll-link"><span>Explore the universe</span><span aria-hidden="true">Explore the universe</span></span><span className="btn-island-icon" aria-hidden="true">&#8599;</span></a>
            <Link className="btn-ghost" href="/create" id="hero-create-btn"><span className="roll-link"><span>Create a character</span><span aria-hidden="true">Create a character</span></span><span aria-hidden="true">&#8599;</span></Link>
          </div>
          <div className="universe-hero-note"><span className="universe-live-dot" />One small hello. Endless possibilities.</div>
        </div>
        <a className="universe-scroll-cue" href="#character-roster"><span>YOUR NEXT CONNECTION IS OUT THERE</span><span aria-hidden="true">&#8595;</span></a>
      </section>
      <div className="orbit-strip universe-strip"><span><Brain size="1em" strokeWidth={1.6} aria-hidden="true" />Memories that stay</span><span><GitBranch size="1em" strokeWidth={1.6} aria-hidden="true" />Stories that unfold</span><span><InfinityIcon size="1em" strokeWidth={1.6} aria-hidden="true" />A universe to make your own</span></div>
    </>
  );
}
