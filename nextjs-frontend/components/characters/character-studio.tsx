'use client';

import { EditorSkeleton } from '@/components/ui/editor-skeleton';
import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Sparkles,
  Shuffle,
  ArrowRight,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Mic,
  X,
} from 'lucide-react';
import type { CharacterCreatePayload, CharacterExpressionsMap } from '@/types/character';
import { api } from '@/lib/api';
import type { CharacterExpressionKey } from '../../../shared/domain/character-expressions.js';
import { useAuth } from '@/context/auth-context';
import { DoubleBezel } from '@/components/ui/double-bezel';
import { StatusBanner } from '@/components/ui/status-banner';
import { FormField } from '@/components/ui/form-field';
import { VoicePickerModal } from '@/components/characters/voice-picker-modal';
import { getFieldA11yProps, getFormErrorId } from '@/lib/form-a11y';
import { characterChatHref } from '@/lib/routes';
import {
  RELATIONSHIP_STAGE_PRESETS,
  PRESET_AVATAR_SEEDS,
} from '@/lib/character-utils';
import { cn } from '@/lib/utils';
import { SynthesisAccelerators } from './studio/synthesis-accelerators';
import { ExpressionPackPanel } from './studio/expression-pack-panel';
import { CharacterDeepFields } from './studio/character-form-fields';
import { CharacterLivePreview } from './studio/character-live-preview';

const STUDIO_ERROR_ID = getFormErrorId('character-studio');

function EditParamSync({ onSync }: { onSync: (editId: string | null) => void }) {
  const searchParams = useSearchParams();
  const editId = searchParams.get('edit');

  useEffect(() => {
    onSync(editId);
  }, [editId, onSync]);

  return null;
}

