'use client';

import { useRef, useCallback, useEffect } from 'react';
import { applySpotlightCoordinates, prefersReducedMotion } from '@/lib/spotlight';

interface UseSpotlightOptions {
  disabled?: boolean;
}

export function useSpotlight<T extends HTMLElement = HTMLDivElement>(options: UseSpotlightOptions = {}) {
  const ref = useRef<T | null>(null);
  const disabled = options.disabled ?? false;

  const updateCoordinates = useCallback((clientX: number, clientY: number) => {
    applySpotlightCoordinates(ref.current, clientX, clientY, disabled);
  }, [disabled]);

  const handlePointerMove = useCallback((e: React.PointerEvent<T>) => {
    updateCoordinates(e.clientX, e.clientY);
  }, [updateCoordinates]);

  useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;

    if (typeof window !== 'undefined' && prefersReducedMotion(window)) {
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      applySpotlightCoordinates(el, e.clientX, e.clientY, disabled);
    };

    el.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      el.removeEventListener('pointermove', onPointerMove);
    };
  }, [disabled]);

  return {
    ref,
    onPointerMove: handlePointerMove,
  };
}
