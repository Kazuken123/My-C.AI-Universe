'use client';

import { useEffect } from 'react';
import { initOrbitMotion } from '@/lib/scene/orbit-motion';
import { mountAmbientCanvas } from '@/lib/scene/ambient-canvas';
import { mountLoadingBar } from '@/lib/scene/loading-bar';
import { initUniverseScenes } from '@/lib/scene/universe-scene';

export function UniverseRuntime() {
  useEffect(() => {
    document.querySelectorAll('[data-ssr-seo-preview]').forEach((node) => node.remove());
    const motion = initOrbitMotion();
    const ambient = mountAmbientCanvas();
    const bar = mountLoadingBar();
    const scenes = initUniverseScenes();

    return () => {
      motion?.destroy?.();
      ambient?.destroy?.();
      bar?.destroy?.();
      scenes?.destroy?.();
    };
  }, []);

  return null;
}
