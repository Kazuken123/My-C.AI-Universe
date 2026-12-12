'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { GlmEndpointStatus } from '@/types/api';

/**
 * Polls the Colab G4 GLM endpoint status once when the current user is an admin.
 */
export function useGlmStatus(isAdmin: boolean): GlmEndpointStatus | null {
  const [glmStatus, setGlmStatus] = useState<GlmEndpointStatus | null>(null);

  useEffect(() => {
    if (!isAdmin) {
      setGlmStatus(null);
      return;
    }
    let cancelled = false;
    api.getColabGlmStatus({ silent: true })
      .then((status) => {
        if (!cancelled) setGlmStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  return glmStatus;
}
