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
import { getAuthToken, TOKEN_STORAGE_KEY } from '@/lib/auth';
import { characterChatHref } from '@/lib/routes';
import {
  CHARACTER_CREATE_DEFAULTS,
  CHARACTER_GREETING_MAX_LENGTH,
  doesLiveRouteMatchStudioDraft,
  isCreateDraftDirty,
  isLiveCreateSceneSparkRoute,
  resolveLiveStudioRoute,
  resolveStudioQuery,
  validateSceneSparkSeed,
  type ResolvedStudioQuery,
} from '@/lib/scene-spark-draft';
import {
  RELATIONSHIP_STAGE_PRESETS,
  PRESET_AVATAR_SEEDS,
} from '@/lib/character-utils';
import { cn } from '@/lib/utils';
import { SynthesisAccelerators } from './studio/synthesis-accelerators';
import { ExpressionPackPanel } from './studio/expression-pack-panel';
import { CharacterDeepFields } from './studio/character-form-fields';
import { CharacterLivePreview } from './studio/character-live-preview';
import { CharacterStudioFrame } from './studio/character-studio-frame';
import { captureStudioReturnPoint, restoreStudioReturnPoint, isStudioTargetVisible, watchStudioReturnVisibility, type StudioReturnPoint } from '@/lib/studio-preview-return';
import { SceneSparkGuide } from './studio/scene-spark-guide';

const STUDIO_ERROR_ID = getFormErrorId('character-studio');
const PENDING_STUDIO_QUERY: ResolvedStudioQuery = resolveStudioQuery(null);

function StudioQuerySync({ onSync }: { onSync: (next: ResolvedStudioQuery) => void }) {
  const searchParams = useSearchParams();
  const queryText = searchParams.toString();

  useEffect(() => {
    onSync(resolveStudioQuery(queryText));
  }, [queryText, onSync]);

  return null;
}

