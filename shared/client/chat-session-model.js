import {
  setActiveSessionForCharacter,
  clearActiveSessionForCharacter,
  getSessionScopeKey,
} from './session-store.js';

/**
 * Framework-agnostic observable store for active chat sessions (both 1:1 Character and Story Mode).
 */
export class ChatSessionModel {
  constructor(options = {}) {
    this.client = options.client;
    this.debounceMs = options.debounceMs ?? 250;
    this._setActiveSession = options.setActiveSession ?? setActiveSessionForCharacter;
    this._clearActiveSession = options.clearActiveSession ?? clearActiveSessionForCharacter;
    this._listeners = new Set();
    this._pendingVariantSyncs = new Map();
    this.state = {
      session: null,
      character: null,
      story: null,
      mode: 'character',
      storyState: null,
      activeDirectorBeat: null,
      provider: 'gemini',
      reasoningLevel: 'off',
      activePersonaId: 'persona_default',
      isStreaming: false,
      streamingBuffer: '',
    };
  }

  getState() {
    return this.state;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  _emit() {
    for (const listener of this._listeners) {
      listener(this.state);
    }
  }

  _isStoryMode(session = this.state.session) {
    if (session?.mode === 'story') return true;
    if (session && !session.characterId && session.storyId) return true;
    if (!session && this.state.story && !this.state.character) return true;
    return this.state.mode === 'story' && !this.state.character;
  }

  setCharacter(character) {
    const nextCharacter = character || null;
    this.state = {
      ...this.state,
      character: nextCharacter,
      mode: nextCharacter ? 'character' : this.state.mode,
    };
    this._emit();
  }

  setStory(story) {
    const nextStory = story || null;
    this.state = {
      ...this.state,
      story: nextStory,
      mode: nextStory ? 'story' : (this.state.session?.mode || 'character'),
    };
    this._emit();
  }

  setProvider(provider) {
    if (!provider) return;
    this.state = { ...this.state, provider };
    this._emit();
  }

  setReasoningLevel(reasoningLevel) {
    const allowed = ['off', 'low', 'medium', 'high'];
    const clean = typeof reasoningLevel === 'string' ? reasoningLevel.trim().toLowerCase() : 'off';
    const next = allowed.includes(clean) ? clean : 'off';
    this.state = { ...this.state, reasoningLevel: next };
    this._emit();
  }

  setActivePersonaId(personaId) {
    if (!personaId) return;
    this.state = { ...this.state, activePersonaId: personaId };
    this._emit();
  }

  setSession(session, opts = {}) {
    const character = this.state.character;
    const isStoryMode = Boolean(
      session?.mode === 'story' ||
      (!session?.characterId && session?.storyId) ||
      (!session && this.state.story && !character)
    );
    const isKanaFallback = Boolean(
      !isStoryMode &&
      character &&
      (character.id === '1766394139616' || String(character.name || '').toLowerCase().includes('kana'))
    );
    const nextProvider =
      session?.provider ||
      character?.defaultProvider ||
      (isKanaFallback ? 'modal_gemma' : this.state.provider || 'gemini');
    const nextPersonaId = session?.personaId || opts.defaultPersonaId || this.state.activePersonaId;
    const nextStoryState = isStoryMode
      ? (session?.narrativeState?.story || this.state.storyState || null)
      : null;

    this.state = {
      ...this.state,
      session: session || null,
      mode: isStoryMode ? 'story' : 'character',
      storyState: nextStoryState,
      activeDirectorBeat: null,
      provider: nextProvider,
      activePersonaId: nextPersonaId,
    };

    const scopeKey = getSessionScopeKey(session);
    if (scopeKey && session?.id) {
      this._setActiveSession(scopeKey, session.id);
    }
    this._emit();
  }

  swipeVariant(messageId, deltaOrIndex, options = {}) {
    const session = this.state.session;
    if (!session || !Array.isArray(session.messages)) return null;

    const msgIdx = session.messages.findIndex((m) => m.id === messageId);
    if (msgIdx === -1) return null;
    const msg = session.messages[msgIdx];
    if (!Array.isArray(msg.variants) || msg.variants.length === 0) return null;

    const nextIdx = options.isIndex
      ? deltaOrIndex
      : (msg.selectedVariantIndex || 0) + deltaOrIndex;
    if (nextIdx < 0 || nextIdx >= msg.variants.length) return null;

    const variantText = msg.variants[nextIdx]?.text ?? msg.content;
    const updatedMsg = {
      ...msg,
      selectedVariantIndex: nextIdx,
      content: variantText,
    };

    const nextMessages = session.messages.slice();
    nextMessages[msgIdx] = updatedMsg;
    this.state = {
      ...this.state,
      session: {
        ...session,
        messages: nextMessages,
      },
    };
    this._emit();

    this.queueVariantSync(session.id, messageId, nextIdx);
    return updatedMsg;
  }

  queueVariantSync(sessionId, msgId, selectedVariantIndex) {
    if (!this.client || !sessionId || !msgId) return;
    const existing = this._pendingVariantSyncs.get(msgId);
    if (existing) {
      clearTimeout(existing.timer);
    }
    const run = async () => {
      this._pendingVariantSyncs.delete(msgId);
      try {
        const res = await this.client.updateChatMessage(sessionId, msgId, { selectedVariantIndex });
        const curr = this.state.session;
        if (!curr || curr.id !== sessionId) return;

        let changed = false;
        const sessionPatch = {};
        if (res?.revision !== undefined) {
          sessionPatch.revision = res.revision;
          changed = true;
        }
        if (res?.updatedAt !== undefined) {
          sessionPatch.updatedAt = res.updatedAt;
          changed = true;
        }

        let nextMessages = curr.messages;
        let nextNarrativeState = curr.narrativeState;
        let nextStateStoryState = this.state.storyState;

        if (Array.isArray(curr.messages)) {
          const msgIdx = curr.messages.findIndex((m) => m.id === msgId);
          if (msgIdx !== -1 && curr.messages[msgIdx].selectedVariantIndex === selectedVariantIndex) {
            const currMsg = curr.messages[msgIdx];
            const nextStoryState = res?.narrativeState?.story || res?.session?.narrativeState?.story;
            const nextMetadata = res?.message?.metadata;
            const isStory = this._isStoryMode(curr);

            if (nextMetadata && typeof nextMetadata === 'object' && !Array.isArray(nextMetadata)) {
              nextMessages = curr.messages.slice();
              nextMessages[msgIdx] = {
                ...currMsg,
                metadata: nextMetadata,
              };
              changed = true;
            }

            if (nextStoryState && typeof nextStoryState === 'object' && !Array.isArray(nextStoryState)) {
              nextNarrativeState = {
                ...(curr.narrativeState || {}),
                story: nextStoryState,
              };
              if (isStory) {
                nextStateStoryState = nextStoryState;
              }
              changed = true;
            }
          }
        }

        if (changed) {
          this.state = {
            ...this.state,
            storyState: nextStateStoryState,
            session: {
              ...curr,
              ...sessionPatch,
              ...(nextNarrativeState !== undefined ? { narrativeState: nextNarrativeState } : {}),
              messages: nextMessages,
            },
          };
          this._emit();
        }
      } catch (err) {
        console.warn('Background variant sync error:', err?.message || err);
      }
    };
    const timer = setTimeout(run, this.debounceMs);
    this._pendingVariantSyncs.set(msgId, { timer, run });
  }

  async flushVariantSync(msgId) {
    if (msgId) {
      const entry = this._pendingVariantSyncs.get(msgId);
      if (entry) {
        clearTimeout(entry.timer);
        await entry.run();
      }
      return;
    }
    const entries = Array.from(this._pendingVariantSyncs.values());
    for (const entry of entries) {
      clearTimeout(entry.timer);
      await entry.run();
    }
  }

  applyStreamDone(donePayload, { tempUserMsgId, fallbackUserMsg, accumulatedText = '' } = {}) {
    const prev = this.state.session;
    if (!prev) return null;

    const finalResponse = donePayload?.response || accumulatedText;
    const mergedMetadata = {
      ...(donePayload?.messageMetadata || {}),
      ...(donePayload?.aiMessage?.metadata || {}),
    };
    const hasMetadata = Object.keys(mergedMetadata).length > 0;
    const finalAiMsg = donePayload?.aiMessage
      ? {
          ...donePayload.aiMessage,
          ...(hasMetadata ? { metadata: mergedMetadata } : {}),
        }
      : {
          id: `msg_model_${Date.now()}`,
          role: 'model',
          content: finalResponse,
          selectedVariantIndex: 0,
          variants: [{ id: `v_${Date.now()}`, text: finalResponse, createdAt: new Date().toISOString() }],
          isPinned: false,
          rating: 0,
          createdAt: new Date().toISOString(),
          ...(hasMetadata ? { metadata: mergedMetadata } : {}),
        };
    const finalUserMsg = donePayload?.userMessage || fallbackUserMsg;

    let updatedMessages = Array.isArray(prev.messages) ? prev.messages.slice() : [];
    if (tempUserMsgId && finalUserMsg) {
      const hadTemp = updatedMessages.some((m) => m.id === tempUserMsgId);
      if (hadTemp) {
        updatedMessages = updatedMessages.map((m) => (m.id === tempUserMsgId ? finalUserMsg : m));
      } else if (!updatedMessages.some((m) => m.id === finalUserMsg.id)) {
        updatedMessages.push(finalUserMsg);
      }
    } else if (finalUserMsg && !updatedMessages.some((m) => m.id === finalUserMsg.id)) {
      updatedMessages.push(finalUserMsg);
    }

    if (finalAiMsg && !updatedMessages.some((m) => m.id === finalAiMsg.id)) {
      updatedMessages.push(finalAiMsg);
    }

    const rel = donePayload?.relationship;
    const nextStoryState = donePayload?.storyState ?? prev.narrativeState?.story ?? this.state.storyState ?? null;
    const nextNarrativeState = donePayload?.storyState
      ? { ...(prev.narrativeState || {}), story: donePayload.storyState }
      : prev.narrativeState;

    const nextSession = {
      ...prev,
      id: donePayload?.sessionId || prev.id,
      messages: updatedMessages,
      updatedAt: new Date().toISOString(),
      ...(nextNarrativeState !== undefined ? { narrativeState: nextNarrativeState } : {}),
      affinity: rel?.affinity ?? prev.affinity,
      trust: rel?.trust ?? prev.trust,
      strain: rel?.strain ?? prev.strain,
      relationshipStage: rel?.relationshipStage ?? prev.relationshipStage,
      relationshipMood: rel?.relationshipMood ?? prev.relationshipMood,
      relationship: rel || prev.relationship,
    };

    const isStoryMode = this._isStoryMode(nextSession);
    this.state = {
      ...this.state,
      session: nextSession,
      mode: isStoryMode ? 'story' : 'character',
      storyState: isStoryMode ? nextStoryState : null,
      activeDirectorBeat: null,
    };
    const scopeKey = getSessionScopeKey(nextSession);
    if (scopeKey && nextSession.id) {
      this._setActiveSession(scopeKey, nextSession.id);
    }
    this._emit();
    return {
      session: nextSession,
      aiMessage: finalAiMsg,
      userMessage: finalUserMsg,
      response: finalResponse,
      storyState: donePayload?.storyState ?? null,
      messageMetadata: hasMetadata ? mergedMetadata : undefined,
    };
  }

  async sendMessage(text, { onToken, onDone, onDirector, onError, autoPlay = false, memoryLimit = 40 } = {}) {
    const { character, story, session, isStreaming, activePersonaId, provider, reasoningLevel } = this.state;
    if (!session || isStreaming) return null;

    const isStory = this._isStoryMode(session);
    const storyId = story?.id || session.storyId;
    if (isStory) {
      if (!storyId) return null;
    } else if (!character) {
      return null;
    }

    const shouldCreateTempUserMsg = !autoPlay;
    const tempUserMsgId = shouldCreateTempUserMsg ? `temp_user_${Date.now()}` : null;
    const userMsg = shouldCreateTempUserMsg
      ? {
          id: tempUserMsgId,
          role: 'user',
          content: text,
          selectedVariantIndex: 0,
          variants: [{ id: `v_${Date.now()}`, text, createdAt: new Date().toISOString() }],
          isPinned: false,
          rating: 0,
          createdAt: new Date().toISOString(),
        }
      : null;

    const memoryPayload = (session.messages || []).slice(-memoryLimit).map((m) => ({
      role: m.role,
      content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content,
    }));

    this.state = {
      ...this.state,
      isStreaming: true,
      streamingBuffer: '',
      activeDirectorBeat: null,
      session: {
        ...session,
        messages: userMsg ? [...(session.messages || []), userMsg] : [...(session.messages || [])],
      },
    };
    this._emit();

    let accumulatedTokens = '';
    let finalized = null;

    const payload = {
      ...(isStory ? { storyId } : { charId: character.id }),
      sessionId: session.id,
      personaId: activePersonaId,
      provider,
      ...(provider === 'colab_glm' ? { reasoningLevel } : {}),
      message: autoPlay ? (text || '') : text,
      ...(autoPlay ? { autoPlay: true } : {}),
      memory: memoryPayload,
    };

    const handleDirector = (beat, frame) => {
      this.state = {
        ...this.state,
        activeDirectorBeat: beat || null,
      };
      this._emit();
      if (typeof onDirector === 'function') {
        return onDirector(beat, frame);
      }
    };

    const handleToken = (token) => {
      accumulatedTokens += token;
      this.state = {
        ...this.state,
        streamingBuffer: this.state.streamingBuffer + token,
      };
      this._emit();
      if (typeof onToken === 'function') onToken(token, accumulatedTokens);
    };

    const handleDone = async (doneChunk) => {
      finalized = this.applyStreamDone(doneChunk, {
        tempUserMsgId,
        fallbackUserMsg: userMsg,
        accumulatedText: accumulatedTokens,
      });
      if (typeof onDone === 'function') {
        await onDone(doneChunk, finalized);
      }
    };

    try {
      if (isStory && typeof this.client.sendStoryTurnStream === 'function') {
        await this.client.sendStoryTurnStream(payload, {
          onDirector: handleDirector,
          onToken: handleToken,
          onDone: handleDone,
          onError,
        });
      } else {
        await this.client.sendChatMessageStream(
          payload,
          handleToken,
          handleDone,
          { onDirector: handleDirector, onError }
        );
      }
      return finalized;
    } catch (err) {
      try {
        // Check whether the turn was committed, but never leave the composer
        // waiting indefinitely for a second request after a failed stream.
        const recovered = await this.client.getChatSession(session.id, { signal: AbortSignal.timeout(8000) });
        this.setSession(recovered);
      } catch {
        const curr = this.state.session;
        if (curr && tempUserMsgId) {
          this.state = {
            ...this.state,
            session: {
              ...curr,
              messages: (curr.messages || []).filter((m) => m.id !== tempUserMsgId),
            },
          };
          this._emit();
        }
      }
      throw err;
    } finally {
      this.state = {
        ...this.state,
        isStreaming: false,
        streamingBuffer: '',
        activeDirectorBeat: null,
      };
      this._emit();
    }
  }

  autoPlayTurn(options = {}) {
    return this.sendMessage('', { ...options, autoPlay: true });
  }

  async regenerateVariant(messageId, overrides = {}) {
    const { character, story, session, activePersonaId, provider, reasoningLevel } = this.state;
    if (!session) return null;
    const isStory = this._isStoryMode(session);
    const storyId = story?.id || session.storyId;
    if (isStory ? !storyId : !character) return null;

    const res = await this.client.sendChatMessage({
      ...(isStory ? { storyId } : { charId: character.id }),
      sessionId: session.id,
      personaId: activePersonaId,
      provider,
      ...(provider === 'colab_glm' ? { reasoningLevel } : {}),
      message: '',
      regenerate: true,
      messageId,
      ...overrides,
    });

    if (res?.message) {
      const curr = this.state.session;
      if (curr && curr.id === session.id) {
        const nextStoryState = res.storyState ?? curr.narrativeState?.story ?? this.state.storyState ?? null;
        const nextNarrativeState = res.storyState
          ? { ...(curr.narrativeState || {}), story: res.storyState }
          : curr.narrativeState;
        this.state = {
          ...this.state,
          storyState: isStory ? nextStoryState : this.state.storyState,
          session: {
            ...curr,
            ...(nextNarrativeState !== undefined ? { narrativeState: nextNarrativeState } : {}),
            messages: curr.messages.map((m) => (m.id === messageId ? res.message : m)),
            relationshipMood: res.relationship?.relationshipMood ?? curr.relationshipMood,
            relationship: res.relationship || curr.relationship,
          },
        };
        this._emit();
      }
    } else {
      const updated = await this.client.getChatSession(res?.sessionId || session.id);
      this.setSession(updated);
    }

    return res;
  }

  async continueScene(overrides = {}) {
    const { character, story, session, activePersonaId, provider, reasoningLevel } = this.state;
    if (!session) return null;
    const isStory = this._isStoryMode(session);
    const storyId = story?.id || session.storyId;
    if (isStory ? !storyId : !character) return null;

    const res = await this.client.sendChatMessage({
      ...(isStory ? { storyId } : { charId: character.id }),
      sessionId: session.id,
      personaId: activePersonaId,
      provider,
      ...(provider === 'colab_glm' ? { reasoningLevel } : {}),
      message: '',
      continue: true,
      ...overrides,
    });

    const mergedMetadata = { ...(res?.messageMetadata || {}), ...(res?.message?.metadata || {}) };
    const hasMetadata = Object.keys(mergedMetadata).length > 0;
    const finalAiMsg = res?.message
      ? { ...res.message, ...(hasMetadata ? { metadata: mergedMetadata } : {}) }
      : {
          id: `msg_model_${Date.now()}`,
          role: 'model',
          content: res?.response || '',
          selectedVariantIndex: 0,
          variants: [{ id: `v_${Date.now()}`, text: res?.response || '', createdAt: new Date().toISOString() }],
          isPinned: false,
          rating: 0,
          createdAt: new Date().toISOString(),
          ...(hasMetadata ? { metadata: mergedMetadata } : {}),
        };

    const curr = this.state.session;
    if (curr && curr.id === session.id) {
      const rel = res?.relationship;
      const nextStoryState = res?.storyState ?? curr.narrativeState?.story ?? this.state.storyState ?? null;
      const nextNarrativeState = res?.storyState
        ? { ...(curr.narrativeState || {}), story: res.storyState }
        : curr.narrativeState;
      this.state = {
        ...this.state,
        storyState: isStory ? nextStoryState : this.state.storyState,
        session: {
          ...curr,
          id: res?.sessionId || curr.id,
          ...(nextNarrativeState !== undefined ? { narrativeState: nextNarrativeState } : {}),
          messages: [...curr.messages, finalAiMsg],
          affinity: rel?.affinity ?? curr.affinity,
          trust: rel?.trust ?? curr.trust,
          strain: rel?.strain ?? curr.strain,
          relationshipStage: rel?.relationshipStage ?? curr.relationshipStage,
          relationshipMood: rel?.relationshipMood ?? curr.relationshipMood,
          relationship: rel || curr.relationship,
        },
      };
      this._emit();
    }

    return { ...res, message: finalAiMsg };
  }

  _applyMessageUpdateDelta(sessionId, messageId, res) {
    const curr = this.state.session;
    if (!curr || curr.id !== sessionId) return null;
    const nextMessages = res?.message && Array.isArray(curr.messages)
      ? curr.messages.map((m) => (m.id === messageId ? res.message : m))
      : curr.messages;
    const rel = res?.relationship;
    const nextNarrativeState = res?.narrativeState !== undefined ? res.narrativeState : curr.narrativeState;
    const nextSession = {
      ...curr,
      messages: nextMessages,
      ...(res?.revision !== undefined ? { revision: res.revision } : {}),
      ...(res?.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
      ...(nextNarrativeState !== undefined ? { narrativeState: nextNarrativeState } : {}),
      ...(rel
        ? {
            affinity: rel.affinity ?? curr.affinity,
            trust: rel.trust ?? curr.trust,
            strain: rel.strain ?? curr.strain,
            relationshipStage: rel.relationshipStage ?? curr.relationshipStage,
            relationshipMood: rel.relationshipMood ?? curr.relationshipMood,
            relationship: rel,
          }
        : {}),
    };
    const isStory = this._isStoryMode(nextSession);
    const nextStoryState = isStory
      ? (nextSession.narrativeState?.story ?? this.state.storyState ?? null)
      : null;
    this.state = {
      ...this.state,
      session: nextSession,
      storyState: nextStoryState,
    };
    this._emit();
    return nextSession;
  }

  async editMessage(messageId, content) {
    const session = this.state.session;
    if (!session) return null;
    const res = await this.client.updateChatMessage(session.id, messageId, { content });
    if (res?.session) {
      this.setSession(res.session);
    } else if (res?.message) {
      this._applyMessageUpdateDelta(session.id, messageId, res);
    }
    return res;
  }

  async togglePinMessage(messageId) {
    const session = this.state.session;
    if (!session) return null;
    const msg = session.messages?.find((m) => m.id === messageId);
    if (!msg) return null;
    const res = await this.client.updateChatMessage(session.id, messageId, { isPinned: !msg.isPinned });
    if (res?.session) {
      this.setSession(res.session);
    } else if (res?.message) {
      this._applyMessageUpdateDelta(session.id, messageId, res);
    }
    return res;
  }

  async rateMessage(messageId, rating) {
    const session = this.state.session;
    if (!session) return null;
    const nextMessages = session.messages.map((m) => (m.id === messageId ? { ...m, rating } : m));
    this.state = { ...this.state, session: { ...session, messages: nextMessages } };
    this._emit();
    const res = await this.client.updateChatMessage(session.id, messageId, { rating });
    if (res?.message) {
      this._applyMessageUpdateDelta(session.id, messageId, res);
    }
    return res;
  }

  async rewindToMessage(messageId) {
    const session = this.state.session;
    if (!session) return null;
    const updated = await this.client.rewindChatSession(session.id, messageId);
    this.setSession(updated);
    return updated;
  }

  async updateRelationship(payload) {
    const session = this.state.session;
    if (!session) return null;
    const res = await this.client.updateSessionRelationship(session.id, payload);
    if (res?.session) {
      this.setSession(res.session);
    } else if (res?.relationship) {
      const curr = this.state.session;
      if (curr && curr.id === session.id) {
        this.setSession({
          ...curr,
          ...res.relationship,
          relationship: res.relationship,
          ...(res.narrativeState !== undefined ? { narrativeState: res.narrativeState } : {}),
          ...(res.revision !== undefined ? { revision: res.revision } : {}),
          ...(res.updatedAt !== undefined ? { updatedAt: res.updatedAt } : {}),
        });
      }
    }
    return res;
  }

  applyStoryConfig(nextStoryConfig, updatedAt) {
    const curr = this.state.session;
    if (!curr || !nextStoryConfig) return;
    this.state = {
      ...this.state,
      session: {
        ...curr,
        storyConfig: { ...(curr.storyConfig || {}), ...nextStoryConfig },
        ...(updatedAt ? { updatedAt } : {}),
      },
    };
    this._emit();
  }

  async updateStoryConfig(payload) {
    const session = this.state.session;
    if (!session || typeof this.client.updateStoryConfig !== 'function') return null;
    const res = await this.client.updateStoryConfig(session.id, payload);
    if (res?.storyConfig) {
      this.applyStoryConfig(res.storyConfig, res.updatedAt);
    }
    return res;
  }

  async deleteSession(sessionId, scopeId) {
    const targetId = sessionId || this.state.session?.id;
    const targetScopeKey =
      scopeId ||
      getSessionScopeKey(this.state.session) ||
      this.state.character?.id ||
      (this.state.story?.id ? `story:${this.state.story.id}` : null);
    if (!targetId) return;
    await this.client.deleteChatSession(targetId);
    if (targetScopeKey) {
      this._clearActiveSession(targetScopeKey, targetId);
    }
    if (this.state.session?.id === targetId) {
      this.state = {
        ...this.state,
        session: null,
        storyState: null,
        activeDirectorBeat: null,
      };
      this._emit();
    }
  }

  destroy() {
    for (const entry of this._pendingVariantSyncs.values()) {
      clearTimeout(entry.timer);
    }
    this._pendingVariantSyncs.clear();
    this._listeners.clear();
  }
}
