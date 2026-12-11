'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import '@/app/response-lab.css';
import { useAuth } from '@/context/auth-context';
import { StatusBanner } from '@/components/ui/status-banner';
import { api } from '@/lib/api';
import type { Character } from '@/types/character';
import type { ChatSessionSummary } from '@/types/chat';
import type { UserPersona } from '@/types/persona';
import { RELATIONSHIP_STAGE_PRESETS } from '@/lib/character-utils';
import {
  createResponseLabController,
  optionLabel,
  type ResponseLabState,
} from '../../../shared/client/response-lab-client.js';

function renderItalicizedText(text = ''): React.ReactNode {
  const parts = String(text).split(/(\*[^*]+\*)/g);
  return parts.map((part, idx) =>
    part.startsWith('*') && part.endsWith('*') && part.length > 2 ? (
      <em key={idx}>{part.slice(1, -1)}</em>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export function ResponseLabView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuth();

  const controllerRef = useRef<ReturnType<typeof createResponseLabController> | null>(null);
  const [labState, setLabState] = useState<ResponseLabState | null>(null);

  const [characters, setCharacters] = useState<Character[]>([]);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [chats, setChats] = useState<ChatSessionSummary[]>([]);

  // Setup form fields
  const [sourceChatId, setSourceChatId] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [personaId, setPersonaId] = useState('');
  const [stage, setStage] = useState('');
  const [setupText, setSetupText] = useState('');
  const [labTitle, setLabTitle] = useState('');

  // Prompt composer fields
  const [messageText, setMessageText] = useState('');
  const [comparePrompts, setComparePrompts] = useState(false);

  const [notice, setNotice] = useState<{ text: string; success: boolean } | null>(null);
  const [authNotice, setAuthNotice] = useState(false);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);

  const syncUrl = (labId?: string | null, trialId?: string | null) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.search = '';
    if (labId) url.searchParams.set('lab', labId);
    if (trialId) url.searchParams.set('trial', trialId);
    window.history.replaceState(null, '', url.toString());
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setAuthNotice(true);
      return;
    }
    if (user.role !== 'admin') {
      router.replace('/');
      return;
    }

    setAuthNotice(false);
    const controller = createResponseLabController({
      request: (url, method = 'GET', body, options = {}) =>
        api.request('/api/response-lab' + url, {
          ...options,
          method,
          silent: true,
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      onChange: (next) => {
        setLabState({ ...next, accepted: new Set(next.accepted) });
      },
    });
    controllerRef.current = controller;
    setLabState(controller.getState());

    const bootstrap = async () => {
      try {
        const [charsRes, personasRes, chatsRes] = await Promise.all([
          api.getCharacters(),
          api.getPersonas(),
          api.getChatSessions(),
        ]);
        const charList = Array.isArray(charsRes) ? charsRes : [];
        const personaList = Array.isArray(personasRes) ? personasRes : [];
        const chatList = Array.isArray(chatsRes) ? chatsRes : [];
        setCharacters(charList);
        setPersonas(personaList);
        setChats(chatList);
        if (charList.length > 0) setCharacterId(charList[0].id);

        const qSession = searchParams.get('session');
        const qLab = searchParams.get('lab');
        const qTrial = searchParams.get('trial');
        if (qSession) setSourceChatId(qSession);

        await controller.refreshLabs();
        if (qLab) {
          const loaded = await controller.loadLab(qLab, qTrial);
          if (loaded.trial?.message) setMessageText(loaded.trial.message);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to load Response Lab.';
        setNotice({ text: msg, success: false });
        if (/401|auth|token/i.test(msg)) setAuthNotice(true);
      }
    };

    void bootstrap();

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [authLoading, user, router, searchParams]);

  const runAction = async (fn: () => Promise<unknown>) => {
    const ctrl = controllerRef.current;
    if (!ctrl || ctrl.getState().busy) return;
    ctrl.setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Action failed.';
      setNotice({ text: msg, success: false });
      if (/401|403|auth|token/i.test(msg)) setAuthNotice(true);
    } finally {
      ctrl.setBusy(false);
    }
  };

  const state = labState;
  const lab = state?.lab || null;
  const trial = state?.trial || null;
  const batchIndex = state?.batchIndex ?? 0;
  const currentBatch = state?.currentBatch || null;
  const latestBatch = state?.latestBatch ?? false;
  const feedbackLocked = state?.feedbackLocked ?? false;
  const completedAnswers = state?.completedAnswers || [];
  const busy = state?.busy ?? false;
  const generating = trial?.status === 'generating';
  const accepted = state?.accepted || new Set<string>();
  const favorite = state?.favorite || null;
  const draftDirty = state?.draftDirty ?? false;
  const pollMessage = state?.pollMessage || '';
  const usable = completedAnswers.length > 0;
  const atLimit = (trial?.batches?.length || 0) >= 20;

  const candidates = currentBatch?.candidates || [];
  const active = generating && batchIndex === (trial?.batches?.length || 0) - 1;
  const completeCount = candidates.filter((c) => c.status === 'complete').length;
  const carriedCount = candidates.filter((c) => c.status === 'complete' && c.carriedFromBatchId).length;
  const slotCount = currentBatch?.tournament ? candidates.length : currentBatch?.comparison ? 10 : 5;
  const screening = currentBatch?.screening;

  const screenedText = screening?.filteredCount
    ? ` · ${screening.filteredCount} repeated or inconsistent ${screening.filteredCount === 1 ? 'reply' : 'replies'} filtered out`
    : '';
  const missingText = screening?.unavailable
    ? ' · Similarity check unavailable; unchecked replies were withheld.'
    : screening?.generationFailed
      ? ' · New replies could not be generated. Your kept answers are preserved; try another round.'
      : screening?.incomplete
        ? ' · Fewer new replies passed the checks this round.'
        : '';

  let batchStatusText = '';
  if (trial && currentBatch) {
    if (active && pollMessage) {
      batchStatusText = `${carriedCount} carried forward · ${completeCount - carriedCount} new replies last confirmed. ${pollMessage}`;
    } else if (active) {
      batchStatusText = currentBatch.tournament
        ? `${carriedCount} carried forward · ${completeCount - carriedCount} new replies ready · Checking for up to ${currentBatch.challengerCount || 5} new challengers…${screenedText}`
        : `Generating and checking ${slotCount} new replies…`;
    } else if (trial.status === 'interrupted' && latestBatch) {
      batchStatusText = 'Generation interrupted. Your accepted answers are preserved; retry or advance when ready.';
    } else if (currentBatch.tournament) {
      batchStatusText = `${carriedCount} carried forward · ${completeCount - carriedCount} new challengers · same story snapshot${screenedText}${missingText}`;
    } else {
      batchStatusText = `${completeCount} completed answers · same story snapshot${currentBatch.comparison ? ' · blind comparison' : ''} · ${currentBatch.preferenceReviewCount || 0} saved reviews used`;
    }
  }

  const generationHint = generating
    ? pollMessage || 'Generating and checking new replies. Only replies that pass the checks will appear. You can leave and return.'
    : lab
      ? 'Each round keeps your picks and tries to add up to five new challengers. Checks can reduce the final count.'
      : 'Create a workspace to begin.';

  const roundHint = feedbackLocked
    ? 'These choices already advanced to another round. Open the latest round to change which answers stay.'
    : !latestBatch
      ? 'You are viewing an earlier batch. Open the latest one to advance.'
      : atLimit
        ? 'This tournament has reached 20 batches. Start a new prompt to continue exploring.'
        : 'Keep any answers you still like. Saving rejects the other completed replies; the next round carries your picks forward unchanged.';

  const contextLines = lab
    ? [
        lab.snapshot.character.personality,
        lab.snapshot.character.background,
        lab.snapshot.persona?.description,
        lab.snapshot.setup ? `Scene setup: ${lab.snapshot.setup}` : '',
        lab.snapshot.storySummary ? `Earlier story: ${lab.snapshot.storySummary}` : '',
        ...(lab.snapshot.history || []).map(
          (m) => `${m.role === 'user' ? lab.snapshot.persona?.name || 'You' : lab.snapshot.character.name}: ${m.content}`
        ),
      ]
        .filter(Boolean)
        .join('\n\n')
    : '';

  return (
    <div className="lab-page">
      <a className="skip-link" href="#workspace">
        Skip to workspace
      </a>
      <header className="lab-header">
        <Link className="lab-brand" href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/favicon.svg" alt="" width={30} height={30} /> C.AI Universe <span>/</span>{' '}
          <strong>Response Lab</strong>
        </Link>
        <nav aria-label="Main navigation">
          <Link href="/chats">Your chats</Link>
          <Link href="/personas">Personas</Link>
          <Link href="/admin">Admin</Link>
          <span className="private-label">Private workspace</span>
        </nav>
      </header>

      <main id="workspace" className="lab-layout">
        <aside className="setup-panel" aria-label="Lab setup">
          <div className="section-label">Your workspace</div>
          <label htmlFor="savedLab">Saved labs</label>
          <select
            id="savedLab"
            disabled={busy || generating}
            value={lab?.id || ''}
            onChange={(e) => {
              const id = e.target.value;
              const ctrl = controllerRef.current;
              if (!ctrl) return;
              if (!id) {
                ctrl.selectNewLab();
                setMessageText('');
                syncUrl(null, null);
              } else {
                void runAction(async () => {
                  const res = await ctrl.loadLab(id);
                  setComparePrompts(false);
                  setMessageText(res.trial?.message || '');
                  syncUrl(res.lab.id, res.trial?.id || null);
                });
              }
            }}
          >
            <option value="">New lab</option>
            {(state?.labs || []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>

          <button
            id="newLab"
            type="button"
            className="quiet"
            disabled={busy || generating}
            onClick={() => {
              controllerRef.current?.selectNewLab();
              setMessageText('');
              syncUrl(null, null);
            }}
          >
            + New lab
          </button>

          {!lab && (
            <form
              id="setupForm"
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  const created = await controllerRef.current!.createLab({
                    sourceSessionId: sourceChatId || undefined,
                    characterId: sourceChatId ? undefined : characterId,
                    personaId: sourceChatId ? undefined : personaId || undefined,
                    relationshipStage: sourceChatId ? undefined : stage || undefined,
                    setup: setupText.trim(),
                    title: labTitle.trim(),
                  });
                  setSetupText('');
                  setLabTitle('');
                  syncUrl(created.id, null);
                  setNotice({ text: 'Private lab ready. Send a prompt to generate five variations.', success: true });
                });
              }}
            >
              <h2>Set the scene</h2>
              <label htmlFor="sourceChat">Start from</label>
              <select
                id="sourceChat"
                value={sourceChatId}
                onChange={(e) => setSourceChatId(e.target.value)}
              >
                <option value="">A fresh scene</option>
                {chats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} · {c.messageCount} messages
                  </option>
                ))}
              </select>

              {!sourceChatId ? (
                <div id="freshFields">
                  <label htmlFor="character">Character</label>
                  <select
                    id="character"
                    required
                    value={characterId}
                    onChange={(e) => setCharacterId(e.target.value)}
                  >
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="persona">Your persona</label>
                  <select id="persona" value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
                    <option value="">Default persona</option>
                    {personas.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <label htmlFor="stage">Relationship</label>
                  <select id="stage" value={stage} onChange={(e) => setStage(e.target.value)}>
                    <option value="">Character default</option>
                    {RELATIONSHIP_STAGE_PRESETS.map((p) => (
                      <option key={p.stage} value={p.stage}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p id="importHint" className="hint">
                  A private snapshot of the latest chat. Your original conversation stays intact.
                </p>
              )}

              <label htmlFor="setup">
                Scene setup <span className="optional">optional</span>
              </label>
              <textarea
                id="setup"
                rows={4}
                maxLength={4000}
                value={setupText}
                onChange={(e) => setSetupText(e.target.value)}
                placeholder="Where are they? What is happening? What is already established?"
              />
              <label htmlFor="labTitle">
                Lab name <span className="optional">optional</span>
              </label>
              <input
                id="labTitle"
                maxLength={100}
                value={labTitle}
                onChange={(e) => setLabTitle(e.target.value)}
                placeholder="A quiet morning"
              />
              <button className="primary" id="createLab" type="submit" disabled={busy || generating || authNotice}>
                Create workspace <span aria-hidden="true">↗</span>
              </button>
            </form>
          )}

          {lab && (
            <section id="labInfo">
              <h2 id="labName">{lab.title}</h2>
              <p id="labIdentity" className="hint">
                {lab.snapshot.character.name} · {lab.snapshot.persona?.name || 'No persona'} · {lab.snapshot.state.relationshipStage}
              </p>
              <details>
                <summary>View story context</summary>
                <div id="contextText">{contextLines}</div>
              </details>
              <label htmlFor="savedTrial">Previous prompts</label>
              <select
                id="savedTrial"
                disabled={busy || generating}
                value={trial?.id || ''}
                onChange={(e) => {
                  const id = e.target.value;
                  const ctrl = controllerRef.current;
                  if (!ctrl) return;
                  ctrl.selectTrial(id);
                  setComparePrompts(false);
                  const nextTrial = ctrl.getState().trial;
                  setMessageText(nextTrial?.message || '');
                  syncUrl(lab.id, nextTrial?.id || null);
                }}
              >
                <option value="">New prompt</option>
                {(state?.trials || []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.message.slice(0, 75)}
                  </option>
                ))}
              </select>
              <button
                id="exportLab"
                className="quiet"
                type="button"
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const data = await controllerRef.current!.exportLab();
                    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `response-lab-${lab.id}.json`;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  });
                }}
              >
                Export feedback JSON
              </button>
              <details className="delete-panel">
                <summary>Delete this lab</summary>
                <p className="hint">Removes its test scenes and feedback. Normal chats are unaffected.</p>
                <button
                  id="deleteLab"
                  className="danger"
                  type="button"
                  disabled={busy || generating}
                  onClick={() => {
                    void runAction(async () => {
                      await controllerRef.current!.deleteLab();
                      setMessageText('');
                      syncUrl(null, null);
                      setNotice({ text: 'Lab deleted.', success: true });
                    });
                  }}
                >
                  Delete lab and feedback
                </button>
              </details>
            </section>
          )}

          <p className="aside-note">
            Choose what feels true to the character.
            <br />
            No written explanation needed.
          </p>
        </aside>

        <section className="review-panel" aria-label="Response review">
          <div className="intro">
            <h1>Compare responses</h1>
            <p>
              Your picks advance. Up to five new challengers can join each round after repeated or inconsistent replies are
              filtered out.
            </p>
          </div>

          {notice && (
            <StatusBanner
              id="notice"
              variant={notice.success ? 'success' : 'info'}
              unstyled
              className={`notice${notice.success ? ' success' : ''}`}
            >
              {notice.text}
            </StatusBanner>
          )}

          {authNotice && (
            <StatusBanner id="authNotice" variant="info" unstyled className="notice">
              Sign in with an admin account to create a private lab.{' '}
              <Link href="/auth?return=/response-lab">Sign in →</Link>
            </StatusBanner>
          )}

          <form
            id="promptForm"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(async () => {
                const ctrl = controllerRef.current!;
                if (trial && messageText.trim() === trial.message.trim() && !comparePrompts) {
                  await ctrl.startBatch(true);
                } else {
                  const created = await ctrl.createTrial(messageText.trim(), { comparison: comparePrompts });
                  syncUrl(lab!.id, created.id);
                }
              });
            }}
          >
            <label htmlFor="message">Your next message</label>
            <textarea
              ref={messageInputRef}
              id="message"
              rows={3}
              maxLength={4000}
              required
              disabled={!lab || busy || generating}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="Write the message you want the character to respond to…"
            />
            <label className="comparison-toggle">
              <input
                id="comparePrompts"
                type="checkbox"
                disabled={!lab || busy || generating}
                checked={comparePrompts}
                onChange={(e) => setComparePrompts(e.target.checked)}
              />{' '}
              Start this new prompt with a blind comparison · 10 answers
            </label>
            <div className="composer-footer">
              <span className="hint" id="generationHint">
                {generationHint}
              </span>
              <button id="generate" className="primary" disabled={!lab || busy || generating} type="submit">
                {comparePrompts
                  ? 'Start blind comparison'
                  : trial
                    ? 'Start new tournament'
                    : 'Start tournament · 5 answers'}
              </button>
            </div>
          </form>

          {trial && (
            <section id="results" className={completeCount === 0 ? 'without-answers' : undefined} aria-label="Generated alternatives">
              <div className="results-heading">
                <div>
                  <h2>Choose what moves forward</h2>
                  <p id="batchStatus" className="hint" aria-live="polite">
                    {batchStatusText}
                  </p>
                </div>
                <label className="batch-picker">
                  History{' '}
                  <select
                    id="batchSelect"
                    aria-label="Choose round or earlier batch"
                    disabled={busy || generating}
                    value={String(batchIndex)}
                    onChange={(e) => controllerRef.current?.selectBatch(Number(e.target.value))}
                  >
                    {trial.batches.map((b, i) => (
                      <option key={b.id || i} value={i}>
                        {b.tournament ? `Round ${b.roundNumber}` : `Batch ${i + 1}${b.comparison ? ' · comparison' : ''}`}
                        {b.feedback ? ' · reviewed' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <p className="review-instruction">
                Select every answer you want to keep. ★ marks an optional favorite. “Save &amp; next round” keeps your picks
                unchanged and tries to add up to five new challengers for this same moment. Only replies that pass the checks
                appear. Unselected replies are rejected when you save. Unreviewed rounds do not count as feedback.
              </p>

              <div id="answers" className="answer-grid">
                {currentBatch?.tournament && !candidates.length ? (
                  <p className="generation-state" role="status">
                    {active
                      ? pollMessage || 'Generating and checking replies. Screened rounds may need another attempt; completed replies will appear here.'
                      : screening?.generationFailed
                        ? screening.failure?.code === 'timeout'
                          ? 'The AI provider timed out before returning replies. Try Retry round; your saved evaluations are intact.'
                          : 'The AI provider could not return a complete set of replies. Use Retry round to try again.'
                        : screening?.unavailable
                          ? 'Replies were generated, but their checks failed. Retry round can recover an initial set when no previous evaluations exist.'
                          : 'No new replies passed the checks in this round. Use Retry round to try again.'}
                  </p>
                ) : (
                  Array.from({ length: slotCount }, (_, i) => {
                    const c = candidates[i];
                    const letter = optionLabel(i);
                    if (!c || c.status !== 'complete') {
                      return (
                        <article key={c?.id || `slot-${i}`} className="answer-card pending-card">
                          <div className="answer-top">
                            <span className="answer-letter">OPTION {letter}</span>
                          </div>
                          <p className="answer-text">
                            {!c
                              ? active
                                ? 'Waiting for this possibility…'
                                : 'No completed answer in this slot.'
                              : c.status === 'duplicate'
                                ? 'This answer repeated an earlier option. It is excluded from feedback.'
                                : c.error || ''}
                          </p>
                        </article>
                      );
                    }
                    const isSelected = accepted.has(c.id);
                    const isFavorite = favorite === c.id;
                    return (
                      <article key={c.id} className={`answer-card${isSelected ? ' selected' : ''}`} data-id={c.id}>
                        <div className="answer-top">
                          <div className="answer-identity">
                            <span className="answer-letter">OPTION {letter}</span>
                            {currentBatch?.tournament && (
                              <span className={`answer-badge${c.carriedFromBatchId ? ' carried' : ''}`}>
                                {c.carriedFromBatchId ? 'Carried forward' : 'New challenger'}
                              </span>
                            )}
                          </div>
                          <button
                            className="favorite"
                            type="button"
                            disabled={busy || generating || feedbackLocked}
                            aria-label={`Mark option ${letter} as favorite`}
                            aria-pressed={isFavorite}
                            onClick={() => controllerRef.current?.toggleFavorite(c.id)}
                          >
                            ★
                          </button>
                        </div>
                        <div className="answer-text">{renderItalicizedText(c.text || '')}</div>
                        <div className="answer-footer">
                          <label className="accept-label">
                            <input
                              type="checkbox"
                              disabled={busy || generating || feedbackLocked}
                              checked={isSelected}
                              aria-label={`Accept option ${letter}`}
                              onChange={(e) => controllerRef.current?.toggleAccept(c.id, e.target.checked)}
                            />
                            {currentBatch?.tournament ? 'Keep for next round' : 'Would accept'}
                          </label>
                          <button
                            className="continue-button"
                            type="button"
                            disabled={busy || generating}
                            onClick={() => {
                              void runAction(async () => {
                                const branch = await controllerRef.current!.branchFromCandidate(c.id);
                                syncUrl(branch.id, null);
                                setMessageText('');
                                messageInputRef.current?.focus();
                                setNotice({ text: 'Scene continued with that answer only. Ratings are unchanged.', success: true });
                              });
                            }}
                          >
                            Continue with this ↗
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>

              <div className="review-actions">
                <div>
                  <span id="selectionCount">
                    {accepted.size} accepted · {Math.max(0, completeCount - accepted.size)} rejected when saved
                  </span>
                  <span id="saveStatus" className="hint" role="status" aria-live="polite">
                    {draftDirty
                      ? 'Draft · not submitted'
                      : currentBatch?.feedback
                        ? `Saved · ${currentBatch.feedback.accepted.length} accepted, ${currentBatch.feedback.rejected.length} rejected`
                        : currentBatch?.carriedCount
                          ? 'Previous picks selected · new round not reviewed'
                          : 'Not reviewed'}
                  </span>
                </div>
                <div className="action-buttons">
                  <button
                    id="more"
                    className="primary"
                    type="button"
                    disabled={
                      !trial ||
                      !currentBatch ||
                      busy ||
                      generating ||
                      !latestBatch ||
                      atLimit ||
                      (usable && !accepted.size && !(currentBatch?.feedback?.noneFit && !draftDirty))
                    }
                    onClick={() => void runAction(() => controllerRef.current!.nextRound(false))}
                  >
                    {generating
                      ? pollMessage
                        ? 'Waiting to reconnect…'
                        : 'Generating…'
                      : !usable
                        ? 'Retry round'
                        : currentBatch?.feedback && !draftDirty
                          ? 'Next round'
                          : 'Save & next round'}
                  </button>
                  <button
                    id="saveChoices"
                    type="button"
                    disabled={busy || generating || feedbackLocked || !usable || !accepted.size}
                    onClick={() =>
                      void runAction(async () => {
                        await controllerRef.current!.saveFeedback(false);
                        setNotice({
                          text: 'Accepted and rejected answers saved. These choices can guide your next generation.',
                          success: true,
                        });
                      })
                    }
                  >
                    Save choices only
                  </button>
                  <button
                    id="noneFit"
                    type="button"
                    disabled={busy || generating || feedbackLocked || !usable}
                    onClick={() =>
                      void runAction(async () => {
                        if (latestBatch && (trial.batches.length || 0) < 20) {
                          await controllerRef.current!.nextRound(true);
                        } else {
                          await controllerRef.current!.saveFeedback(true);
                          setNotice({ text: 'All completed answers in this round were saved as rejected.', success: true });
                        }
                      })
                    }
                  >
                    {latestBatch && !atLimit ? 'None fit · next round' : 'None fit · save rejection'}
                  </button>
                  <button
                    id="clearFeedback"
                    className="quiet"
                    type="button"
                    disabled={busy || generating || feedbackLocked || !currentBatch?.feedback}
                    onClick={() =>
                      void runAction(async () => {
                        await controllerRef.current!.clearFeedback();
                        setNotice({
                          text: 'Feedback cleared. This batch will no longer guide future generations.',
                          success: true,
                        });
                      })
                    }
                  >
                    Undo saved feedback
                  </button>
                </div>
                <p id="roundHint" className="hint round-hint">
                  {roundHint}
                </p>
              </div>
            </section>
          )}

          {!trial && (
            <div id="emptyState" className="empty-state">
              <span className="empty-symbol" aria-hidden="true">
                ↗
              </span>
              <h2>No responses yet</h2>
              <p>
                Alternatives stay outside your story until you choose “Continue with this.” Saved choices guide future writing.
                They do not make events in the examples part of your story.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
