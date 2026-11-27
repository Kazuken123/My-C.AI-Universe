import {
  setActiveSessionForCharacter,
  clearActiveSessionForCharacter,
} from './session-store.js';

/**
 * Framework-agnostic observable store for active chat sessions.
 * Encapsulates 0ms optimistic take swiping, 250ms debounced sync,
 * deduplicated stream finalization, and active-session persistence.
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
      provider: 'gemini',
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

  setCharacter(character) {
    this.state = { ...this.state, character: character || null };
    this._emit();
  }

  setProvider(provider) {
    if (!provider) return;
    this.state = { ...this.state, provider };
    this._emit();
  }

  setActivePersonaId(personaId) {
    if (!personaId) return;
    this.state = { ...this.state, activePersonaId: personaId };
    this._emit();
  }

  setSession(session, opts = {}) {
    const character = this.state.character;
    const isKanaFallback = Boolean(
      character && (character.id === '1766394139616' || String(character.name || '').toLowerCase().includes('kana'))
    );
    const nextProvider = session?.provider || character?.defaultProvider || (isKanaFallback ? 'modal_gemma' : this.state.provider || 'gemini');
    const nextPersonaId = session?.personaId || opts.defaultPersonaId || this.state.activePersonaId;

    this.state = {
      ...this.state,
      session: session || null,
      provider: nextProvider,
      activePersonaId: nextPersonaId,
    };

    if (session?.characterId && session?.id) {
      this._setActiveSession(session.characterId, session.id);
    }
    this._emit();
  }

  /**
   * 0ms optimistic take swipe + 250ms debounced background persistence.
   * @param {string} messageId
   * @param {number} deltaOrIndex
   * @param {{ isIndex?: boolean }} [options]
   */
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
        await this.client.updateChatMessage(sessionId, msgId, { selectedVariantIndex });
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

  /**
   * Finalizes a completed SSE turn without duplicating user/AI messages.
   */
  applyStreamDone(donePayload, { tempUserMsgId, fallbackUserMsg, accumulatedText = '' } = {}) {
    const prev = this.state.session;
    if (!prev) return null;

    const finalResponse = donePayload?.response || accumulatedText;
    const finalAiMsg = donePayload?.aiMessage || {
      id: `msg_model_${Date.now()}`,
      role: 'model',
      content: finalResponse,
      selectedVariantIndex: 0,
      variants: [{ id: `v_${Date.now()}`, text: finalResponse, createdAt: new Date().toISOString() }],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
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
    const nextSession = {
      ...prev,
      id: donePayload?.sessionId || prev.id,
      messages: updatedMessages,
      updatedAt: new Date().toISOString(),
      affinity: rel?.affinity ?? prev.affinity,
      trust: rel?.trust ?? prev.trust,
      strain: rel?.strain ?? prev.strain,
      relationshipStage: rel?.relationshipStage ?? prev.relationshipStage,
      relationshipMood: rel?.relationshipMood ?? prev.relationshipMood,
      relationship: rel || prev.relationship,
    };

    this.state = {
      ...this.state,
      session: nextSession,
    };
    if (nextSession.characterId && nextSession.id) {
      this._setActiveSession(nextSession.characterId, nextSession.id);
    }
    this._emit();
    return { session: nextSession, aiMessage: finalAiMsg, userMessage: finalUserMsg, response: finalResponse };
  }

  async sendMessage(text, { onToken, onDone, memoryLimit = 40 } = {}) {
    const { character, session, isStreaming, activePersonaId, provider } = this.state;
    if (!character || !session || isStreaming) return null;

    const tempUserMsgId = `temp_user_${Date.now()}`;
    const userMsg = {
      id: tempUserMsgId,
      role: 'user',
      content: text,
      selectedVariantIndex: 0,
      variants: [{ id: `v_${Date.now()}`, text, createdAt: new Date().toISOString() }],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
    };

    const memoryPayload = (session.messages || []).slice(-memoryLimit).map((m) => ({
      role: m.role,
      content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content,
    }));

    this.state = {
      ...this.state,
      isStreaming: true,
      streamingBuffer: '',
      session: {
        ...session,
        messages: [...(session.messages || []), userMsg],
      },
    };
    this._emit();

    let accumulatedTokens = '';
    let finalized = null;

    try {
      await this.client.sendChatMessageStream(
        {
          charId: character.id,
          sessionId: session.id,
          personaId: activePersonaId,
          provider,
          message: text,
          memory: memoryPayload,
        },
        (token) => {
          accumulatedTokens += token;
          this.state = {
            ...this.state,
            streamingBuffer: this.state.streamingBuffer + token,
          };
          this._emit();
          if (typeof onToken === 'function') onToken(token, accumulatedTokens);
        },
        async (doneChunk) => {
          finalized = this.applyStreamDone(doneChunk, {
            tempUserMsgId,
            fallbackUserMsg: userMsg,
            accumulatedText: accumulatedTokens,
          });
          if (typeof onDone === 'function') {
            await onDone(doneChunk, finalized);
          }
        }
      );
      return finalized;
    } catch (err) {
      try {
        const recovered = await this.client.getChatSession(session.id);
        this.setSession(recovered);
      } catch {
        const curr = this.state.session;
        if (curr) {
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
      };
      this._emit();
    }
  }

  async regenerateVariant(messageId, overrides = {}) {
    const { character, session, activePersonaId, provider } = this.state;
    if (!character || !session) return null;

    const res = await this.client.sendChatMessage({
      charId: character.id,
      sessionId: session.id,
      personaId: activePersonaId,
      provider,
      message: '',
      regenerate: true,
      messageId,
      ...overrides,
    });

    if (res?.message) {
      const curr = this.state.session;
      if (curr && curr.id === session.id) {
        this.state = {
          ...this.state,
          session: {
            ...curr,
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
    const { character, session, activePersonaId, provider } = this.state;
    if (!character || !session) return null;

    const res = await this.client.sendChatMessage({
      charId: character.id,
      sessionId: session.id,
      personaId: activePersonaId,
      provider,
      message: '',
      continue: true,
      ...overrides,
    });

    const finalAiMsg = res?.message || {
      id: `msg_model_${Date.now()}`,
      role: 'model',
      content: res?.response || '',
      selectedVariantIndex: 0,
      variants: [{ id: `v_${Date.now()}`, text: res?.response || '', createdAt: new Date().toISOString() }],
      isPinned: false,
      rating: 0,
      createdAt: new Date().toISOString(),
    };

    const curr = this.state.session;
    if (curr && curr.id === session.id) {
      const rel = res?.relationship;
      this.state = {
        ...this.state,
        session: {
          ...curr,
          id: res?.sessionId || curr.id,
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

  async editMessage(messageId, content) {
    const session = this.state.session;
    if (!session) return null;
    const res = await this.client.updateChatMessage(session.id, messageId, { content });
    if (res?.session) this.setSession(res.session);
    return res;
  }

  async togglePinMessage(messageId) {
    const session = this.state.session;
    if (!session) return null;
    const msg = session.messages?.find((m) => m.id === messageId);
    if (!msg) return null;
    const res = await this.client.updateChatMessage(session.id, messageId, { isPinned: !msg.isPinned });
    if (res?.session) this.setSession(res.session);
    return res;
  }

  async rateMessage(messageId, rating) {
    const session = this.state.session;
    if (!session) return null;
    const nextMessages = session.messages.map((m) => (m.id === messageId ? { ...m, rating } : m));
    this.state = { ...this.state, session: { ...session, messages: nextMessages } };
    this._emit();
    return await this.client.updateChatMessage(session.id, messageId, { rating });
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
      this.setSession({ ...session, ...res.relationship, relationship: res.relationship });
    }
    return res;
  }

  async deleteSession(sessionId, characterId) {
    const targetId = sessionId || this.state.session?.id;
    const targetCharId = characterId || this.state.session?.characterId || this.state.character?.id;
    if (!targetId) return;
    await this.client.deleteChatSession(targetId);
    if (targetCharId) {
      this._clearActiveSession(targetCharId, targetId);
    }
    if (this.state.session?.id === targetId) {
      this.state = { ...this.state, session: null };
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
