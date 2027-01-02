'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Lock, RefreshCw, Sparkles } from 'lucide-react';
import {
  SCENE_SPARK_MOODS,
  nextSceneSpark,
  type SceneSparkMood,
} from '@/lib/scene/scene-spark-prompts.js';
import {
  SCENE_SPARK_MAX_LENGTH,
  validateSceneSparkSeed,
} from '@/lib/scene-spark-draft';
import { sceneSparkAuthHref } from '@/lib/routes';
import { getFieldA11yProps } from '@/lib/form-a11y';
import { cn } from '@/lib/utils';

const MOOD_LABELS: Record<SceneSparkMood, string> = {
  cozy: 'Cozy',
  mystery: 'Mystery',
  adventure: 'Adventure',
  tension: 'Tension',
};

const SEED_INPUT_ID = 'scene-spark-seed';
const SEED_HINT_ID = 'scene-spark-seed-hint';
const SEED_ERROR_ID = 'scene-spark-error';

export interface SceneSparkGuideProps {
  mode: 'guest' | 'active';
  isDirtyDraft: boolean;
  resetNonce: number;
  onApply: (validatedSeed: string) => boolean;
  onCancel: () => void;
}

export function SceneSparkGuide({
  mode,
  isDirtyDraft,
  resetNonce,
  onApply,
  onCancel,
}: SceneSparkGuideProps) {
  const isGuest = mode === 'guest';
  const [selectedMood, setSelectedMood] = useState<SceneSparkMood | null>(null);
  const [lastPromptIndex, setLastPromptIndex] = useState<number>(-1);
  const [seed, setSeed] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const seedTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSelectedMood(null);
    setLastPromptIndex(-1);
    setSeed('');
    setErrorMessage(null);
  }, [resetNonce, isGuest]);

  const trimmedLength = seed.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().length;
  const isOverLimit = trimmedLength > SCENE_SPARK_MAX_LENGTH;

  const handleSelectMood = (mood: SceneSparkMood) => {
    if (isGuest) return;
    const prevIdx = selectedMood === mood ? lastPromptIndex : -1;
    const picked = nextSceneSpark(mood, prevIdx);
    setSelectedMood(mood);
    setLastPromptIndex(picked.index);
    setSeed(picked.text);
    setErrorMessage(null);
  };

  const handleReroll = () => {
    if (isGuest) return;
    const targetMood: SceneSparkMood = selectedMood || 'cozy';
    const picked = nextSceneSpark(targetMood, selectedMood ? lastPromptIndex : -1);
    setSelectedMood(targetMood);
    setLastPromptIndex(picked.index);
    setSeed(picked.text);
    setErrorMessage(null);
  };

  const handleSeedChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (isGuest) return;
    setSeed(e.target.value);
    if (errorMessage) setErrorMessage(null);
  };

  const handleApplyClick = () => {
    if (isGuest) return;
    if (isDirtyDraft) {
      setErrorMessage("Your draft already has edits. Scene Spark won't overwrite an in-progress draft.");
      return;
    }
    const validation = validateSceneSparkSeed(seed);
    if (!validation.ok) {
      setErrorMessage(validation.message);
      seedTextareaRef.current?.focus();
      return;
    }
    const applied = onApply(validation.value);
    if (!applied) {
      setErrorMessage('Scene Spark could not be applied to this view. Review your draft directly below.');
      return;
    }
    setSeed('');
    setErrorMessage(null);
  };

  const handleCancelClick = () => {
    setSeed('');
    setSelectedMood(null);
    setLastPromptIndex(-1);
    setErrorMessage(null);
    onCancel();
  };

  return (
    <section
      aria-labelledby="scene-spark-heading"
      data-scene-spark-guide={mode}
      className="rounded-xl border border-accent/30 bg-core-elevated/90 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-accent">
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <h3 id="scene-spark-heading" className="font-mono text-xs font-semibold text-accent">
              Scene Spark
            </h3>
          </div>
          <p className="text-xs text-text-secondary">
            {isGuest
              ? 'Sign in to draft an opening scene here and apply it to your character greeting.'
              : 'Pick a curated prompt or write your own opening scene, then apply it to the greeting below.'}
          </p>
        </div>

        {!isGuest && (
          <button
            type="button"
            data-spark-cancel="true"
            onClick={handleCancelClick}
            className="atlas-action atlas-action--secondary atlas-action--compact min-h-[36px] rounded-lg border border-border-hairline bg-white/5 px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary transition-colors"
          >
            Cancel
          </button>
        )}
      </div>

      {isGuest && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-hairline bg-input/80 px-3 py-2.5 text-xs text-text-secondary"
        >
          <span className="inline-flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>Sign in to start a character from a scene. Seed drafting is disabled while signed out.</span>
          </span>
          <Link
            href={sceneSparkAuthHref()}
            className="atlas-action atlas-action--secondary atlas-action--compact inline-flex min-h-[36px] items-center rounded-lg border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 transition-colors"
          >
            Sign in to continue
          </Link>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Scene Spark moods">
        {SCENE_SPARK_MOODS.map((mood) => (
          <button
            key={mood}
            type="button"
            disabled={isGuest}
            aria-pressed={!isGuest && selectedMood === mood}
            onClick={() => handleSelectMood(mood)}
            className={cn(
              'atlas-action atlas-action--secondary atlas-action--compact min-h-[36px] rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
              !isGuest && selectedMood === mood
                ? 'border-accent/60 bg-accent/20 text-text-primary'
                : 'border-border-hairline bg-white/5 text-text-secondary hover:text-text-primary hover:border-border-strong'
            )}
          >
            {MOOD_LABELS[mood]}
          </button>
        ))}

        <button
          type="button"
          disabled={isGuest}
          onClick={handleReroll}
          className="atlas-action atlas-action--secondary atlas-action--compact inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-border-hairline bg-white/5 px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Another prompt</span>
        </button>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={SEED_INPUT_ID} className="font-mono text-xs text-text-secondary">
            Scene seed
          </label>
          <span
            id={SEED_HINT_ID}
            className={cn(
              'font-mono text-[11px]',
              isOverLimit ? 'text-rose-400 font-semibold' : 'text-text-muted'
            )}
          >
            {trimmedLength.toLocaleString('en-US')} / {SCENE_SPARK_MAX_LENGTH.toLocaleString('en-US')} characters
          </span>
        </div>

        <textarea
          ref={seedTextareaRef}
          id={SEED_INPUT_ID}
          rows={3}
          disabled={isGuest}
          value={isGuest ? '' : seed}
          onChange={handleSeedChange}
          placeholder={
            isGuest
              ? 'Sign in to draft an opening scene...'
              : 'Pick a mood above or write a custom opening scene (up to 1,000 characters)...'
          }
          {...getFieldA11yProps({
            invalid: Boolean(errorMessage),
            errorId: SEED_ERROR_ID,
            describedBy: SEED_HINT_ID,
          })}
          className="w-full rounded-lg border border-border-hairline bg-input p-3 text-sm text-text-primary focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed"
        />
      </div>

      {!isGuest && isDirtyDraft && (
        <p
          role="status"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          Your draft already has edits. Scene Spark won&apos;t overwrite an in-progress draft.
        </p>
      )}

      {errorMessage && (
        <p
          id={SEED_ERROR_ID}
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-[11px] text-text-muted">
          Stays local in this studio until you click Save and start scene.
        </span>
        <button
          type="button"
          disabled={isGuest || isDirtyDraft}
          onClick={handleApplyClick}
          className="atlas-action atlas-action--primary inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-accent/45 bg-accent/15 px-4 py-2 text-xs font-semibold text-accent hover:bg-accent/25 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Use as greeting</span>
        </button>
      </div>
    </section>
  );
}