export function CharacterStudio() {
  const router = useRouter();
  const { user } = useAuth();

  const [hydrated, setHydrated] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const handleSyncEditId = useCallback((nextEditId: string | null) => {
    setEditId((prev) => (prev === nextEditId ? prev : nextEditId));
  }, []);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [errorField, setErrorField] = useState<'name' | null>(null);

  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [categories, setCategories] = useState('Roleplay, Anime');
  const [greeting, setGreeting] = useState('');
  const [avatar, setAvatar] = useState('');
  const [expressions, setExpressions] = useState<CharacterExpressionsMap>({});
  const [previewExpressionKey, setPreviewExpressionKey] = useState<CharacterExpressionKey | ''>('');
  const [isGeneratingAvatarAI, setIsGeneratingAvatarAI] = useState(false);
  const [isGeneratingPackAI, setIsGeneratingPackAI] = useState(false);
  const [generatingExprKey, setGeneratingExprKey] = useState<string | null>(null);
  const exprUploadRef = React.useRef<HTMLInputElement>(null);
  const [uploadTargetKey, setUploadTargetKey] = useState<CharacterExpressionKey | null>(null);
  const [personality, setPersonality] = useState('');
  const [appearance, setAppearance] = useState('');
  const [abilities, setAbilities] = useState('');
  const [background, setBackground] = useState('');
  const [speakingStyle, setSpeakingStyle] = useState('');
  const [exampleDialogues, setExampleDialogues] = useState('');
  const [initialMemory, setInitialMemory] = useState('');
  const [initialAffinity, setInitialAffinity] = useState(0);
  const [initialRelationshipStage, setInitialRelationshipStage] = useState('Stranger / Neutral');
  const [relationshipDynamic, setRelationshipDynamic] = useState('');
  const [wikiUrl, setWikiUrl] = useState('');
  const [voiceId, setVoiceId] = useState('');
  const [voiceName, setVoiceName] = useState('');
  const [isVoicePickerOpen, setIsVoicePickerOpen] = useState(false);

  const [aiConcept, setAiConcept] = useState('');
  const [isGeneratingAI, setIsGeneratingAI] = useState(false);
  const [wikiInput, setWikiInput] = useState('');
  const [isExtractingWiki, setIsExtractingWiki] = useState(false);

  const loadForEdit = useCallback(async (id: string) => {
    try {
      setLoadingInitial(true);
      setEditLoadFailed(false);
      const char = await api.getCharacter(id);
      setName(char.name || '');
      setTagline(char.tagline || '');
      setCategories(
        Array.isArray(char.categories)
          ? char.categories.join(', ')
          : (char.categories as unknown as string) || ''
      );
      setGreeting(char.greeting || '');
      setAvatar(char.avatar || '');
      setExpressions(char.expressions && typeof char.expressions === 'object' ? char.expressions : {});
      setPreviewExpressionKey('');
      setPersonality(char.personality || '');
      setAppearance(char.appearance || '');
      setAbilities(char.abilities || '');
      setBackground(char.background || '');
      setSpeakingStyle(char.speaking_style || char.speakingStyle || '');
      setExampleDialogues(char.example_dialogues || char.exampleDialogues || '');
      setInitialMemory(char.initial_memory || char.initialMemory || '');
      setInitialAffinity(char.initialAffinity ?? char.initial_affinity ?? 0);
      setVoiceId(char.voiceId || char.voice_id || '');
      setVoiceName(char.voiceName || char.voice_name || '');
      setInitialRelationshipStage(
        char.initialRelationshipStage || char.initial_relationship_stage || 'Stranger / Neutral'
      );
      setRelationshipDynamic(char.relationshipDynamic || char.relationship_dynamic || '');
      setWikiUrl(char.wiki || char.wikiUrl || char.wiki_url || '');
    } catch (err: unknown) {
      setEditLoadFailed(true);
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load character data' });
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    if (editId) loadForEdit(editId);
  }, [editId, loadForEdit]);

  const handleGenerateAI = async () => {
    if (!aiConcept.trim()) {
      setStatusMessage({ type: 'error', text: 'Enter a concept prompt for the AI synthesizer.' });
      return;
    }
    setIsGeneratingAI(true);
    setStatusMessage(null);
    try {
      const res = await api.generateCharacterAI(aiConcept.trim());
      if (res) {
        if (res.name) setName(res.name);
        if (res.tagline) setTagline(res.tagline);
        if (res.greeting) setGreeting(res.greeting);
        if (res.personality) setPersonality(res.personality);
        if (res.appearance) setAppearance(res.appearance);
        if (res.abilities) setAbilities(res.abilities);
        if (res.background) setBackground(res.background);
        if (res.speaking_style) setSpeakingStyle(res.speaking_style);
        if (res.avatar) setAvatar(res.avatar);
        if (Array.isArray(res.categories)) setCategories(res.categories.join(', '));
        setStatusMessage({
          type: 'success',
          text: `Synthesized character profile for "${res.name || 'new character'}"!`,
        });
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'AI generation failed' });
    } finally {
      setIsGeneratingAI(false);
    }
  };

  const handleExtractWiki = async () => {
    if (!wikiInput.trim()) {
      setStatusMessage({ type: 'error', text: 'Provide a valid Wikipedia or Fandom URL.' });
      return;
    }
    setIsExtractingWiki(true);
    setStatusMessage(null);
    try {
      const res = await api.parseWiki(wikiInput.trim());
      const c = res.character || res;
      if (c) {
        if (c.name) setName(c.name);
        if (c.tagline) setTagline(c.tagline);
        if (c.personality) setPersonality(c.personality);
        if (c.appearance) setAppearance(c.appearance);
        if (c.background) setBackground(c.background);
        if (c.speaking_style) setSpeakingStyle(c.speaking_style);
        if (c.initial_memory) setInitialMemory(c.initial_memory);
        setWikiUrl(wikiInput.trim());
        setStatusMessage({
          type: 'success',
          text: `Extracted canon lore & dialogue patterns for "${c.name || 'character'}"!`,
        });
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Wiki extraction failed' });
    } finally {
      setIsExtractingWiki(false);
    }
  };

  const handleRandomAvatar = () => {
    const randomSeed =
      PRESET_AVATAR_SEEDS[Math.floor(Math.random() * PRESET_AVATAR_SEEDS.length)] +
      '_' +
      Math.floor(Math.random() * 1000);
    setAvatar(`https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(randomSeed)}`);
    setPreviewExpressionKey('');
  };

  const buildImageGenPayload = (expression?: CharacterExpressionKey) => ({
    name: name.trim(),
    tagline: tagline.trim(),
    appearance: appearance.trim(),
    personality: personality.trim(),
    ...(expression ? { expression } : {}),
  });

  const handleGenerateAvatarAI = async () => {
    if (!name.trim() && !appearance.trim() && !tagline.trim()) {
      setStatusMessage({ type: 'error', text: 'Enter a character name or appearance before generating an AI portrait.' });
      return;
    }
    setIsGeneratingAvatarAI(true);
    setStatusMessage(null);
    try {
      const res = await api.generateCharacterImage(buildImageGenPayload());
      if (res?.url) {
        setAvatar(res.url);
        setPreviewExpressionKey('');
        setStatusMessage({ type: 'success', text: `Generated AI portrait and saved to DB (${res.provider}).` });
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'AI portrait generation failed' });
    } finally {
      setIsGeneratingAvatarAI(false);
    }
  };

  const handleGenerateExpressionSlot = async (key: CharacterExpressionKey) => {
    if (!name.trim() && !appearance.trim() && !tagline.trim()) {
      setStatusMessage({ type: 'error', text: 'Enter a character name or appearance first.' });
      return;
    }
    setGeneratingExprKey(key);
    setStatusMessage(null);
    try {
      const res = await api.generateCharacterImage(buildImageGenPayload(key));
      if (res?.url) {
        setExpressions((prev) => ({ ...prev, [key]: res.url }));
        setPreviewExpressionKey(key);
        if (key === 'neutral' && !avatar.trim()) setAvatar(res.url);
        setStatusMessage({ type: 'success', text: `Generated ${key} expression (${res.provider}).` });
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : `Failed to generate ${key}` });
    } finally {
      setGeneratingExprKey(null);
    }
  };

  const handleGenerateExpressionPack = async () => {
    if (!name.trim() && !appearance.trim() && !tagline.trim()) {
      setStatusMessage({ type: 'error', text: 'Enter a character name or appearance first.' });
      return;
    }
    setIsGeneratingPackAI(true);
    setStatusMessage(null);
    try {
      const res = await api.generateCharacterExpressions(buildImageGenPayload());
      if (res?.expressions) {
        setExpressions((prev) => ({ ...prev, ...res.expressions }));
        if (res.avatar && !avatar.trim()) setAvatar(res.avatar);
        const firstKey = (res.expressions.neutral ? 'neutral' : Object.keys(res.expressions)[0] || '') as
          | CharacterExpressionKey
          | '';
        setPreviewExpressionKey(firstKey);
        setStatusMessage({
          type: 'success',
          text: `Generated ${Object.keys(res.expressions).length} facial expressions (${res.provider}).`,
        });
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Expression pack generation failed' });
    } finally {
      setIsGeneratingPackAI(false);
    }
  };

  const handleExpressionFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetKey = uploadTargetKey;
    e.target.value = '';
    if (!file || !targetKey) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const uploaded = await api.uploadAvatar(dataUrl);
        if (uploaded?.url) {
          setExpressions((prev) => ({ ...prev, [targetKey]: uploaded.url }));
          setPreviewExpressionKey(targetKey);
        }
      } catch (err: unknown) {
        setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Expression upload failed' });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleStageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedStage = e.target.value;
    setInitialRelationshipStage(selectedStage);
    const matched = RELATIONSHIP_STAGE_PRESETS.find((p) => p.stage === selectedStage);
    if (matched) setInitialAffinity(matched.affinity);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorField('name');
      setStatusMessage({ type: 'error', text: 'Character name is required.' });
      return;
    }

    setSubmitting(true);
    setErrorField(null);
    setStatusMessage(null);

    const parsedCategories = categories.split(',').map((s) => s.trim()).filter(Boolean);
    const payload: CharacterCreatePayload = {
      name: name.trim(),
      tagline: tagline.trim(),
      avatar: avatar.trim() || undefined,
      expressions,
      greeting: greeting.trim(),
      categories: parsedCategories.length > 0 ? parsedCategories : ['Roleplay'],
      personality: personality.trim(),
      appearance: appearance.trim(),
      abilities: abilities.trim(),
      background: background.trim(),
      speaking_style: speakingStyle.trim(),
      example_dialogues: exampleDialogues.trim(),
      initial_memory: initialMemory.trim(),
      initial_affinity: initialAffinity,
      initial_relationship_stage: initialRelationshipStage,
      relationship_dynamic: relationshipDynamic.trim(),
      wiki: wikiUrl.trim() || undefined,
      voice_provider: voiceId ? 'fish_audio' : 'browser',
      voice_id: voiceId.trim(),
      voiceId: voiceId.trim(),
      voice_name: voiceName.trim(),
      voiceName: voiceName.trim(),
    };

    try {
      const savedCharacter = editId
        ? await api.updateCharacter(editId, payload)
        : await api.createCharacter(payload);

      setStatusMessage({
        type: 'success',
        text: `Successfully ${editId ? 'updated' : 'created'} "${savedCharacter.name}". Launching scene...`,
      });
      setTimeout(() => {
        router.push(characterChatHref(savedCharacter.id));
      }, 700);
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save character' });
      setSubmitting(false);
    }
  };

  if (editLoadFailed && editId && !loadingInitial) {
    return (
      <>
        {hydrated && (
          <Suspense fallback={null}>
            <EditParamSync onSync={handleSyncEditId} />
          </Suspense>
        )}
        <div role="alert" className="space-y-3">
          <p>The character could not be loaded.</p>
          <button type="button" className="btn-secondary" onClick={() => loadForEdit(editId)}>
            Try again
          </button>
        </div>
      </>
    );
  }
  if (loadingInitial) {
    return (
      <>
        {hydrated && (
          <Suspense fallback={null}>
            <EditParamSync onSync={handleSyncEditId} />
          </Suspense>
        )}
        <EditorSkeleton label="Loading character editor" />
      </>
    );
  }

  return (
    <div className="space-y-8">
      {hydrated && (
        <Suspense fallback={null}>
          <EditParamSync onSync={handleSyncEditId} />
        </Suspense>
      )}
      {editId && (
        <p className="font-mono text-xs text-accent">
          Editing character · {name || 'Character'}
        </p>
      )}

      <a className="atlas-preview-link" href="#studio-preview">
        Preview character ↓
      </a>

      <SynthesisAccelerators
        aiConcept={aiConcept}
        onAiConceptChange={setAiConcept}
        isGeneratingAI={isGeneratingAI}
        onGenerateAI={handleGenerateAI}
        wikiInput={wikiInput}
        onWikiInputChange={setWikiInput}
        isExtractingWiki={isExtractingWiki}
        onExtractWiki={handleExtractWiki}
      />

      {statusMessage && (
        <StatusBanner
          id={statusMessage.type === 'error' ? STUDIO_ERROR_ID : undefined}
          variant={statusMessage.type === 'success' ? 'success' : 'error'}
          className={cn(
            'rounded-xl p-4 font-medium',
            statusMessage.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
          )}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </StatusBanner>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <form id="studio-fields" onSubmit={handleSubmit} className="lg:col-span-2 space-y-6">
          <DoubleBezel coreClassName="p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-text-primary border-b border-border-hairline pb-2">
              Identity
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Character Name" id="character-name" required>
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    required
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errorField === 'name') setErrorField(null);
                    }}
                    placeholder="e.g. Makise Kurisu"
                    {...getFieldA11yProps({
                      invalid: Boolean(statusMessage?.type === 'error' && errorField === 'name'),
                      errorId: STUDIO_ERROR_ID,
                    })}
                    className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                )}
              </FormField>

              <FormField label="Tagline / Archetype">
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="e.g. Neuroscientist & Tsundere Lab Member 004"
                    className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                )}
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="Avatar URL"
                labelExtra={
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleGenerateAvatarAI}
                      disabled={isGeneratingAvatarAI}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline disabled:opacity-50"
                    >
                      {isGeneratingAvatarAI ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      {isGeneratingAvatarAI ? 'Generating...' : 'AI Portrait'}
                    </button>
                    <button
                      type="button"
                      onClick={handleRandomAvatar}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"
                    >
                      <Shuffle className="h-3 w-3" />
                      Procedural Seed
                    </button>
                  </div>
                }
              >
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    value={avatar}
                    onChange={(e) => {
                      setAvatar(e.target.value);
                      setPreviewExpressionKey('');
                    }}
                    placeholder="https://... or Dicebear seed"
                    className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                )}
              </FormField>

              <FormField label="Categories (Comma separated)">
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    value={categories}
                    onChange={(e) => setCategories(e.target.value)}
                    placeholder="Roleplay, Anime, Sci-Fi"
                    className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input px-3 py-2 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                )}
              </FormField>
            </div>

            <ExpressionPackPanel
              expressions={expressions}
              previewExpressionKey={previewExpressionKey}
              onSelectPreviewKey={setPreviewExpressionKey}
              isGeneratingPackAI={isGeneratingPackAI}
              generatingExprKey={generatingExprKey}
              exprUploadRef={exprUploadRef}
              onExpressionFileChange={handleExpressionFileChange}
              onGeneratePack={handleGenerateExpressionPack}
              onGenerateSlot={handleGenerateExpressionSlot}
              onRequestUpload={(key) => {
                setUploadTargetKey(key);
                exprUploadRef.current?.click();
              }}
              onClearSlot={(key) => {
                setExpressions((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
                if (previewExpressionKey === key) setPreviewExpressionKey('');
              }}
            />

            <div className="space-y-1.5">
              <span className="block font-mono text-xs text-text-secondary">
                Default Character Voice / Anime Seiyuu (Author Default)
              </span>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-hairline bg-core-elevated px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                      voiceId
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-border-hairline bg-white/5 text-text-muted'
                    )}
                  >
                    <Mic className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-text-primary truncate">
                      {voiceId ? voiceName || voiceId : 'Default Browser Speech'}
                    </div>
                    <div className="font-mono text-[10px] text-text-muted truncate">
                      {voiceId
                        ? `Fish Audio S2.1 · ID: ${voiceId}`
                        : 'Default voice when chatting with this character. Users can choose a different voice in chat.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {voiceId && (
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceId('');
                        setVoiceName('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-hairline bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-text-muted hover:text-text-primary transition-colors"
                      title="Reset to Default Browser Speech"
                    >
                      <X className="h-3 w-3" />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsVoicePickerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 transition-colors"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>{voiceId ? 'Change Default Voice' : 'Browse Default Voices'}</span>
                  </button>
                </div>
              </div>
            </div>

            <FormField
              label="Opening Scene / Greeting"
              required
              hint="Tip: Use *asterisks* for narration/actions and standard quotes for dialogue."
            >
              {({ id, describedBy }) => (
                <textarea
                  id={id}
                  aria-describedby={describedBy}
                  rows={3}
                  required
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="*Adjusts lab coat and glares suspiciously at your phone.* Who are you, and how did you find this laboratory?"
                  className="w-full rounded-lg border border-border-control hover:border-border-control-hover bg-input p-3 text-sm text-text-primary focus:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                />
              )}
            </FormField>
          </DoubleBezel>

          <CharacterDeepFields
            personality={personality}
            onPersonalityChange={setPersonality}
            appearance={appearance}
            onAppearanceChange={setAppearance}
            abilities={abilities}
            onAbilitiesChange={setAbilities}
            background={background}
            onBackgroundChange={setBackground}
            speakingStyle={speakingStyle}
            onSpeakingStyleChange={setSpeakingStyle}
            initialMemory={initialMemory}
            onInitialMemoryChange={setInitialMemory}
            exampleDialogues={exampleDialogues}
            onExampleDialoguesChange={setExampleDialogues}
            initialRelationshipStage={initialRelationshipStage}
            onStageChange={handleStageChange}
            initialAffinity={initialAffinity}
            onAffinityChange={setInitialAffinity}
            relationshipDynamic={relationshipDynamic}
            onRelationshipDynamicChange={setRelationshipDynamic}
          />

          <div className="flex items-center justify-between gap-4 pt-2">
            <button
              type="button"
              onClick={() => router.back()}
              className="rounded-lg border border-border-hairline bg-white/5 px-4 py-2.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
            >
              Cancel
            </button>

            <button type="submit" disabled={submitting} className="btn-island py-2.5 px-6 text-sm">
              <span>{submitting ? 'Saving…' : editId ? 'Save & Launch Scene' : 'Save and start scene'}</span>
              <span className="btn-island-icon">
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
              </span>
            </button>
          </div>
        </form>

        <CharacterLivePreview
          name={name}
          username={user?.username}
          tagline={tagline}
          greeting={greeting}
          categories={categories}
          avatar={avatar}
          expressions={expressions}
          previewExpressionKey={previewExpressionKey}
          initialRelationshipStage={initialRelationshipStage}
          initialAffinity={initialAffinity}
          voiceId={voiceId}
          voiceName={voiceName}
          relationshipDynamic={relationshipDynamic}
        />
      </div>

      <VoicePickerModal
        isOpen={isVoicePickerOpen}
        onClose={() => setIsVoicePickerOpen(false)}
        selectedVoiceId={voiceId}
        selectedVoiceName={voiceName}
        title="Set Author Default Voice"
        subtitle="Default voice for this character. Users can choose their own voice in chat."
        onSelectVoice={(id, vName) => {
          setVoiceId(id);
          setVoiceName(vName);
        }}
      />
    </div>
  );
}
