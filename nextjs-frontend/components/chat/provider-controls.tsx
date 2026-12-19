'use client';

import React from 'react';
import { Cpu, Sparkles } from 'lucide-react';
import type { GlmEndpointStatus } from '@/types/api';
import {
  getAvailableProviders,
  GLM_REASONING_LEVELS,
  normalizeReasoningLevel,
  resolveSupportedProvider,
  type GlmReasoningLevel,
} from '@/lib/chat-utils';

export function formatProviderOptionLabel(
  provider: { id: string; label: string },
  glmStatus?: GlmEndpointStatus | null
): string {
  if (provider.id === 'colab_glm') {
    return `${provider.label} (${
      glmStatus?.online ? `● Online ${glmStatus.quantTier || '3.05'} bpw` : '○ Offline'
    })`;
  }
  return provider.label;
}

export function formatGlmStatusLabel(
  glmStatus?: GlmEndpointStatus | null,
  includePrefix = false
): string {
  if (glmStatus?.online) {
    return `${includePrefix ? '● Colab G4 Online' : '● Online'} (${glmStatus.quantTier || '3.05'} bpw)`;
  }
  return includePrefix ? '○ Colab G4 Offline' : '○ Offline';
}

export interface AiProviderSelectProps {
  value: string;
  onChange: (provider: string) => void;
  isAdmin?: boolean;
  glmStatus?: GlmEndpointStatus | null;
  layout?: 'popover' | 'toolbar' | 'field';
  id?: string;
  ariaLabel?: string;
}

export function AiProviderSelect({
  value,
  onChange,
  isAdmin = false,
  glmStatus = null,
  layout = 'toolbar',
  id,
  ariaLabel,
}: AiProviderSelectProps) {
  const providers = getAvailableProviders(isAdmin);
  const resolvedValue = resolveSupportedProvider(value, isAdmin);

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(resolveSupportedProvider(e.target.value, isAdmin));
  };

  if (layout === 'popover') {
    return (
      <div className="flex items-center justify-between p-2 rounded-lg hover:bg-white/[0.04]">
        <div className="flex items-center gap-2 text-text-secondary">
          <Cpu className="h-4 w-4 text-text-muted" />
          <span>AI Model</span>
        </div>
        <select
          id={id}
          aria-label={ariaLabel || 'AI Model'}
          value={resolvedValue}
          onChange={handleChange}
          className="rounded bg-transparent text-xs text-text-primary cursor-pointer text-right font-medium max-w-[160px] truncate"
        >
          {providers.map((prov) => (
            <option key={prov.id} value={prov.id} className="bg-core text-text-primary">
              {formatProviderOptionLabel(prov, glmStatus)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (layout === 'field') {
    return (
      <div className="select-wrap">
        <select
          id={id}
          aria-label={ariaLabel}
          className="select-control"
          value={resolvedValue}
          onChange={handleChange}
        >
          {providers.map((prov) => (
            <option key={prov.id} value={prov.id}>
              {formatProviderOptionLabel(prov, glmStatus)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <select
      id={id}
      aria-label={ariaLabel || 'AI Engine'}
      value={resolvedValue}
      onChange={handleChange}
      className="select-control min-w-0 max-w-full flex-[1_1_10rem] truncate"
      style={{ minHeight: '34px', fontSize: '.76rem', width: 'auto' }}
    >
      {providers.map((prov) => (
        <option key={prov.id} value={prov.id}>
          {formatProviderOptionLabel(prov, glmStatus)}
        </option>
      ))}
    </select>
  );
}

export interface GlmStatusBadgeProps {
  isAdmin?: boolean;
  glmStatus?: GlmEndpointStatus | null;
  layout?: 'popover' | 'toolbar' | 'field';
}

export function GlmStatusBadge({
  isAdmin = false,
  glmStatus = null,
  layout = 'toolbar',
}: GlmStatusBadgeProps) {
  if (!isAdmin) return null;

  if (layout === 'popover') {
    if (!glmStatus) return null;
    return (
      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-mono">
        <span className="text-text-muted">Colab G4</span>
        <span className={glmStatus.online ? 'text-emerald-400' : 'text-text-muted'}>
          {formatGlmStatusLabel(glmStatus, false)}
        </span>
      </div>
    );
  }

  if (layout === 'field') {
    return (
      <div
        style={{
          marginTop: '6px',
          fontSize: '.74rem',
          color: glmStatus?.online ? '#34d399' : 'var(--text-muted)',
        }}
      >
        {formatGlmStatusLabel(glmStatus, true)}
      </div>
    );
  }

  return (
    <span
      className={`font-mono text-[11px] ${glmStatus?.online ? 'text-emerald-400' : 'text-text-muted'}`}
      title="Colab G4 Endpoint Status"
    >
      {formatGlmStatusLabel(glmStatus, false)}
    </span>
  );
}

export interface GlmReasoningSelectProps {
  value: GlmReasoningLevel;
  onChange?: (level: GlmReasoningLevel) => void;
  isAdmin?: boolean;
  aiProvider: string;
  layout?: 'popover' | 'toolbar';
}

export function GlmReasoningSelect({
  value,
  onChange,
  isAdmin = false,
  aiProvider,
  layout = 'toolbar',
}: GlmReasoningSelectProps) {
  if (!isAdmin || aiProvider !== 'colab_glm' || !onChange) return null;

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(normalizeReasoningLevel(e.target.value));
  };

  if (layout === 'popover') {
    return (
      <div className="flex items-center justify-between p-2 rounded-lg hover:bg-white/[0.04]">
        <div className="flex items-center gap-2 text-text-secondary">
          <Sparkles className="h-4 w-4 text-accent" />
          <span>Reasoning</span>
        </div>
        <select
          aria-label="GLM Reasoning Level"
          value={value}
          onChange={handleChange}
          className="rounded bg-transparent text-xs text-text-primary cursor-pointer text-right font-medium"
        >
          {GLM_REASONING_LEVELS.map((lvl) => (
            <option key={lvl.id} value={lvl.id} className="bg-core text-text-primary">
              {lvl.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <select
      aria-label="GLM Reasoning Level"
      value={value}
      onChange={handleChange}
      className="select-control min-w-0 max-w-full truncate"
      style={{ minHeight: '34px', fontSize: '.76rem', width: 'auto' }}
    >
      {GLM_REASONING_LEVELS.map((lvl) => (
        <option key={lvl.id} value={lvl.id}>
          Reasoning: {lvl.label}
        </option>
      ))}
    </select>
  );
}
