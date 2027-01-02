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
  dashboardHandoff: boolean;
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

// Navigation does not wait for decoration. These are only lifecycle cleanup bounds.
const ENTER_SETTLE_MS = 240;
const HERO_READY_LIMIT_MS = 1100;
const ROUTE_FAILURE_LIMIT_MS = 5000;

export function CosmosBackdrop({ active, children }: { active: boolean; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isPaused } = useMotionPreference();
  const reduce = isPaused;
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<UniverseSceneHandle | null>(null);
  const navigating = useRef<'waiting' | 'pushed' | 'arrived' | null>(null);
  const [retained, setRetained] = useState(active);
  const [exit, setExit] = useState<{ url: string; from: string; dashboard: boolean } | null>(null);
  const [artRect, notifyDashboardCosmosReady] = useState<DOMRect | null>(null);
  const [submitting, onSubmittingChange] = useState(false);
  // The old scene can supply a warm snapshot while the new hero mounts.
  // It remains behind the workspace, never a screen-covering transition.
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
    setExit({ url, from: pathname, dashboard: cosmosDestination(url) === '/' });
  }, [active, pathname]);

  const finish = useCallback(() => {
    navigating.current = null;
    clearCosmosSnapshot();
    setExit(null);
    onSubmittingChange(false);
    notifyDashboardCosmosReady(null);
  }, []);

  useLayoutEffect(() => {
    if (!exit || !active) return;
    if (navigating.current === 'arrived' || pathname !== exit.from) {
      // Back or another account route during the handoff must not navigate twice.
      finish();
      return;
    }
    if (navigating.current === 'waiting') {
      navigating.current = 'pushed';
      try {
        // Keep the actual outgoing form visible until App Router commits.
        router.push(exit.url);
      } catch {
        finish();
        return;
      }
    }
    // A stuck/rejected route must leave the account UI usable, not invisible.
    const safety = window.setTimeout(finish, ROUTE_FAILURE_LIMIT_MS);
    return () => window.clearTimeout(safety);
  }, [active, exit, finish, pathname, router]);

  useLayoutEffect(() => {
    if (active || !enabled) return;
    if (exit && navigating.current !== 'arrived') {
      navigating.current = 'arrived';
      // Focus the destination only when the outgoing control was removed.
      if (document.activeElement === document.body) {
        document.getElementById('main-workspace')?.focus({ preventScroll: true });
      }
    }
    const releaseSky = () => {
      setRetained(false);
      finish();
    };
    if (reduce || !dashboard) {
      releaseSky();
      return;
    }
    // The visible hero already paints its own poster/live frame. A slow or
    // omitted hero cannot hide incoming controls while we keep its seed.
    const release = window.setTimeout(releaseSky, artRect ? ENTER_SETTLE_MS : HERO_READY_LIMIT_MS);
    return () => window.clearTimeout(release);
  }, [active, enabled, dashboard, artRect, reduce, exit, finish]);

  return (
    <CosmosContext.Provider value={{
      beginAuthExitTransition, onSubmittingChange, readLiveScene,
      notifyDashboardCosmosReady, exiting: !!exit, dashboardHandoff: dashboard,
    }}>
      {enabled && (
        <div
          className="cosmos-backdrop" aria-hidden="true"
          data-exiting={!!exit || !active}
          data-retaining={!active}
          data-handoff={dashboard && !reduce}
        >
          <div className="cosmos-frame universe-art">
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
