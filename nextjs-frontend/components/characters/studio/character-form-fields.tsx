'use client';

import React from 'react';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { FormField } from '@/components/ui/form-field';
import { RELATIONSHIP_STAGE_PRESETS } from '@/lib/character-utils';

export interface CharacterDeepFieldsProps {
  personality: string;
  onPersonalityChange: (v: string) => void;
  appearance: string;
  onAppearanceChange: (v: string) => void;
  abilities: string;
  onAbilitiesChange: (v: string) => void;
  background: string;
  onBackgroundChange: (v: string) => void;
  speakingStyle: string;
  onSpeakingStyleChange: (v: string) => void;
  initialMemory: string;
  onInitialMemoryChange: (v: string) => void;
  exampleDialogues: string;
  onExampleDialoguesChange: (v: string) => void;
  initialRelationshipStage: string;
  onStageChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  initialAffinity: number;
  onAffinityChange: (v: number) => void;
  relationshipDynamic: string;
  onRelationshipDynamicChange: (v: string) => void;
}

export function CharacterDeepFields({
  personality,
  onPersonalityChange,
  appearance,
  onAppearanceChange,
  abilities,
  onAbilitiesChange,
  background,
  onBackgroundChange,
  speakingStyle,
  onSpeakingStyleChange,
  initialMemory,
  onInitialMemoryChange,
  exampleDialogues,
  onExampleDialoguesChange,
  initialRelationshipStage,
  onStageChange,
  initialAffinity,
  onAffinityChange,
  relationshipDynamic,
  onRelationshipDynamicChange,
}: CharacterDeepFieldsProps) {
  return (
    <>
      <DoubleBezel coreClassName="p-6 space-y-4">
        <h2 className="font-display text-base font-bold text-text-primary border-b border-border-hairline pb-2">
          Voice and backstory
        </h2>

        <FormField label="Personality & Psychological Traits">
          {({ id }) => (
            <textarea
              id={id}
              rows={3}
              value={personality}
              onChange={(e) => onPersonalityChange(e.target.value)}
              placeholder="Analytical, sarcastic, protective of research, defensive when embarrassed, fiercely loyal."
              className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          )}
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Physical Appearance">
            {({ id }) => (
              <textarea
                id={id}
                rows={2}
                value={appearance}
                onChange={(e) => onAppearanceChange(e.target.value)}
                placeholder="Chestnut red hair, violet eyes, loose khaki jacket over lab attire."
                className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            )}
          </FormField>

          <FormField label="Abilities & Special Skills">
            {({ id }) => (
              <textarea
                id={id}
                rows={2}
                value={abilities}
                onChange={(e) => onAbilitiesChange(e.target.value)}
                placeholder="Theoretical physics, memory architecture modeling, rapid deductive reasoning."
                className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            )}
          </FormField>
        </div>

        <FormField label="Background & Lore History">
          {({ id }) => (
            <textarea
              id={id}
              rows={3}
              value={background}
              onChange={(e) => onBackgroundChange(e.target.value)}
              placeholder="Born in Tokyo, published neuroscience research at Victor Chondria University at age 17..."
              className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          )}
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Speaking Style & Cadence">
            {({ id }) => (
              <input
                id={id}
                type="text"
                value={speakingStyle}
                onChange={(e) => onSpeakingStyleChange(e.target.value)}
                placeholder="Sharp, articulate, scientific vocabulary, quick comebacks."
                className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            )}
          </FormField>

          <FormField label="Initial Memory Anchors">
            {({ id }) => (
              <input
                id={id}
                type="text"
                value={initialMemory}
                onChange={(e) => onInitialMemoryChange(e.target.value)}
                placeholder="Core memories injected into narrative context."
                className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            )}
          </FormField>
        </div>

        <FormField label="Example Dialogues">
          {({ id }) => (
            <textarea
              id={id}
              rows={3}
              value={exampleDialogues}
              onChange={(e) => onExampleDialoguesChange(e.target.value)}
              placeholder={'User: Is time travel truly feasible?\n{{char}}: "Theoretically, closed timelike curves violate causality, but under Kerr metric singularities..."'}
              className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm font-mono text-xs text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          )}
        </FormField>
      </DoubleBezel>

      <DoubleBezel coreClassName="p-6 space-y-4">
        <h2 className="font-display text-base font-bold text-text-primary border-b border-border-hairline pb-2 flex items-center justify-between">
          <span>Starting relationship</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Initial Relationship Stage">
            {({ id }) => (
              <select
                id={id}
                value={initialRelationshipStage}
                onChange={onStageChange}
                className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
              >
                {RELATIONSHIP_STAGE_PRESETS.map((preset) => (
                  <option key={preset.stage} value={preset.stage}>
                    {preset.label}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          <FormField
            label="Initial Affinity Score"
            labelExtra={
              <span className="font-mono text-xs font-bold text-accent">
                {initialAffinity >= 0 ? `+${initialAffinity}` : initialAffinity}
              </span>
            }
          >
            {({ id }) => (
              <input
                id={id}
                type="range"
                min="-100"
                max="100"
                value={initialAffinity}
                onChange={(e) => onAffinityChange(Number(e.target.value))}
                className="w-full accent-accent cursor-pointer"
              />
            )}
          </FormField>
        </div>

        <FormField label="Relationship Dynamic Description">
          {({ id }) => (
            <input
              id={id}
              type="text"
              value={relationshipDynamic}
              onChange={(e) => onRelationshipDynamicChange(e.target.value)}
              placeholder="e.g. Reluctant partners bound by a dangerous secret"
              className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          )}
        </FormField>
      </DoubleBezel>
    </>
  );
}
