'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getMotionController,
  type MotionMode,
  type MotionPreferenceState,
} from '@/lib/scene/motion-preference';

interface MotionPreferenceContextValue {
  isPaused: boolean;
  mode: MotionMode;
  osReducedMotion: boolean;
  hasManualOverride: boolean;
  toggleMotion: () => boolean;
  setPaused: (paused: boolean) => void;
  resetOverride: () => void;
}

const DEFAULT_STATE: MotionPreferenceState = {
  paused: false,
  mode: 'running',
  override: null,
  osReducedMotion: false,
  hasManualOverride: false,
};

const MotionPreferenceContext = createContext<MotionPreferenceContextValue>({
  isPaused: false,
  mode: 'running',
  osReducedMotion: false,
  hasManualOverride: false,
  toggleMotion: () => false,
  setPaused: () => {},
  resetOverride: () => {},
});

export function MotionPreferenceProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<MotionPreferenceState>(DEFAULT_STATE);

  useEffect(() => {
    const controller = getMotionController();
    setState(controller.syncFromEnvironment());
    return controller.subscribe((next) => {
      setState(next);
    });
  }, []);

  const toggleMotion = useCallback(() => {
    const controller = getMotionController();
    return controller.toggle();
  }, []);

  const setPaused = useCallback((paused: boolean) => {
    const controller = getMotionController();
    controller.setPaused(paused, { persist: true });
  }, []);

  const resetOverride = useCallback(() => {
    const controller = getMotionController();
    controller.resetOverride();
  }, []);

  const value = useMemo<MotionPreferenceContextValue>(
    () => ({
      isPaused: state.paused,
      mode: state.mode,
      osReducedMotion: state.osReducedMotion,
      hasManualOverride: state.hasManualOverride,
      toggleMotion,
      setPaused,
      resetOverride,
    }),
    [state, toggleMotion, setPaused, resetOverride]
  );

  return (
    <MotionPreferenceContext.Provider value={value}>
      {children}
    </MotionPreferenceContext.Provider>
  );
}

export function useMotionPreference(): MotionPreferenceContextValue {
  return useContext(MotionPreferenceContext);
}