export function CharacterStudio() {
  const router = useRouter();
  const { user, token, loading: authLoading, isAuthenticated } = useAuth();

  const [hydrated, setHydrated] = useState(false);
  const [queryState, setQueryState] = useState<ResolvedStudioQuery>(PENDING_STUDIO_QUERY);
  const queryStateRef = React.useRef<ResolvedStudioQuery>(PENDING_STUDIO_QUERY);
  queryStateRef.current = queryState;

  const editId = queryState.editId;
  const [loadingInitial, setLoadingInitial] = useState(false);
  const loadRequestRef = React.useRef(0);
  const loadedEditIdRef = React.useRef<string | null>(null);
  const draftInstanceIdRef = React.useRef(1);
  const prevModeRef = React.useRef<ResolvedStudioQuery['mode']>('pending');
  const prevQueryKeyRef = React.useRef<string>('pending');
  const prevEditIdRef = React.useRef<string | null>(null);
  const prevAuthScopeRevRef = React.useRef<number>(0);
  const greetingTextareaRef = React.useRef<HTMLTextAreaElement>(null);
  const editorFormRef = React.useRef<HTMLFormElement>(null);
  const previewReturnRef = React.useRef<StudioReturnPoint | null>(null);
  const stopPreviewVisibilityRef = React.useRef<(() => void) | null>(null);

  const isAuthPending = Boolean(authLoading);
  const signedInUserId =
    !isAuthPending &&
    Boolean(user?.id) &&
    (typeof isAuthenticated === 'boolean' ? isAuthenticated : true) &&
    (token !== undefined ? Boolean(token) : true)
      ? String(user!.id)
      : null;
  const signedInToken = signedInUserId && typeof token === 'string' ? token : '';
  const authFingerprint = isAuthPending
    ? 'pending'
    : signedInUserId
      ? `signed:${signedInUserId}:${signedInToken}`
      : 'guest';

  const authFingerprintRef = React.useRef<string>(authFingerprint);
  const authGenerationRef = React.useRef(1);
  const sparkGreetingOwnerRef = React.useRef<{
    authGeneration: number;
    userId: string;
    draftInstanceId: number;
  } | null>(null);
  const sparkAppliedInDraftRef = React.useRef(false);

  const [sparkResetNonce, setSparkResetNonce] = useState(0);
  const [authScopeRevision, setAuthScopeRevision] = useState(0);
  const [sparkDismissed, setSparkDismissed] = useState(false);
  const [sparkAppliedInDraft, setSparkAppliedInDraft] = useState(false);
  const [sparkAppliedNotice, setSparkAppliedNotice] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  useEffect(() => () => stopPreviewVisibilityRef.current?.(), []);

  const handleSyncQuery = useCallback((nextQuery: ResolvedStudioQuery) => {
    if (queryStateRef.current.queryKey !== nextQuery.queryKey) {
      stopPreviewVisibilityRef.current?.();
      previewReturnRef.current = null;
    }
    setQueryState((prev) =>
      prev.mode === nextQuery.mode &&
      prev.editId === nextQuery.editId &&
      prev.hasEditParam === nextQuery.hasEditParam &&
      prev.sceneSparkRequested === nextQuery.sceneSparkRequested &&
      prev.queryKey === nextQuery.queryKey
        ? prev
        : nextQuery
    );
  }, []);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [errorField, setErrorField] = useState<'name' | 'greeting' | null>(null);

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

  const resetFormToCreateDefaults = useCallback(() => {
    stopPreviewVisibilityRef.current?.();
    previewReturnRef.current = null;
    setName(CHARACTER_CREATE_DEFAULTS.name);
    setTagline(CHARACTER_CREATE_DEFAULTS.tagline);
    setCategories(CHARACTER_CREATE_DEFAULTS.categories);
    setGreeting(CHARACTER_CREATE_DEFAULTS.greeting);
    setAvatar(CHARACTER_CREATE_DEFAULTS.avatar);
    setExpressions({});
    setPreviewExpressionKey('');
    setPersonality(CHARACTER_CREATE_DEFAULTS.personality);
    setAppearance(CHARACTER_CREATE_DEFAULTS.appearance);
    setAbilities(CHARACTER_CREATE_DEFAULTS.abilities);
    setBackground(CHARACTER_CREATE_DEFAULTS.background);
    setSpeakingStyle(CHARACTER_CREATE_DEFAULTS.speakingStyle);
    setExampleDialogues(CHARACTER_CREATE_DEFAULTS.exampleDialogues);
    setInitialMemory(CHARACTER_CREATE_DEFAULTS.initialMemory);
    setInitialAffinity(CHARACTER_CREATE_DEFAULTS.initialAffinity);
    setInitialRelationshipStage(CHARACTER_CREATE_DEFAULTS.initialRelationshipStage);
    setRelationshipDynamic(CHARACTER_CREATE_DEFAULTS.relationshipDynamic);
    setWikiUrl(CHARACTER_CREATE_DEFAULTS.wikiUrl);
    setVoiceId(CHARACTER_CREATE_DEFAULTS.voiceId);
    setVoiceName(CHARACTER_CREATE_DEFAULTS.voiceName);
    setAiConcept(CHARACTER_CREATE_DEFAULTS.aiConcept);
    setWikiInput(CHARACTER_CREATE_DEFAULTS.wikiInput);
    setStatusMessage(null);
    setErrorField(null);
    setIsVoicePickerOpen(false);
  }, []);

  const invalidateSparkAuthBoundary = useCallback((options?: { wipeDraft?: boolean }) => {
    stopPreviewVisibilityRef.current?.();
    previewReturnRef.current = null;
    authGenerationRef.current += 1;
    loadRequestRef.current += 1;
    loadedEditIdRef.current = null;
    setSubmitting(false);
    setSparkResetNonce((n) => n + 1);
    setAuthScopeRevision((n) => n + 1);
    if (options?.wipeDraft) {
      sparkGreetingOwnerRef.current = null;
      sparkAppliedInDraftRef.current = false;
      setSparkAppliedInDraft(false);
      setSparkAppliedNotice(false);
      setSparkDismissed(false);
      resetFormToCreateDefaults();
      return;
    }
    if (sparkGreetingOwnerRef.current !== null) {
      sparkGreetingOwnerRef.current = null;
      sparkAppliedInDraftRef.current = false;
      setSparkAppliedInDraft(false);
      setSparkAppliedNotice(false);
      setSparkDismissed(false);
      setGreeting(CHARACTER_CREATE_DEFAULTS.greeting);
      setStatusMessage(null);
    }
  }, [resetFormToCreateDefaults]);

  const isLiveAuthTokenConsistent = useCallback((): boolean => {
    if (typeof token === 'string' && token.length > 0) {
      const liveToken = getAuthToken();
      return Boolean(liveToken) && liveToken === token;
    }
    return true;
  }, [token]);

  useEffect(() => {
    const prevFingerprint = authFingerprintRef.current;
    if (prevFingerprint === authFingerprint) return;
    authFingerprintRef.current = authFingerprint;
    invalidateSparkAuthBoundary({ wipeDraft: prevFingerprint.startsWith('signed:') });
    if (!signedInUserId) {
      setStatusMessage(null);
    }
  }, [authFingerprint, signedInUserId, invalidateSparkAuthBoundary]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_STORAGE_KEY || event.key === null) {
        invalidateSparkAuthBoundary({ wipeDraft: authFingerprintRef.current.startsWith('signed:') });
      }
    };
    const handleHistoryRestore = (event: Event) => {
      if (event.type === 'pageshow' && !(event as PageTransitionEvent).persisted) {
        return;
      }
      setSparkResetNonce((n) => n + 1);
      if (typeof window !== 'undefined' && window.location) {
        const liveQuery = resolveStudioQuery(window.location.search || '');
        handleSyncQuery(liveQuery);
        if (liveQuery.mode === 'create' && liveQuery.sceneSparkRequested && !sparkAppliedInDraftRef.current) {
          setSparkDismissed(false);
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('pageshow', handleHistoryRestore);
    window.addEventListener('popstate', handleHistoryRestore);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pageshow', handleHistoryRestore);
      window.removeEventListener('popstate', handleHistoryRestore);
    };
  }, [invalidateSparkAuthBoundary, handleSyncQuery]);

  const loadForEdit = useCallback(async (id: string) => {
    const reqId = ++loadRequestRef.current;
    const reqAuthGen = authGenerationRef.current;
    loadedEditIdRef.current = null;
    sparkGreetingOwnerRef.current = null;
    sparkAppliedInDraftRef.current = false;
    setSparkAppliedInDraft(false);
    setSparkAppliedNotice(false);
    setSubmitting(false);
    try {
      setLoadingInitial(true);
      setEditLoadFailed(false);
      setStatusMessage(null);
      const char = await api.getCharacter(id);
      if (loadRequestRef.current !== reqId || authGenerationRef.current !== reqAuthGen) return;
      loadedEditIdRef.current = char.id || id;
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
      if (loadRequestRef.current !== reqId || authGenerationRef.current !== reqAuthGen) return;
      setEditLoadFailed(true);
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to load character data' });
    } finally {
      if (loadRequestRef.current === reqId && authGenerationRef.current === reqAuthGen) {
        setLoadingInitial(false);
      }
    }
  }, []);

  useEffect(() => {
    const prevMode = prevModeRef.current;
    const prevQueryKey = prevQueryKeyRef.current;
    const prevEditId = prevEditIdRef.current;
    const prevAuthScopeRev = prevAuthScopeRevRef.current;
    prevModeRef.current = queryState.mode;
    prevQueryKeyRef.current = queryState.queryKey;
    prevEditIdRef.current = queryState.editId;
    prevAuthScopeRevRef.current = authScopeRevision;

    if (queryState.mode === 'pending') {
      return;
    }

    setSubmitting(false);

    if (prevQueryKey !== queryState.queryKey) {
      setSparkResetNonce((n) => n + 1);
    }

    if (queryState.mode === 'edit') {
      sparkGreetingOwnerRef.current = null;
      sparkAppliedInDraftRef.current = false;
      setSparkAppliedInDraft(false);
      setSparkAppliedNotice(false);
      if (queryState.editId) {
        if (isAuthPending) {
          loadRequestRef.current += 1;
          loadedEditIdRef.current = null;
          setEditLoadFailed(false);
          setLoadingInitial(true);
          return;
        }
        const needsReload =
          loadedEditIdRef.current !== queryState.editId ||
          prevEditId !== queryState.editId ||
          prevAuthScopeRev !== authScopeRevision;
        if (needsReload) {
          resetFormToCreateDefaults();
          loadForEdit(queryState.editId);
          return () => {
            loadRequestRef.current += 1;
          };
        }
        return;
      }
      loadRequestRef.current += 1;
      loadedEditIdRef.current = null;
      resetFormToCreateDefaults();
      setEditLoadFailed(false);
      setLoadingInitial(false);
      return;
    }

    loadRequestRef.current += 1;
    loadedEditIdRef.current = null;
    setEditLoadFailed(false);
    setLoadingInitial(false);

    if (prevMode === 'edit') {
      draftInstanceIdRef.current += 1;
      sparkGreetingOwnerRef.current = null;
      sparkAppliedInDraftRef.current = false;
      setSparkAppliedInDraft(false);
      setSparkAppliedNotice(false);
      setSparkDismissed(false);
      resetFormToCreateDefaults();
    } else if (prevQueryKey !== queryState.queryKey && queryState.sceneSparkRequested && !sparkAppliedInDraftRef.current) {
      setSparkDismissed(false);
    }
  }, [queryState, isAuthPending, authScopeRevision, loadForEdit, resetFormToCreateDefaults]);

  const isCreateDirty = isCreateDraftDirty({
    name,
    tagline,
    categories,
    greeting,
    avatar,
    expressions,
    personality,
    appearance,
    abilities,
    background,
    speakingStyle,
    exampleDialogues,
    initialMemory,
    initialAffinity,
    initialRelationshipStage,
    relationshipDynamic,
    wikiUrl,
    voiceId,
    voiceName,
    aiConcept,
    wikiInput,
  });

  const handleApplySceneSpark = useCallback(
    (candidateSeed: string): boolean => {
      const currentQuery = queryStateRef.current;
      if (
        currentQuery.mode !== 'create' ||
        !currentQuery.sceneSparkRequested ||
        currentQuery.hasEditParam
      ) {
        return false;
      }
      if (typeof window !== 'undefined' && !isLiveCreateSceneSparkRoute(window.location)) {
        return false;
      }
      if (isAuthPending || !signedInUserId) {
        return false;
      }
      if (!isLiveAuthTokenConsistent()) {
        invalidateSparkAuthBoundary({ wipeDraft: true });
        return false;
      }
      if (isCreateDirty || sparkAppliedInDraftRef.current) {
        return false;
      }
      const checked = validateSceneSparkSeed(candidateSeed);
      if (!checked.ok) {
        return false;
      }

      sparkAppliedInDraftRef.current = true;
      sparkGreetingOwnerRef.current = {
        authGeneration: authGenerationRef.current,
        userId: signedInUserId,
        draftInstanceId: draftInstanceIdRef.current,
      };
      setGreeting(checked.value);
      setSparkAppliedInDraft(true);
      setSparkAppliedNotice(true);
      setSparkDismissed(true);
      setSparkResetNonce((n) => n + 1);
      greetingTextareaRef.current?.focus();
      return true;
    },
    [isAuthPending, signedInUserId, isCreateDirty, isLiveAuthTokenConsistent, invalidateSparkAuthBoundary]
  );

  const handleCancelSceneSpark = useCallback(() => {
    setSparkDismissed(true);
    setSparkResetNonce((n) => n + 1);
    greetingTextareaRef.current?.focus();
  }, []);

  const showSceneSparkGuide =
    !isAuthPending &&
    queryState.mode === 'create' &&
    queryState.sceneSparkRequested &&
    !queryState.hasEditParam &&
    !sparkDismissed &&
    !sparkAppliedInDraft;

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

  const handleFormKeyDown = useCallback((e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    if (e.nativeEvent?.isComposing) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.tagName?.toUpperCase() === 'INPUT') {
      const inputType = ((target as HTMLInputElement).type || 'text').toLowerCase();
      if (
        inputType !== 'submit' &&
        inputType !== 'button' &&
        inputType !== 'image' &&
        inputType !== 'reset'
      ) {
        e.preventDefault();
      }
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const syncedQuery = queryStateRef.current;
    if (syncedQuery.mode === 'pending') {
      setStatusMessage({ type: 'error', text: 'Studio route is still loading. Please try again in a moment.' });
      return;
    }

    const liveRoute = typeof window !== 'undefined' ? resolveLiveStudioRoute(window.location) : null;
    const routeCheck = doesLiveRouteMatchStudioDraft(liveRoute, syncedQuery, loadedEditIdRef.current);
    if (!routeCheck.ok) {
      if (routeCheck.nextQuery) {
        handleSyncQuery(routeCheck.nextQuery);
      }
      setStatusMessage({ type: 'error', text: routeCheck.message });
      return;
    }

    if (syncedQuery.hasEditParam && !syncedQuery.editId) {
      setStatusMessage({ type: 'error', text: 'Invalid edit target in URL. Open a valid character or start a new character draft.' });
      return;
    }
    if (isAuthPending) {
      setStatusMessage({ type: 'error', text: 'Session is still loading. Please wait a moment before saving.' });
      return;
    }
    if (!signedInUserId) {
      setStatusMessage({ type: 'error', text: 'Sign in before saving a character.' });
      return;
    }
    if (!isLiveAuthTokenConsistent()) {
      invalidateSparkAuthBoundary({ wipeDraft: true });
      setStatusMessage({ type: 'error', text: 'Your account session changed. Sign in and review your draft before saving.' });
      return;
    }
    const sparkOwner = sparkGreetingOwnerRef.current;
    if (
      sparkOwner !== null &&
      (syncedQuery.mode !== 'create' ||
        sparkOwner.authGeneration !== authGenerationRef.current ||
        sparkOwner.userId !== signedInUserId ||
        sparkOwner.draftInstanceId !== draftInstanceIdRef.current)
    ) {
      invalidateSparkAuthBoundary({ wipeDraft: true });
      setStatusMessage({ type: 'error', text: 'Draft scope changed before saving. Review your draft and try again.' });
      return;
    }

    if (!name.trim()) {
      setErrorField('name');
      setStatusMessage({ type: 'error', text: 'Character name is required.' });
      return;
    }
    if (greeting.trim().length > CHARACTER_GREETING_MAX_LENGTH) {
      setErrorField('greeting');
      setStatusMessage({ type: 'error', text: 'Greeting message too long (max 3,000 characters).' });
      greetingTextareaRef.current?.focus();
      return;
    }

    const targetEditId = syncedQuery.editId;
    const submitEpoch = loadRequestRef.current;
    const submitAuthGen = authGenerationRef.current;
    if (targetEditId && (loadedEditIdRef.current !== targetEditId || loadingInitial || editLoadFailed)) {
      setStatusMessage({ type: 'error', text: 'Character data is not loaded for this target yet.' });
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
      const savedCharacter = targetEditId
        ? await api.updateCharacter(targetEditId, payload)
        : await api.createCharacter(payload);
      if (loadRequestRef.current !== submitEpoch || authGenerationRef.current !== submitAuthGen) return;

      setStatusMessage({
        type: 'success',
        text: `Successfully ${targetEditId ? 'updated' : 'created'} "${savedCharacter.name}". Launching scene...`,
      });
      setTimeout(() => {
        if (loadRequestRef.current === submitEpoch && authGenerationRef.current === submitAuthGen) {
          router.push(characterChatHref(savedCharacter.id));
        }
      }, 700);
    } catch (err: unknown) {
      if (loadRequestRef.current !== submitEpoch || authGenerationRef.current !== submitAuthGen) return;
      setStatusMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save character' });
      setSubmitting(false);
    }
  };

  const rememberPreviewField = (event: React.SyntheticEvent<HTMLFormElement>) => {
    previewReturnRef.current = captureStudioReturnPoint(event.currentTarget, event.target, previewReturnRef.current);
  };
  const goToPreview = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const preview = document.getElementById('studio-preview');
    const form = editorFormRef.current;
    if (!preview || !form) return;
    event.preventDefault();
    stopPreviewVisibilityRef.current?.();
    preview.focus({ preventScroll: true });
    // Instant navigation is intentional in all motion settings: native smooth
    // scroll could continue after Pause, unmount or a route/account change.
    if (!isStudioTargetVisible(preview)) preview.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  const returnToEditor = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const form = editorFormRef.current;
    if (!form) return;
    event.preventDefault();
    stopPreviewVisibilityRef.current?.();
    const authGeneration = authGenerationRef.current;
    const queryKey = queryStateRef.current.queryKey;
    const scopeMatches = () => {
      const liveRoute = resolveLiveStudioRoute(window.location);
      return !isAuthPending && authGenerationRef.current === authGeneration &&
        authFingerprintRef.current === authFingerprint && queryStateRef.current.queryKey === queryKey &&
        liveRoute?.isCanonicalRoute === true && liveRoute.query.queryKey === queryKey &&
        (signedInUserId ? isLiveAuthTokenConsistent() : !getAuthToken());
    };
    const point = scopeMatches() ? previewReturnRef.current : null;
    previewReturnRef.current = null;
    if (point && restoreStudioReturnPoint(form, point)) {
      stopPreviewVisibilityRef.current = watchStudioReturnVisibility(form, point.field, scopeMatches);
    } else {
      form.focus({ preventScroll: true });
      form.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  };

  if (editLoadFailed && editId && !loadingInitial) {
    return (
      <CharacterStudioFrame>
        {hydrated && (
          <Suspense fallback={null}>
            <StudioQuerySync onSync={handleSyncQuery} />
          </Suspense>
        )}
        <div role="alert" className="space-y-3">
          <p>The character could not be loaded.</p>
          <button type="button" className="btn-secondary" onClick={() => loadForEdit(editId)}>
            Try again
          </button>
        </div>
      </CharacterStudioFrame>
    );
  }
  if (loadingInitial) {
    return (
      <CharacterStudioFrame>
        {hydrated && (
          <Suspense fallback={null}>
            <StudioQuerySync onSync={handleSyncQuery} />
          </Suspense>
        )}
        <EditorSkeleton label="Loading character editor" />
      </CharacterStudioFrame>
    );
  }

  return (
    <CharacterStudioFrame actions={
      <>
        <a className="atlas-preview-link" href="#studio-preview" onClick={goToPreview}>Preview character ↓</a>
        <a href="#studio-accelerators" className="btn-secondary btn-sm">
          <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
          <span>Quick-start from concept or Wiki ↓</span>
        </a>
      </>
    }>
    <div className="space-y-8">
      {hydrated && (
        <Suspense fallback={null}>
          <StudioQuerySync onSync={handleSyncQuery} />
        </Suspense>
      )}
      {editId && (
        <p className="font-mono text-xs text-accent">
          Editing character · {name || 'Character'}
        </p>
      )}

      {statusMessage && (
        <StatusBanner
          id={statusMessage.type === 'error' ? STUDIO_ERROR_ID : undefined}
          variant={statusMessage.type === 'success' ? 'success' : 'error'}
          unstyled
          className={cn(
            'flex items-center gap-2.5 rounded-lg border bg-core-elevated p-3 text-sm text-text-primary',
            statusMessage.type === 'success' ? 'border-success/30' : 'border-danger/30'
          )}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          )}
          <span>{statusMessage.text}</span>
        </StatusBanner>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <form id="studio-fields" ref={editorFormRef} tabIndex={-1}
          onFocusCapture={rememberPreviewField} onBlurCapture={rememberPreviewField}
          onSelectCapture={rememberPreviewField} onInputCapture={rememberPreviewField}
          onKeyDown={handleFormKeyDown} onSubmit={handleSubmit} className="lg:col-span-2 space-y-6">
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
                    className="w-full rounded-lg border border-border-hairline bg-input px-3 py-2 text-sm text-text-primary focus:border-accent"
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
                    className="w-full rounded-lg border border-border-hairline bg-input px-3 py-2 text-sm text-text-primary focus:border-accent"
                  />
                )}
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="Avatar URL"
                labelExtra={
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleGenerateAvatarAI}
                      disabled={isGeneratingAvatarAI}
                      className="atlas-action atlas-action--tertiary atlas-action--compact inline-flex min-h-[28px] items-center gap-1 rounded px-1.5 py-1 font-mono text-[11px] text-accent hover:bg-accent/10 hover:underline disabled:opacity-50"
                    >
                      {isGeneratingAvatarAI ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      {isGeneratingAvatarAI ? 'Generating...' : 'AI Portrait'}
                    </button>
                    <button
                      type="button"
                      onClick={handleRandomAvatar}
                      className="atlas-action atlas-action--tertiary atlas-action--compact inline-flex min-h-[28px] items-center gap-1 rounded px-1.5 py-1 font-mono text-[11px] text-accent hover:bg-accent/10 hover:underline"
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
                    className="w-full rounded-lg border border-border-hairline bg-input px-3 py-2 text-sm text-text-primary focus:border-accent"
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
                    className="w-full rounded-lg border border-border-hairline bg-input px-3 py-2 text-sm text-text-primary focus:border-accent"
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
                      className="atlas-action atlas-action--tertiary atlas-action--compact inline-flex items-center gap-1 rounded-lg border border-border-hairline bg-white/5 px-2.5 py-1.5 font-mono text-[11px] text-text-muted hover:text-text-primary transition-colors"
                      title="Reset to Default Browser Speech"
                    >
                      <X className="h-3 w-3" />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsVoicePickerOpen(true)}
                    className="atlas-action atlas-action--secondary atlas-action--compact inline-flex items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 transition-colors"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>{voiceId ? 'Change Default Voice' : 'Browse Default Voices'}</span>
                  </button>
                </div>
              </div>
            </div>

            {showSceneSparkGuide && (
              <SceneSparkGuide
                mode={signedInUserId ? 'active' : 'guest'}
                isDirtyDraft={isCreateDirty}
                resetNonce={sparkResetNonce}
                onApply={handleApplySceneSpark}
                onCancel={handleCancelSceneSpark}
              />
            )}

            {sparkAppliedNotice && queryState.mode === 'create' && (
              <p
                role="status"
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300"
              >
                Opening scene applied to greeting. Edit freely and use Save and start scene when ready.
              </p>
            )}

            <FormField
              label="Opening Scene / Greeting"
              id="character-greeting"
              required
              hint="Tip: Use *asterisks* for narration/actions and standard quotes for dialogue."
              labelExtra={<a className="atlas-preview-link" href="#studio-preview" onClick={goToPreview}>Preview ↓</a>}
            >
              {({ id, describedBy }) => (
                <textarea
                  ref={greetingTextareaRef}
                  id={id}
                  rows={3}
                  required
                  value={greeting}
                  onChange={(e) => {
                    setGreeting(e.target.value);
                    if (errorField === 'greeting') setErrorField(null);
                  }}
                  placeholder="*Adjusts lab coat and glares suspiciously at your phone.* Who are you, and how did you find this laboratory?"
                  {...getFieldA11yProps({
                    invalid: Boolean(statusMessage?.type === 'error' && errorField === 'greeting'),
                    errorId: STUDIO_ERROR_ID,
                    describedBy,
                  })}
                  className="w-full rounded-lg border border-border-hairline bg-input p-3 text-sm text-text-primary focus:border-accent"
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
              className="atlas-action atlas-action--tertiary rounded-lg border border-border-hairline bg-white/5 px-4 py-2.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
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
          onReturnToEditor={returnToEditor}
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

      <section id="studio-accelerators" aria-label="Quick-start character generators" className="space-y-3 pt-2 border-t border-border-hairline">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-serif text-lg font-medium text-text-primary">
            Optional quick-start generators
          </h2>
          <span className="font-mono text-[11px] text-text-muted">
            Prefill fields from a one-line prompt or canon wiki page
          </span>
        </div>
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
      </section>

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
    </CharacterStudioFrame>
  );
}
