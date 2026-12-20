'use client';

import React, { useState } from 'react';
import { Monitor, RefreshCw } from 'lucide-react';
import { useUserPreferences } from '@/context/user-preferences-context';
import { useMotionPreference } from '@/context/motion-preference-context';
import {
  INTERFACE_DENSITY_OPTIONS,
  RENDER_QUALITY_OPTIONS,
  RENDER_QUALITY_SPECS,
  SURFACE_EFFECT_OPTIONS,
  UI_SCALE_OPTIONS,
  VIEWPORT_LAYOUT_OPTIONS,
} from '../../../shared/domain/user-preferences.js';

function formatGpuLabel(rawRenderer: string): string {
  if (!rawRenderer) return 'Not exposed by browser';
  const cleaned = rawRenderer
    .replace(/^ANGLE\s*\((.*)\)$/i, '$1')
    .replace(/^([^,]+),\s*\1\s+/i, '$1 ')
    .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
    .replace(/\s+(Direct3D\d+.*|vs_\d+_\d+.*|ps_\d+_\d+.*|OpenGL.*)$/i, '')
    .replace(/^([A-Za-z]+),\s*/, '')
    .trim();
  return cleaned || rawRenderer.trim();
}

export function SettingsDisplayPanel() {
  const {
    deviceProfile,
    displayPreferences,
    effectiveSettings,
    updateDisplayPreferences,
    redetectHardware,
  } = useUserPreferences();
  const { isPaused, hasManualOverride, osReducedMotion, setPaused, resetOverride } = useMotionPreference();
  const [redetectFeedback, setRedetectFeedback] = useState<string | null>(null);

  const { specs } = deviceProfile;
  const gpuLabel = formatGpuLabel(specs.gpuRenderer);
  const nativeAspect = Math.round((specs.screenWidth / Math.max(1, specs.screenHeight)) * 100) / 100;
  const displayClassLabel =
    specs.screenWidth >= 3000 && nativeAspect >= 2.0
      ? `Ultrawide (${nativeAspect}:1)`
      : `${deviceProfile.resolutionLabel} (${nativeAspect}:1)`;
  const colorLabel = `${specs.colorGamut.toUpperCase()}${specs.hdr ? ' · HDR' : ' · SDR'}`;
  const hardwareLabel = [
    specs.cpuCores ? `${specs.cpuCores} cores` : null,
    specs.memoryGb ? `${specs.memoryGb} GB RAM` : null,
  ]
    .filter(Boolean)
    .join(' · ') || 'Browser-limited';

  const handleRedetectAuto = () => {
    const fresh = redetectHardware(true);
    setRedetectFeedback(`Matched to ${fresh.resolutionLabel} (${fresh.hardwareTier} tier).`);
    setTimeout(() => setRedetectFeedback(null), 3200);
  };

  const motionMode: 'system' | 'running' | 'paused' = !hasManualOverride
    ? 'system'
    : isPaused
      ? 'paused'
      : 'running';

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h3>Display &amp; High-Resolution Engine</h3>
          <p>
            Automatically reads this device&apos;s display and GPU specs to configure scaling, layout width, WebGL
            resolution, and surface clarity. Saved locally per device.
          </p>
        </div>
      </div>

      {/* Live Hardware Telemetry Card */}
      <div className="settings-card settings-telemetry-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">
            <Monitor size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>Detected Hardware &amp; Display Specs</span>
          </span>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={handleRedetectAuto}
          >
            <RefreshCw size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>Re-detect &amp; Apply Auto</span>
          </button>
        </div>

        <div className="settings-telemetry-grid">
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">Native Resolution</span>
            <span className="settings-telemetry-value">
              {deviceProfile.physicalWidth} × {deviceProfile.physicalHeight} px
            </span>
          </div>
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">Viewport · DPR</span>
            <span className="settings-telemetry-value">
              {specs.viewportWidth} × {specs.viewportHeight} · {specs.devicePixelRatio}×
            </span>
          </div>
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">Display Class</span>
            <span className="settings-telemetry-value" title={displayClassLabel}>
              {displayClassLabel}
            </span>
          </div>
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">Color Space</span>
            <span className="settings-telemetry-value">{colorLabel}</span>
          </div>
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">CPU · Memory</span>
            <span className="settings-telemetry-value">{hardwareLabel}</span>
          </div>
          <div className="settings-telemetry-item">
            <span className="settings-telemetry-label">GPU Renderer</span>
            <span className="settings-telemetry-value" title={specs.gpuRenderer || undefined}>
              {gpuLabel}
            </span>
          </div>
        </div>

        <div className="settings-auto-banner" role="status">
          <span>
            <strong>Auto-Profile:</strong> {deviceProfile.summary}
          </span>
          {redetectFeedback && <span>{redetectFeedback}</span>}
        </div>
      </div>

      {/* UI Scale */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Interface Scale</span>
          <span className="mono-tag">Active: {effectiveSettings.uiScalePercent}% ({effectiveSettings.rootFontSizePx}px)</span>
        </div>
        <p className="settings-card-desc">
          Scales typography, controls, and spacing cleanly across 1080p, 1440p, 4K, and ultrawide displays.
        </p>
        <div className="settings-option-grid settings-option-grid--3" role="group" aria-label="Interface scale">
          {UI_SCALE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={displayPreferences.uiScale === opt.id}
              onClick={() => updateDisplayPreferences({ uiScale: opt.id })}
            >
              <span style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 6 }}>
                <span>{opt.label}</span>
                {opt.id === 'auto' && (
                  <span className="settings-option-badge">{deviceProfile.recommended.uiScale}%</span>
                )}
              </span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Workspace Layout Width */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Workspace Layout Width</span>
          <span className="mono-tag">Active: {effectiveSettings.viewportLayout} ({effectiveSettings.containerMaxWidth})</span>
        </div>
        <p className="settings-card-desc">
          Expands container width, sidebar rail, and card grids so large monitors use screen real estate properly.
        </p>
        <div className="settings-option-grid" role="group" aria-label="Workspace layout width">
          {VIEWPORT_LAYOUT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={displayPreferences.viewportLayout === opt.id}
              onClick={() => updateDisplayPreferences({ viewportLayout: opt.id })}
            >
              <span style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 6 }}>
                <span>{opt.label}</span>
                {opt.id === 'auto' && (
                  <span className="settings-option-badge">{deviceProfile.recommended.viewportLayout}</span>
                )}
              </span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Graphics & WebGL Resolution */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Graphics &amp; Canvas Resolution</span>
          <span className="mono-tag">
            Active: {RENDER_QUALITY_SPECS[effectiveSettings.renderQuality].label}
          </span>
        </div>
        <p className="settings-card-desc">
          Controls the live black-hole WebGL shader backing pixel budget, DPR cap, frame-rate ceiling, and ambient starfield density.
        </p>
        <div className="settings-option-grid" role="group" aria-label="Graphics and canvas resolution">
          {RENDER_QUALITY_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={displayPreferences.renderQuality === opt.id}
              onClick={() => updateDisplayPreferences({ renderQuality: opt.id })}
            >
              <span style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 6 }}>
                <span>{opt.label}</span>
                {opt.id === 'auto' && (
                  <span className="settings-option-badge">{deviceProfile.recommended.renderQuality}</span>
                )}
              </span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Surface Effects & Density */}
      <div className="settings-modal-grid">
        <div className="settings-card">
          <span className="settings-card-title">Surface Effects</span>
          <p className="settings-card-desc">
            Choose translucent glass blur or lightweight solid panels.
          </p>
          <div className="settings-option-grid" role="group" aria-label="Surface effects">
            {SURFACE_EFFECT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="settings-option-card"
                aria-pressed={displayPreferences.surfaceEffects === opt.id}
                onClick={() => updateDisplayPreferences({ surfaceEffects: opt.id })}
              >
                <span>{opt.label}</span>
                <span className="settings-option-sub">{opt.description}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-card">
          <span className="settings-card-title">Interface Density</span>
          <p className="settings-card-desc">
            Adjust padding and breathing room across panels.
          </p>
          <div className="settings-option-grid" role="group" aria-label="Interface density">
            {INTERFACE_DENSITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="settings-option-card"
                aria-pressed={displayPreferences.interfaceDensity === opt.id}
                onClick={() => updateDisplayPreferences({ interfaceDensity: opt.id })}
              >
                <span>{opt.label}</span>
                <span className="settings-option-sub">{opt.description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Ambient Motion */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Ambient Motion</span>
          <span className="mono-tag">OS: {osReducedMotion ? 'Reduce Motion' : 'Full Motion'}</span>
        </div>
        <div className="settings-option-grid settings-option-grid--3" role="group" aria-label="Ambient motion preference">
          <button
            type="button"
            className="settings-option-card"
            aria-pressed={motionMode === 'system'}
            onClick={() => resetOverride()}
          >
            <span>Follow OS</span>
            <span className="settings-option-sub">Matches system setting</span>
          </button>
          <button
            type="button"
            className="settings-option-card"
            aria-pressed={motionMode === 'running'}
            onClick={() => setPaused(false)}
          >
            <span>Running</span>
            <span className="settings-option-sub">Animate starfield &amp; scene</span>
          </button>
          <button
            type="button"
            className="settings-option-card"
            aria-pressed={motionMode === 'paused'}
            onClick={() => setPaused(true)}
          >
            <span>Paused</span>
            <span className="settings-option-sub">Static backdrop frame</span>
          </button>
        </div>
      </div>
    </div>
  );
}
