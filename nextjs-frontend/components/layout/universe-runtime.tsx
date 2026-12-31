'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { initOrbitMotion } from '@/lib/scene/orbit-motion';
import {
  isAmbientCanvasOccludedRoute,
  mountAmbientCanvas,
  type AmbientMotionCanvas,
} from '@/lib/scene/ambient-canvas';
import { mountLoadingBar } from '@/lib/scene/loading-bar';
import { initUniverseScenes } from '@/lib/scene/universe-scene';

export function UniverseRuntime() {
  const pathname = usePathname();
  const ambientRef = useRef<AmbientMotionCanvas | null>(null);
  const initialRoutePausedRef = useRef(isAmbientCanvasOccludedRoute(pathname));

  useEffect(() => {
    const motion = initOrbitMotion();
    const ambient = mountAmbientCanvas({ routePaused: initialRoutePausedRef.current });
    ambientRef.current = ambient.instance;
    const bar = mountLoadingBar();
    const scenes = initUniverseScenes();

    return () => {
      ambientRef.current = null;
      motion?.destroy?.();
      ambient?.destroy?.();
      bar?.destroy?.();
      scenes?.destroy?.();
    };
  }, []);

  useEffect(() => {
    ambientRef.current?.setRoutePaused(isAmbientCanvasOccludedRoute(pathname));
  }, [pathname]);

  return null;
}
