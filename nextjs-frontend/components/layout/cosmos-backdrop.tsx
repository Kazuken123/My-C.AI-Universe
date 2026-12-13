'use client';

import {
  createContext, useCallback, useContext, useLayoutEffect, useRef, useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useMotionPreference } from '@/context/motion-preference-context';
import {
  clearCosmosSnapshot, consumeCosmosSnapshot, cosmosDestination, recordCosmosSnapshot,
} from '@/lib/cosmos-transition';
import {
  mountUniverseScene, type UniverseSceneHandle, type UniverseSceneSnapshot,
} from '@/lib/scene/universe-scene';

interface CosmosController {
  beginAuthExitTransition: (targetUrl: string) => void;
  onSubmittingChange: (submitting: boolean) => void;
  readLiveScene: () => UniverseSceneSnapshot | undefined;
  notifyDashboardCosmosReady: (artRect: DOMRect) => void;
  exiting: boolean;
}

const CosmosContext = createContext<CosmosController | null>(null);

export function useCosmosTransition() {
  const controller = useContext(CosmosContext);
  if (!controller) throw new Error('Cosmos transitions require ShellLayout');
  return controller;
}

function authPose(compact: boolean, submitting = false) {
  const center = compact ? [0.64, 0.72] as const : [0.71, 0.54] as const;
  return { center, radiusScale: (compact ? 0.96 : 1.08) * (submitting ? 1.035 : 1) };
}

const EXIT_MS = 240;
const ALIGN_MS = 280;
const DISSOLVE_MS = 260;

export function CosmosBackdrop({ active, children }: { active: boolean; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isPaused } = useMotionPreference();
  const reduce = isPaused;
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<UniverseSceneHandle | null>(null);
  const navigating = useRef<'waiting' | 'pushed' | null>(null);
  const [retained, setRetained] = useState(active);
  const [exit, setExit] = useState<{ url: string; dashboard: boolean; delay: number } | null>(null);
  const [artRect, notifyDashboardCosmosReady] = useState<DOMRect | null>(null);
  const [submitting, onSubmittingChange] = useState(false);
  // A slow navigation can outlive the card timeout. Retain the actual
  // auth sky across that commit, including browser Back and Forward.
  const dashboard = !active && retained && pathname === '/';
  const enabled = active || !!exit || dashboard;
  const readLiveScene = useCallback(() => {
    if (window.location.pathname === '/') return scene.current?.getSnapshot();
  }, []);

  useLayoutEffect(() => {
    if (active || !enabled) setRetained(active);
  }, [active, enabled]);

  useLayoutEffect(() => {
    const element = host.current;
    if (!enabled || !element) return;
    const seed = consumeCosmosSnapshot('/auth');
    const pose = authPose(window.innerWidth < 769);
    if (seed) element.dataset.universeWarm = 'true';
    const mounted = mountUniverseScene(element, globalThis, {
      initialElapsed: seed?.elapsed,
      initialPointer: seed?.pointer,
      center: seed?.center ?? pose.center,
      radiusScale: seed?.radiusScale ?? pose.radiusScale,
    });
    scene.current = mounted;
    if (seed) mounted.setVisible(true);
    return () => {
      scene.current = null;
      mounted.destroy();
    };
  }, [enabled]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const media = window.matchMedia('(max-width: 768px)');
    const update = () => {
      const pose = dashboard || exit?.dashboard
        ? { center: null, radiusScale: 1 }
        : authPose(media.matches, submitting && !reduce);
      scene.current?.setPose({ ...pose, immediate: reduce });
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [dashboard, enabled, exit, reduce, submitting]);

  const beginAuthExitTransition = useCallback((url: string) => {
    if (navigating.current || !active) return;
    navigating.current = 'waiting';
    const source = scene.current;
    if (source) recordCosmosSnapshot(url, source.getSnapshot);
    setExit({ url, dashboard: cosmosDestination(url) === '/', delay: reduce ? 0 : EXIT_MS });
  }, [active, reduce]);

  const finish = useCallback(() => {
    navigating.current = null;
    clearCosmosSnapshot();
    setExit(null);
    onSubmittingChange(false);
    notifyDashboardCosmosReady(null);
  }, []);

  useLayoutEffect(() => {
    if (!exit || !active) return;
    if (navigating.current === 'pushed') {
      // Back during the dissolve must not trigger a second navigation.
      finish();
      return;
    }
    // Hold the outgoing page for the card's exit, then keep just the sky
    // above the loading route until the real hero has drawn its first frame.
    const { delay } = exit;
    const push = window.setTimeout(() => {
      navigating.current = 'pushed';
      router.push(exit.url);
    }, delay);
    const limit = exit.dashboard ? 1100 : 280;
    const fallback = window.setTimeout(finish, delay + limit);
    return () => {
      window.clearTimeout(push);
      window.clearTimeout(fallback);
    };
  }, [active, exit, finish, router]);

  useLayoutEffect(() => {
    if (active || !enabled) return;
    const releaseSky = () => {
      setRetained(false);
      finish();
    };
    if (reduce) {
      releaseSky();
      return;
    }
    if (dashboard && !artRect) {
      // A filtered dashboard can legitimately render without OrbitHero.
      const safety = window.setTimeout(releaseSky, 1100);
      return () => window.clearTimeout(safety);
    }
    const root = document.documentElement;
    const element = host.current;
    if (artRect && element) {
      root.dataset.cosmosEnter = 'true';
      element.dataset.universeAligning = 'true';
    }
    const aligned = window.setTimeout(() => {
      if (!element || !artRect) return;
      delete element.dataset.universeAligning;
      scene.current?.resize();
    }, ALIGN_MS);
    const release = window.setTimeout(releaseSky, (artRect ? ALIGN_MS : 0) + DISSOLVE_MS);
    return () => {
      window.clearTimeout(aligned);
      window.clearTimeout(release);
      if (element) delete element.dataset.universeAligning;
      delete root.dataset.cosmosEnter;
    };
  }, [active, enabled, dashboard, artRect, reduce, finish]);

  return (
    <CosmosContext.Provider value={{
      beginAuthExitTransition, onSubmittingChange, readLiveScene,
      notifyDashboardCosmosReady, exiting: !!exit,
    }}>
      {enabled && (
        <div
          className="cosmos-backdrop" aria-hidden="true"
          data-exiting={!!exit || !active} data-overlay={!active} data-aligned={!!artRect}
          data-dissolve={!active && (!!artRect || !dashboard)}
        >
          <div className="cosmos-frame universe-art" style={artRect ? {
            top: artRect.top, left: artRect.left, width: artRect.width, height: artRect.height,
          } : undefined}>
            <div ref={host} className="universe-scene">
              <div className="universe-fallback"><video muted playsInline loop preload="none" /></div>
              <canvas className="universe-canvas" />
            </div>
          </div>
        </div>
      )}
      {children}
    </CosmosContext.Provider>
  );
}
