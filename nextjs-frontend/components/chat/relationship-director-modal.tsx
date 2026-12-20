'use client';

import React, { useState, useEffect, useId } from 'react';
import { X, Sliders, Heart, Shield, AlertTriangle, Sparkles, RefreshCw } from 'lucide-react';
import type { RelationshipMetrics } from '@/types/chat';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { FormField } from '@/components/ui/form-field';
import { RELATIONSHIP_MOODS } from '@/lib/chat-utils';
import { RELATIONSHIP_STAGE_PRESETS } from '@/lib/character-utils';

export interface RelationshipDirectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  relationship: RelationshipMetrics;
  characterName: string;
  relationshipDynamic?: string;
  onSaveOverride: (overrides: {
    affinity: number;
    trust: number;
    strain: number;
    relationshipStage: string;
    relationshipMood: string;
  }) => Promise<void>;
}

export function RelationshipDirectorModal({
  isOpen,
  onClose,
  relationship,
  characterName,
  relationshipDynamic,
  onSaveOverride,
}: RelationshipDirectorModalProps) {
  const titleId = useId();
  const [affinity, setAffinity] = useState(relationship.affinity ?? 0);
  const [trust, setTrust] = useState(relationship.trust ?? 0);
  const [strain, setStrain] = useState(relationship.strain ?? 0);
  const [stage, setStage] = useState(relationship.relationshipStage || 'Stranger / Neutral');
  const [mood, setMood] = useState(relationship.relationshipMood || 'Calm');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setAffinity(relationship.affinity ?? 0);
    setTrust(relationship.trust ?? 0);
    setStrain(relationship.strain ?? 0);
    setStage(relationship.relationshipStage || 'Stranger / Neutral');
    setMood(relationship.relationshipMood || 'Calm');
  }, [isOpen, relationship.affinity, relationship.trust, relationship.strain, relationship.relationshipStage, relationship.relationshipMood]);

  const handleStagePresetSelect = (presetStage: string) => {
    setStage(presetStage);
    const matched = RELATIONSHIP_STAGE_PRESETS.find((p) => p.stage === presetStage);
    if (matched) {
      setAffinity(matched.affinity);
      setTrust(matched.trust);
    }
  };

  const handleApply = async () => {
    setIsSaving(true);
    try {
      await onSaveOverride({
        affinity,
        trust,
        strain,
        relationshipStage: stage,
        relationshipMood: mood,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ModalDialog
      isOpen={isOpen}
      onClose={onClose}
      variant="modal"
      labelledBy={titleId}
      className="w-full max-w-lg"
    >
      <DoubleBezel coreClassName="p-6 space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-hairline pb-3">
          <div className="flex items-center gap-2 text-accent">
            <Sliders className="h-4 w-4" />
            <h2 id={titleId} className="font-display text-base font-bold text-text-primary">
              Relationship Director: {characterName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Relationship Director"
            className="icon-btn h-7 w-7 text-text-muted hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

          {/* Dynamic Rule Banner if present */}
          {relationshipDynamic && (
            <div className="rounded-xl border border-accent/30 bg-accent/10 p-3 space-y-1">
              <span className="font-mono text-[10px] uppercase font-bold tracking-wider text-accent flex items-center gap-1">
                <Sparkles className="h-3 w-3" />
                Dynamic Directive
              </span>
              <p className="text-xs text-text-secondary italic">
                {relationshipDynamic}
              </p>
            </div>
          )}

          {/* 4 Metric Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="rounded-lg border border-border-hairline bg-white/[0.03] p-2.5 space-y-1">
              <div className="flex items-center justify-center gap-1 text-[11px] text-text-muted">
                <Heart className="h-3 w-3 text-rose-400" />
                <span>Affinity</span>
              </div>
              <p className="font-mono text-sm font-bold text-text-primary">
                {affinity >= 0 ? `+${affinity}` : affinity}
              </p>
            </div>

            <div className="rounded-lg border border-border-hairline bg-white/[0.03] p-2.5 space-y-1">
              <div className="flex items-center justify-center gap-1 text-[11px] text-text-muted">
                <Shield className="h-3 w-3 text-sky-400" />
                <span>Trust</span>
              </div>
              <p className="font-mono text-sm font-bold text-text-primary">
                {trust >= 0 ? `+${trust}` : trust}
              </p>
            </div>

            <div className="rounded-lg border border-border-hairline bg-white/[0.03] p-2.5 space-y-1">
              <div className="flex items-center justify-center gap-1 text-[11px] text-text-muted">
                <AlertTriangle className="h-3 w-3 text-amber-400" />
                <span>Strain</span>
              </div>
              <p className="font-mono text-sm font-bold text-text-primary">
                {strain}
              </p>
            </div>

            <div className="rounded-lg border border-border-hairline bg-white/[0.03] p-2.5 space-y-1">
              <div className="flex items-center justify-center gap-1 text-[11px] text-text-muted">
                <Sparkles className="h-3 w-3 text-emerald-400" />
                <span>Mood</span>
              </div>
              <p className="font-mono text-xs font-bold text-emerald-400 truncate">
                {mood}
              </p>
            </div>
          </div>

          {/* Controls */}
          <div className="space-y-4 pt-1">
            {/* Stage Preset */}
            <FormField label="Relationship Stage Preset">
              {({ id }) => (
                <select
                  id={id}
                  value={stage}
                  onChange={(e) => handleStagePresetSelect(e.target.value)}
                  className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-xs text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
                >
                  <option value="">Infer from current scores</option>
                  {RELATIONSHIP_STAGE_PRESETS.map((preset) => (
                    <option key={preset.stage} value={preset.stage}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>

            {/* Affinity Slider */}
            <FormField
              label="Manual Affinity Adjustment"
              labelExtra={
                <span className="font-mono text-xs font-bold text-accent">
                  {affinity >= 0 ? `+${affinity}` : affinity}
                </span>
              }
            >
              {({ id }) => (
                <input
                  id={id}
                  type="range"
                  min="-100"
                  max="100"
                  value={affinity}
                  onChange={(e) => { setAffinity(Number(e.target.value)); setStage(''); }}
                  className="w-full accent-accent cursor-pointer"
                />
              )}
            </FormField>

            {/* Mood & Strain Row */}
            <div className="grid grid-cols-2 gap-3 items-end">
              <FormField label="Current Emotional Mood">
                {({ id }) => (
                  <select
                    id={id}
                    value={mood}
                    onChange={(e) => setMood(e.target.value)}
                    className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-xs text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
                  >
                    {RELATIONSHIP_MOODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </FormField>

              <div>
                <button
                  type="button"
                  onClick={() => setStrain(0)}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-border-hairline bg-white/5 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Reset Strain to 0</span>
                </button>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-border-hairline">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border-hairline bg-white/5 px-4 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={isSaving}
              className="btn-island py-2 px-4 text-xs"
            >
              <span>{isSaving ? 'Applying...' : 'Apply Overrides'}</span>
            </button>
          </div>
        </DoubleBezel>
    </ModalDialog>
  );
}
