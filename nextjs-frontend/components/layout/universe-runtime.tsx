'use client';

import { useEffect } from 'react';
import { initOrbitMotion } from '../../../frontend/js/orbit-motion.js';
import { mountAmbientCanvas } from '../../../frontend/js/ambient-canvas.js';
import { mountLoadingBar } from '../../../frontend/js/loading-bar.js';
import { initUniverseScenes } from '../../../frontend/js/universe-scene.js';

export function UniverseRuntime() {
  useEffect(() => {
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
