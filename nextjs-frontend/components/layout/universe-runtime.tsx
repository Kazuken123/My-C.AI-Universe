'use client';

import { useEffect } from 'react';
import { initOrbitMotion } from '../../../frontend/js/orbit-motion.js';
import { mountAmbientCanvas } from '../../../frontend/js/ambient-canvas.js';
import { mountLoadingBar } from '../../../frontend/js/loading-bar.js';

export function UniverseRuntime() {
  useEffect(() => {
    const motion = initOrbitMotion();
    const ambient = mountAmbientCanvas();
    const bar = mountLoadingBar();

    return () => {
      motion?.destroy?.();
      ambient?.destroy?.();
      bar?.destroy?.();
    };
  }, []);

  return null;
}
