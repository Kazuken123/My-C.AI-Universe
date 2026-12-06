import { normalizeRelationshipStage, RELATIONSHIP_MOODS, RELATIONSHIP_PRESETS } from './relationship-contract.js';
import { api } from './api.js';
import { escapeHtml, formatCount, bindSpotlightHover } from './characters.js';
import { deduplicateSessionsByCharacter, setActiveSessionForCharacter, getActiveSessionForCharacter, clearActiveSessionForCharacter, initCustomSelects } from './common.js';
import { openVoicePickerModal } from './voice-picker.js';
import { stripStreamingRelState, sanitizeTextForSpeech } from './shared/text-sanitize.js';
import { ChatSessionModel } from './shared/chat-session-model.js';
import { resolveCharacterExpressionAvatar, resolveStorySpeakerAvatar } from './shared/character-expressions.js';
import { getSessionScopeKey, getActiveSessionForStory, setActiveSessionForStory, clearActiveSessionForStory } from './shared/session-store.js';

export { stripStreamingRelState };

const STORY_SPEAKER_PALETTE = ['#c4b5fd', '#79c9ef', '#34d399', '#fbbf24', '#f472b6', '#a5b4fc'];

const STORY_SLASH_COMMANDS = [
  { cmd: '/event', usage: '/event [description]', desc: 'Trigger a world or plot event', hasCastAutocomplete: false },
  { cmd: '/summon', usage: '/summon <Name>', desc: 'Bring a cast member into the scene', hasCastAutocomplete: true },
  { cmd: '/timeskip', usage: '/timeskip [duration]', desc: 'Advance scene time or skip ahead', hasCastAutocomplete: false },
  { cmd: '/meanwhile', usage: '/meanwhile [Name]', desc: 'Cutaway to an off-screen character', hasCastAutocomplete: true },
  { cmd: '/recap', usage: '/recap', desc: 'Summarize current canon & story state', hasCastAutocomplete: false }
];

function safeImageUrl(url, fallback = '/favicon.svg') {
  const raw = String(url || '').trim();
  if (!raw) return fallback;
  if (/^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(raw)) return raw;
  return fallback;
}

function getNpcMoodFromState(matched, speakerName, storyState) {
  const npcRelations = storyState?.npcRelations && typeof storyState.npcRelations === 'object'
    ? storyState.npcRelations
    : null;
  if (!npcRelations) return 'Calm';
  const cid = matched?.id;
  const cname = String(matched?.name || speakerName || '').trim().toLowerCase();
  const rel = (cid && npcRelations[cid])
    || (matched?.name && npcRelations[matched.name])
    || npcRelations[speakerName]
    || Object.values(npcRelations).find(r => String(r?.name || '').trim().toLowerCase() === cname)
    || null;
  return rel?.mood || rel?.disposition || 'Calm';
}

function getSpeakerVisual(speakerName, story, dialogueText = '', storyState = null) {
  const cleanName = String(speakerName || '').trim();
  const lower = cleanName.toLowerCase();
  const cast = Array.isArray(story?.cast) ? story.cast : [];
  let matched = cast.find(c => String(c?.name || '').trim().toLowerCase() === lower);
  if (!matched && lower.length >= 2) {
    const partial = cast.filter(c => {
      const cname = String(c?.name || '').trim().toLowerCase();
      return cname && (cname.startsWith(lower) || cname.split(/\s+/)[0] === lower);
    });
    if (partial.length === 1) matched = partial[0];
  }
  let hash = 0;
  for (let i = 0; i < lower.length; i += 1) {
    hash = ((hash << 5) - hash + lower.charCodeAt(i)) | 0;
  }
  const color = STORY_SPEAKER_PALETTE[Math.abs(hash) % STORY_SPEAKER_PALETTE.length];
  const npcMood = getNpcMoodFromState(matched, cleanName, storyState);
  const { avatar: resolvedAvatar, expression } = resolveStorySpeakerAvatar(matched, dialogueText, npcMood);
  return {
    name: matched?.name || cleanName,
    avatar: resolvedAvatar ? safeImageUrl(resolvedAvatar, '') : '',
    color,
    expression
  };
}

/**
 * Format ensemble Story Mode multi-speaker output (`**Character Name**: "Dialogue"`) safely into HTML
 */
export function formatStoryMessageHtml(rawText, story = null, storyState = null) {
  const sanitized = stripStreamingRelState(rawText);
  if (!sanitized) return '';

  const lines = String(sanitized).split(/\r?\n/);
  const blocks = [];
  let currentSpeaker = null;
  let narrationBuf = [];

  const flushNarration = () => {
    if (narrationBuf.length > 0) {
      blocks.push({ type: 'narration', text: narrationBuf.join('\n') });
      narrationBuf = [];
    }
  };
  const flushSpeaker = () => {
    if (currentSpeaker) {
      blocks.push({ type: 'speaker', name: currentSpeaker.name, text: currentSpeaker.lines.join('\n') });
      currentSpeaker = null;
    }
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushSpeaker();
      flushNarration();
      continue;
    }

    const boldMatch = line.match(/^\s*\*\*([^*\n]{1,60})\*\*\s*:\s*(.*)$/);
    const plainMatch = !boldMatch ? line.match(/^\s*([A-Z\u00C0-\u024F][\w\s'.-]{0,38})\s*:\s+(.+)$/) : null;
    const matchedName = boldMatch?.[1]?.trim() || (plainMatch && !/^https?$/i.test(plainMatch[1].trim()) ? plainMatch[1].trim() : '');
    const matchedBody = boldMatch ? boldMatch[2] : (matchedName ? plainMatch[2] : '');

    if (matchedName) {
      flushNarration();
      flushSpeaker();
      currentSpeaker = { name: matchedName, lines: matchedBody ? [matchedBody] : [] };
    } else if (currentSpeaker) {
      currentSpeaker.lines.push(line);
    } else {
      narrationBuf.push(line);
    }
  }
  flushSpeaker();
  flushNarration();

  const hasSpeaker = blocks.some(b => b.type === 'speaker');
  if (!hasSpeaker) {
    return `<div class="story-narration-block">${formatRoleplayText(sanitized)}</div>`;
  }

  return `<div class="story-speaker-list">${blocks.map(block => {
    if (block.type === 'narration') {
      return `<div class="story-narration-block">${formatRoleplayText(block.text)}</div>`;
    }
    const vis = getSpeakerVisual(block.name, story, block.text || '', storyState);
    const bodyHtml = formatRoleplayText(block.text || '');
    const exprBadge = vis.expression && vis.expression !== 'neutral'
      ? `<span class="story-speaker-expr-pill">${escapeHtml(vis.expression)}</span>`
      : '';
    return `<div class="story-speaker-block" data-expression="${escapeHtml(vis.expression || 'neutral')}" style="--speaker-color: ${escapeHtml(vis.color)}">
      <div class="story-speaker-head">
        ${vis.avatar
          ? `<img class="story-speaker-avatar" src="${escapeHtml(vis.avatar)}" alt="${escapeHtml(vis.name)}" onerror="this.style.display='none'" />`
          : `<span class="story-speaker-dot" aria-hidden="true"></span>`}
        <span>${escapeHtml(vis.name)}</span>
        ${exprBadge}
      </div>
      <div class="story-speaker-body">${bodyHtml}</div>
    </div>`;
  }).join('')}</div>`;
}

/**
 * Format light-novel roleplay markup safely into HTML
 */
export function formatRoleplayText(rawText) {
  const sanitized = stripStreamingRelState(rawText);
  const safe = escapeHtml(sanitized || '');
  return safe
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

/**
 * Lightweight relative time formatter (zero external dependencies)
 */
export function formatRelativeTime(dateInput) {
  if (!dateInput) return 'just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(dateInput).getTime()) / 1000));
  if (diffSec < 60) return 'less than a minute ago';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `about ${diffMin} minute${diffMin === 1 ? '' : 's'} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `about ${diffHr} hour${diffHr === 1 ? '' : 's'} ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `about ${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `about ${diffMonth} month${diffMonth === 1 ? '' : 's'} ago`;
  const diffYear = Math.floor(diffDay / 365);
  return `about ${diffYear} year${diffYear === 1 ? '' : 's'} ago`;
}

function getInitials(name, fallback = 'TR') {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function initChatModule(appState, navigateTo, openStudioForEdit, showToast) {
  // Chat Header & Stream Elements
  const headerAvatar = document.getElementById('chat-header-avatar');
  const headerName = document.getElementById('chat-header-name');
  const headerSub = document.getElementById('chat-header-sub');
  const streamInner = document.getElementById('chat-stream-inner');
  const scrollWrap = document.getElementById('chat-messages-scroll');
  const btnBackToDiscover = document.getElementById('btnBackToDiscover');

  // Controls
  const chatInput = document.getElementById('chatInput');
  const sendBtn = document.getElementById('sendBtn');
  const continueBtn = document.getElementById('continueBtn');
  const updateCmdBtn = document.getElementById('updateCmdBtn');
  const newSessionBtn = document.getElementById('btnNewChatSession');
  const btnChatHistory = document.getElementById('btnChatHistory');
  const toggleDrawerBtn = document.getElementById('btnToggleDrawer');
  const memoryNotebookBtn = document.getElementById('btnMemoryNotebook');
  const selectVoiceBtn = document.getElementById('btnSelectVoice');
  const selectVoiceLabel = document.getElementById('chatVoiceBtnLabel');
  const ttsAutoBtn = document.getElementById('btnToggleTTS');
  const aiProviderSelect = document.getElementById('aiProvider');
  const glmReasoningRow = document.getElementById('glmReasoningRow');
  const glmReasoningSelect = document.getElementById('glmReasoningLevel');
  const glmStatusBadge = document.getElementById('glmStatusBadge');
  const chatPersonaSelect = document.getElementById('chatPersonaSelect');
  const isAdminUser = appState.currentUser?.role === 'admin';
  let glmStatus = null;

  const syncGlmProviderUi = () => {
    if (aiProviderSelect) {
      const existingOpt = aiProviderSelect.querySelector('option[value="colab_glm"]');
      if (isAdminUser) {
        const statusLabel = glmStatus?.online
          ? `● Online (${glmStatus.quantTier || '3.05'} bpw)`
          : '○ Offline';
        const optionText = `GLM-5.3-Flash (Colab G4) · ${statusLabel}`;
        if (!existingOpt) {
          const opt = document.createElement('option');
          opt.value = 'colab_glm';
          opt.textContent = optionText;
          aiProviderSelect.appendChild(opt);
        } else {
          existingOpt.textContent = optionText;
        }
      } else {
        if (existingOpt) existingOpt.remove();
        if (aiProviderSelect.value === 'colab_glm') {
          aiProviderSelect.value = 'gemini';
        }
      }
      if (aiProviderSelect.__customSelect) {
        aiProviderSelect.__customSelect.sync();
      } else {
        initCustomSelects(aiProviderSelect.closest('.drawer-menu-row') || document);
      }
    }

    const isGlmActive = Boolean(isAdminUser && aiProviderSelect?.value === 'colab_glm');
    if (glmReasoningRow) {
      glmReasoningRow.classList.toggle('hidden', !isGlmActive);
      if (isGlmActive && glmReasoningSelect) {
        if (glmReasoningSelect.__customSelect) {
          glmReasoningSelect.__customSelect.sync();
        } else {
          initCustomSelects(glmReasoningRow);
        }
      }
    }
    if (glmStatusBadge) {
      if (isAdminUser && glmStatus) {
        glmStatusBadge.classList.remove('hidden');
        glmStatusBadge.textContent = glmStatus.online
          ? `● Online (${glmStatus.quantTier || '3.05'} bpw)`
          : '○ Offline';
        glmStatusBadge.style.color = glmStatus.online ? '#34d399' : '#9ca3af';
      } else {
        glmStatusBadge.classList.add('hidden');
      }
    }
  };

  syncGlmProviderUi();
  if (isAdminUser) {
    api.getColabGlmStatus({ silent: true })
      .then((status) => {
        glmStatus = status;
        syncGlmProviderUi();
      })
      .catch(() => {});
  }

  // Right Drawer Elements
  const rightDrawer = document.getElementById('chat-right-drawer');
  const drawerBackBtn = document.getElementById('drawerBackBtn');
  const drawerHeaderTitle = document.getElementById('drawerHeaderTitle');
  const btnOpenDossier = document.getElementById('btnOpenDossier');
  const drawerCharAvatar = document.getElementById('drawerCharAvatar');
  const drawerCharName = document.getElementById('drawerCharName');
  const drawerCharCreator = document.getElementById('drawerCharCreator');
  const drawerChatCountLabel = document.getElementById('drawerChatCountLabel');
  const drawerLikeCount = document.getElementById('drawerLikeCount');
  const drawerCharStatus = document.getElementById('drawerCharStatus');
  const drawerShareBtn = document.getElementById('drawerShareBtn');
  const drawerLikeBtn = document.getElementById('drawerLikeBtn');
  const drawerDislikeBtn = document.getElementById('drawerDislikeBtn');
  const drawerBookmarkBtn = document.getElementById('drawerBookmarkBtn');
  const drawerLoreContent = document.getElementById('drawer-lore-content');
  const drawerMemoriesList = document.getElementById('drawer-memories-list');
  const drawerPinsList = document.getElementById('drawer-pins-list');
  const drawerSessionsList = document.getElementById('drawer-sessions-list');
  const addMemoryForm = document.getElementById('add-memory-form');
  const newMemoryInput = document.getElementById('newMemoryInput');

  // History Drawer Elements
  const chatHistoryDrawer = document.getElementById('chatHistoryDrawer');
  const btnCloseHistoryDrawer = document.getElementById('btnCloseHistoryDrawer');
  const btnHistoryNewThread = document.getElementById('btnHistoryNewThread');
  const chatHistoryList = document.getElementById('chatHistoryList');

  // Relationship Director & Bar Elements
  const chatRelationshipBar = document.getElementById('chatRelationshipBar');
  const chatRelStageIcon = document.getElementById('chatRelStageIcon');
  const chatRelStageLabel = document.getElementById('chatRelStageLabel');
  const chatRelScoreBadge = document.getElementById('chatRelScoreBadge');
  const chatRelMoodPill = document.getElementById('chatRelMoodPill');
  const chatRelProgressFill = document.getElementById('chatRelProgressFill');
  const chatRelationshipPopover = document.getElementById('chatRelationshipPopover');
  const btnCloseRelPopover = document.getElementById('btnCloseRelPopover');
  const relPopoverDynamicBanner = document.getElementById('relPopoverDynamicBanner');
  const relPopoverDynamicText = document.getElementById('relPopoverDynamicText');
  const relMetricAffinity = document.getElementById('relMetricAffinity');
  const relMetricTrust = document.getElementById('relMetricTrust');
  const relMetricStrain = document.getElementById('relMetricStrain');
  const relMetricMood = document.getElementById('relMetricMood');
  const relOverridePreset = document.getElementById('relOverridePreset');
  const relAffinitySlider = document.getElementById('relAffinitySlider');
  const relAffinitySliderBadge = document.getElementById('relAffinitySliderBadge');
  const relMoodSelect = document.getElementById('relMoodSelect');
  const btnResetStrain = document.getElementById('btnResetStrain');
  const btnApplyRelOverride = document.getElementById('btnApplyRelOverride');

  // Sidebar & Saved Chats View Elements
  const sidebarRecentList = document.getElementById('sidebar-recent-chats');
  const sidebarSessionCount = document.getElementById('sidebar-session-count');
  const savedChatsGrid = document.getElementById('saved-chats-grid');
  const continueRow = document.getElementById('continue-chatting-row');
  const continueSection = document.getElementById('continue-chatting-section');

  // Story Mode HUD, Slash Palette & Drawer Elements
  const storyHeaderOriginBadge = document.getElementById('storyHeaderOriginBadge');
  const storyHudBar = document.getElementById('storyHudBar');
  const storyHudLocation = document.getElementById('storyHudLocation');
  const storyHudTimeArc = document.getElementById('storyHudTimeArc');
  const storyHudCastList = document.getElementById('storyHudCastList');
  const storyHudMeter = document.getElementById('storyHudMeter');
  const storyHudMeterLabel = document.getElementById('storyHudMeterLabel');
  const storyHudMeterVal = document.getElementById('storyHudMeterVal');
  const storyNpcPopover = document.getElementById('storyNpcPopover');
  const storyNpcAvatar = document.getElementById('storyNpcAvatar');
  const storyNpcName = document.getElementById('storyNpcName');
  const storyNpcRole = document.getElementById('storyNpcRole');
  const storyNpcMetrics = document.getElementById('storyNpcMetrics');
  const storyNpcNote = document.getElementById('storyNpcNote');
  const btnCloseStoryNpcPopover = document.getElementById('btnCloseStoryNpcPopover');
  const storySlashPalette = document.getElementById('storySlashPalette');
  const autoPlayBtn = document.getElementById('autoPlayBtn');
  const storySlashHintBtn = document.getElementById('storySlashHintBtn');
  const btnOpenStoryInspector = document.getElementById('btnOpenStoryInspector');
  const btnOpenStoryLobby = document.getElementById('btnOpenStoryLobby');
  const tabStoryCast = document.getElementById('tabStoryCast');
  const tabStoryEvents = document.getElementById('tabStoryEvents');
  const tabStoryMemories = document.getElementById('tabStoryMemories');
  const storyDrawerCastPanel = document.getElementById('storyDrawerCastPanel');
  const storyDrawerEventsPanel = document.getElementById('storyDrawerEventsPanel');
  const storyDrawerMemoriesPanel = document.getElementById('storyDrawerMemoriesPanel');

  let autoSpeakTTS = false;
  let isSending = false;
  let lastNpcTriggerEl = null;
  let slashPaletteItems = [];
  let slashSelectedIdx = 0;
  const sessionModel = new ChatSessionModel({ client: api });

  function isStoryMode(session = appState.activeSession) {
    if (session?.mode === 'story') return true;
    if (session && !session.characterId && session.storyId) return true;
    return Boolean(appState.activeStory && !appState.activeCharacter);
  }

  function getActiveSubject() {
    return isStoryMode() ? appState.activeStory : appState.activeCharacter;
  }

  function closeStoryNpcPopover(restoreFocus = false) {
    if (storyNpcPopover && !storyNpcPopover.classList.contains('hidden')) {
      storyNpcPopover.classList.add('hidden');
    }
    storyHudCastList?.querySelectorAll('.story-cast-pill[aria-expanded="true"]').forEach(el => {
      el.setAttribute('aria-expanded', 'false');
    });
    if (restoreFocus && lastNpcTriggerEl && document.contains(lastNpcTriggerEl)) {
      lastNpcTriggerEl.focus();
    }
  }

  function closeSlashPalette(restoreFocus = false) {
    if (storySlashPalette && !storySlashPalette.classList.contains('hidden')) {
      storySlashPalette.classList.add('hidden');
      storySlashPalette.innerHTML = '';
    }
    slashPaletteItems = [];
    slashSelectedIdx = 0;
    if (restoreFocus && chatInput) {
      chatInput.focus();
    }
  }

  function setModeUI(mode) {
    const storyActive = mode === 'story';
    closeRelPopover();
    closeStoryNpcPopover(false);
    closeSlashPalette(false);

    if (storyActive && (document.getElementById('pane-lore')?.classList.contains('active') || document.getElementById('pane-memories')?.classList.contains('active'))) {
      switchDrawerPane('pane-menu', 'Profile');
    } else if (!storyActive && document.getElementById('pane-story')?.classList.contains('active')) {
      switchDrawerPane('pane-menu', 'Profile');
    }

    storyHudBar?.classList.toggle('hidden', !storyActive);
    storyHeaderOriginBadge?.classList.toggle('hidden', !storyActive);
    autoPlayBtn?.classList.toggle('hidden', !storyActive);
    storySlashHintBtn?.classList.toggle('hidden', !storyActive);
    btnOpenStoryInspector?.classList.toggle('hidden', !storyActive);
    btnOpenStoryLobby?.classList.toggle('hidden', !storyActive);

    chatRelationshipBar?.classList.toggle('hidden', storyActive);
    updateCmdBtn?.classList.toggle('hidden', storyActive);
    selectVoiceBtn?.classList.toggle('hidden', storyActive);
    btnOpenDossier?.classList.toggle('hidden', storyActive);
    memoryNotebookBtn?.classList.toggle('hidden', storyActive);
    addMemoryForm?.classList.toggle('hidden', storyActive);

    if (chatInput) {
      if (storyActive) {
        chatInput.setAttribute('aria-controls', 'storySlashPalette');
      } else {
        chatInput.removeAttribute('aria-controls');
      }
    }
  }

  /**
   * Locks or unlocks the chat composer controls while streaming.
   * @param {boolean} busy - true to lock, false to unlock
   * @param {boolean} showThinking - true to show subtle thinking spinner
   */
  function setComposerBusy(busy, showThinking = false) {
    if (sendBtn) sendBtn.disabled = busy;
    if (continueBtn) continueBtn.disabled = busy;
    if (autoPlayBtn) autoPlayBtn.disabled = busy;
    // For thinking state, optionally add an indicator to the composer or sendBtn
    if (busy && showThinking) {
      sendBtn?.classList.add('thinking');
    } else {
      sendBtn?.classList.remove('thinking');
    }
  }


  function queueVariantSync(sessionId, msgId, selectedVariantIndex) {
    sessionModel.queueVariantSync(sessionId, msgId, selectedVariantIndex);
  }

  if (btnBackToDiscover) {
    btnBackToDiscover.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(isStoryMode() ? 'stories' : 'discover');
    });
  }

  if (scrollWrap) {
    let scrollCheckTimer;
    scrollWrap.addEventListener('scroll', () => {
      if (scrollCheckTimer) return;
      scrollCheckTimer = setTimeout(() => {
        scrollCheckTimer = null;
        if (scrollWrap.scrollTop <= 120 && visibleMessageStartIndex > 0 && !isLoadingOlderHistory) {
          loadOlderMessages();
        }
      }, 80);
    }, { passive: true });
  }

  /**
   * Stop any active Fish Audio HTMLAudioElement or Browser Speech playback
   */
  let activeVoiceAudio = null;
  let activeVoiceBlobUrl = null;

  function setSpeakingIndicator(isActive) {
    const chatVisualizer = document.getElementById('chat-voice-visualizer');
    if (headerAvatar) headerAvatar.classList.toggle('speaking', Boolean(isActive));
    if (chatVisualizer) chatVisualizer.classList.toggle('active', Boolean(isActive));
  }

  function stopActiveVoicePlayback() {
    if (activeVoiceAudio) {
      try {
        activeVoiceAudio.pause();
      } catch {}
      activeVoiceAudio = null;
    }
    if (activeVoiceBlobUrl) {
      URL.revokeObjectURL(activeVoiceBlobUrl);
      activeVoiceBlobUrl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingIndicator(false);
  }

  /**
   * Speak dialogue aloud using Fish Audio S2.1 + Gemini 3.1 Emotional Japanese TTS
   * (with automatic Cloudflare R2 caching and Browser Web Speech fallback)
   */
  async function speakText(text, messageId = null, variantIndex = 0, sessionIdOverride = null) {
    stopActiveVoicePlayback();

    const sess = appState.activeSession;
    const char = appState.activeCharacter;
    const currentVoiceId =
      sess?.voiceIdOverride || sess?.voice_id_override || char?.voiceId || char?.voice_id || '';
    const targetSessionId = sessionIdOverride || sess?.id || '';

    if (currentVoiceId && targetSessionId && messageId) {
      try {
        setSpeakingIndicator(true);
        const audioBlob = await api.synthesizeMessageVoice({
          sessionId: targetSessionId,
          messageId,
          variantIndex: variantIndex ?? 0
        });
        const blobUrl = URL.createObjectURL(audioBlob);
        activeVoiceBlobUrl = blobUrl;
        const audio = new Audio(blobUrl);
        activeVoiceAudio = audio;

        const resetSpeakingState = () => {
          if (activeVoiceAudio === audio) {
            activeVoiceAudio = null;
          }
          if (activeVoiceBlobUrl === blobUrl) {
            URL.revokeObjectURL(blobUrl);
            activeVoiceBlobUrl = null;
          }
          setSpeakingIndicator(false);
        };

        audio.onended = resetSpeakingState;
        audio.onerror = resetSpeakingState;
        await audio.play();
        return;
      } catch (voiceErr) {
        console.warn('[Chat] Fish Audio synthesis fallback to browser speech:', voiceErr.message);
        setSpeakingIndicator(false);
      }
    }

    if (!('speechSynthesis' in window)) {
      showToast('Speech synthesis is not supported in this browser.');
      return;
    }

    const clean = sanitizeTextForSpeech(text);

    if (!clean) return;
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = 1.02;

    setSpeakingIndicator(true);
    const resetSpeakingState = () => setSpeakingIndicator(false);

    utterance.onend = resetSpeakingState;
    utterance.onerror = resetSpeakingState;

    window.speechSynthesis.speak(utterance);
  }

  if (selectVoiceBtn) {
    selectVoiceBtn.addEventListener('click', () => {
      const char = appState.activeCharacter;
      const sess = appState.activeSession;
      if (!char || !sess) return;

      const overrideId = sess.voiceIdOverride || sess.voice_id_override || '';
      const overrideName = sess.voiceNameOverride || sess.voice_name_override || '';
      const authorDefaultId = char.voiceId || char.voice_id || '';
      const authorDefaultName = char.voiceName || char.voice_name || '';
      const activeId = overrideId || authorDefaultId;
      const activeName = overrideName || authorDefaultName;

      openVoicePickerModal({
        selectedVoiceId: activeId,
        selectedVoiceName: activeName,
        authorDefaultVoiceId: authorDefaultId,
        authorDefaultVoiceName: authorDefaultName,
        characterName: char.name,
        hasOverride: Boolean(overrideId),
        title: `Choose Voice for ${char.name}`,
        subtitle: authorDefaultName
          ? `Author's Default: ${authorDefaultName} · Select custom voice for ${char.name}`
          : `Select custom voice for ${char.name} (author default: Browser Speech)`,
        onSelect: async ({ voiceId, voiceName }) => {
          try {
            const res = await api.updateSessionVoice(sess.id, {
              voiceIdOverride: voiceId,
              voiceNameOverride: voiceName
            });
            if (appState.activeSession?.id !== sess.id) return;
            appState.activeSession = res.session || {
              ...sess,
              voiceIdOverride: voiceId,
              voice_id_override: voiceId,
              voiceNameOverride: voiceName,
              voice_name_override: voiceName
            };
            renderChatHeader(appState.activeCharacter, appState.activeSession);
            showToast(
              voiceId
                ? `Voice for ${char.name} set to ${voiceName || voiceId}`
                : (authorDefaultName ? `Reverted to author default voice (${authorDefaultName})` : 'Reverted to browser speech')
            );
          } catch (err) {
            showToast('Failed to update session voice: ' + err.message);
          }
        }
      });
    });
  }

  if (ttsAutoBtn) {
    ttsAutoBtn.addEventListener('click', () => {
      autoSpeakTTS = !autoSpeakTTS;
      ttsAutoBtn.classList.toggle('active', autoSpeakTTS);
      ttsAutoBtn.innerHTML = autoSpeakTTS
        ? '<i class="ph-fill ph-speaker-high"></i>'
        : '<i class="ph-light ph-speaker-slash"></i>';
      ttsAutoBtn.title = autoSpeakTTS
        ? 'Narration: ON (Click to mute)'
        : 'Narration: OFF (Click to unmute)';
      if (!autoSpeakTTS) {
        stopActiveVoicePlayback();
      }
    });
  }

  if (aiProviderSelect) {
    aiProviderSelect.addEventListener('change', () => {
      if (!isAdminUser && aiProviderSelect.value === 'colab_glm') {
        aiProviderSelect.value = 'gemini';
      }
      if (appState.activeSession) {
        appState.activeSession.provider = aiProviderSelect.value;
      }
      sessionModel.setProvider(aiProviderSelect.value);
      syncGlmProviderUi();
    });
  }

  if (glmReasoningSelect) {
    glmReasoningSelect.addEventListener('change', () => {
      sessionModel.setReasoningLevel(glmReasoningSelect.value);
    });
  }

  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const drawerCloseBtn = document.getElementById('drawerCloseBtn');

  const closeRightDrawer = () => {
    if (rightDrawer?.contains(document.activeElement)) toggleDrawerBtn?.focus();
    if (rightDrawer) {
      rightDrawer.classList.add('collapsed');
      rightDrawer.classList.remove('open');
      rightDrawer.inert = true;
    }
    if (toggleDrawerBtn) {
      toggleDrawerBtn.classList.remove('active');
      toggleDrawerBtn.setAttribute('aria-expanded', 'false');
    }
    if (drawerBackdrop && (!chatHistoryDrawer || chatHistoryDrawer.classList.contains('hidden'))) {
      drawerBackdrop.classList.remove('active');
    }
  };

  const closeRelPopover = () => {
    if (chatRelationshipPopover) {
      chatRelationshipPopover.classList.add('hidden');
    }
    if (chatRelationshipBar) {
      chatRelationshipBar.setAttribute('aria-expanded', 'false');
    }
  };

  const switchDrawerPane = (paneId, title = 'Profile') => {
    document.querySelectorAll('.drawer-pane').forEach(p => p.classList.remove('active'));
    const target = document.getElementById(paneId);
    if (target) target.classList.add('active');

    if (paneId === 'pane-menu') {
      if (drawerBackBtn) drawerBackBtn.classList.add('hidden');
      if (drawerHeaderTitle) drawerHeaderTitle.textContent = 'Profile';
    } else {
      if (drawerBackBtn) drawerBackBtn.classList.remove('hidden');
      if (drawerHeaderTitle) drawerHeaderTitle.textContent = title;
    }
  };

  const openRightDrawer = () => {
    closeHistoryDrawer();
    closeRelPopover();
    if (rightDrawer) {
      rightDrawer.classList.remove('collapsed');
      rightDrawer.classList.add('open');
      rightDrawer.inert = false;
      switchDrawerPane('pane-menu', 'Profile');
    }
    if (toggleDrawerBtn) {
      toggleDrawerBtn.classList.add('active');
      toggleDrawerBtn.setAttribute('aria-expanded', 'true');
    }
    if (drawerBackdrop && window.innerWidth <= 768) drawerBackdrop.classList.add('active');
    drawerCloseBtn?.focus();
  };

  const closeHistoryDrawer = () => {
    if (chatHistoryDrawer?.contains(document.activeElement)) toggleDrawerBtn?.focus();
    if (chatHistoryDrawer) {
      chatHistoryDrawer.classList.add('hidden');
      chatHistoryDrawer.inert = true;
    }
    if (btnChatHistory) {
      btnChatHistory.classList.remove('active');
    }
    if (drawerBackdrop && (!rightDrawer || rightDrawer.classList.contains('collapsed'))) {
      drawerBackdrop.classList.remove('active');
    }
  };

  const openHistoryDrawer = async () => {
    closeRightDrawer();
    closeRelPopover();
    if (chatHistoryDrawer) {
      chatHistoryDrawer.classList.remove('hidden');
      chatHistoryDrawer.inert = false;
      btnCloseHistoryDrawer?.focus();
    }
    if (btnChatHistory) {
      btnChatHistory.classList.add('active');
    }
    if (drawerBackdrop && window.innerWidth <= 768) {
      drawerBackdrop.classList.add('active');
    }
    await renderCharacterHistory();
  };

  const toggleHistoryDrawer = async (forceState) => {
    const isCurrentlyOpen = chatHistoryDrawer && !chatHistoryDrawer.classList.contains('hidden');
    const shouldOpen = typeof forceState === 'boolean' ? forceState : !isCurrentlyOpen;
    if (shouldOpen) {
      await openHistoryDrawer();
    } else {
      closeHistoryDrawer();
    }
  };

  if (toggleDrawerBtn && rightDrawer) {
    toggleDrawerBtn.addEventListener('click', () => {
      const isCurrentlyOpen = rightDrawer.classList.contains('open') || (!rightDrawer.classList.contains('collapsed') && window.innerWidth > 768);
      if (isCurrentlyOpen) {
        closeRightDrawer();
      } else {
        openRightDrawer();
      }
    });
  }

  if (drawerBackBtn) {
    drawerBackBtn.addEventListener('click', () => {
      switchDrawerPane('pane-menu', 'Profile');
    });
  }

  if (btnOpenDossier) {
    btnOpenDossier.addEventListener('click', () => {
      switchDrawerPane('pane-lore', 'Tùy chỉnh & Dossier');
    });
  }

  if (btnOpenStoryInspector) {
    btnOpenStoryInspector.addEventListener('click', () => {
      switchDrawerPane('pane-story', 'Story World & Cast');
    });
  }

  const switchStoryDrawerTab = (tabName) => {
    const tabs = [
      { btn: tabStoryCast, panel: storyDrawerCastPanel, key: 'cast' },
      { btn: tabStoryEvents, panel: storyDrawerEventsPanel, key: 'events' },
      { btn: tabStoryMemories, panel: storyDrawerMemoriesPanel, key: 'memories' }
    ];
    for (const t of tabs) {
      const active = t.key === tabName;
      t.btn?.setAttribute('aria-selected', String(active));
      t.panel?.classList.toggle('hidden', !active);
    }
  };

  tabStoryCast?.addEventListener('click', () => switchStoryDrawerTab('cast'));
  tabStoryEvents?.addEventListener('click', () => switchStoryDrawerTab('events'));
  tabStoryMemories?.addEventListener('click', () => switchStoryDrawerTab('memories'));

  if (btnCloseStoryNpcPopover) {
    btnCloseStoryNpcPopover.addEventListener('click', () => closeStoryNpcPopover(true));
  }

  if (storyHudMeter) {
    storyHudMeter.addEventListener('click', () => {
      if (!isStoryMode()) return;
      openRightDrawer();
      switchDrawerPane('pane-story', 'Story World & Cast');
      switchStoryDrawerTab('events');
    });
  }

  if (memoryNotebookBtn && rightDrawer) {
    memoryNotebookBtn.addEventListener('click', () => {
      openRightDrawer();
      switchDrawerPane('pane-memories', 'Đã ghim & Ký ức');
    });
  }

  if (btnChatHistory) {
    btnChatHistory.addEventListener('click', () => {
      toggleHistoryDrawer();
    });
  }

  if (btnCloseHistoryDrawer) {
    btnCloseHistoryDrawer.addEventListener('click', () => {
      closeHistoryDrawer();
    });
  }

  if (btnHistoryNewThread) {
    btnHistoryNewThread.addEventListener('click', () => {
      if (newSessionBtn) newSessionBtn.click();
    });
  }

  if (drawerCloseBtn) {
    drawerCloseBtn.addEventListener('click', closeRightDrawer);
  }

  if (drawerBackdrop) {
    drawerBackdrop.addEventListener('click', () => {
      closeRightDrawer();
      closeHistoryDrawer();
    });
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      if (storySlashPalette && !storySlashPalette.classList.contains('hidden')) {
        event.preventDefault();
        closeSlashPalette(true);
        return;
      }
      if (storyNpcPopover && !storyNpcPopover.classList.contains('hidden')) {
        event.preventDefault();
        closeStoryNpcPopover(true);
        return;
      }
      if (chatRelationshipPopover && !chatRelationshipPopover.classList.contains('hidden')) {
        event.preventDefault();
        closeRelPopover();
        chatRelationshipBar?.focus();
        return;
      }
    }

    const drawer = chatHistoryDrawer && !chatHistoryDrawer.classList.contains('hidden')
      ? chatHistoryDrawer
      : rightDrawer?.classList.contains('open') ? rightDrawer : null;
    if (!drawer || event.defaultPrevented || document.querySelector('.voice-picker-overlay.active')) return;

    if (event.key === 'Escape' && drawer.contains(document.activeElement)) {
      if (drawer === chatHistoryDrawer) closeHistoryDrawer();
      else closeRightDrawer();
    }

    if (event.key !== 'Tab' || window.innerWidth > 768 || !drawerBackdrop?.classList.contains('active')) return;
    const controls = [...drawer.querySelectorAll('button, a[href], select, textarea, input')]
      .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first) return;
    if (!drawer.contains(document.activeElement) ||
      (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });

  // Initial state: start collapsed across all screen sizes (dossier only appears when clicked)
  if (rightDrawer) {
    rightDrawer.classList.add('collapsed');
    rightDrawer.classList.remove('open');
  }
  if (toggleDrawerBtn) {
    toggleDrawerBtn.classList.remove('active');
  }

  const STAGE_ICONS = {
    'Hatred / Nemesis': '<i class="ph-bold ph-skull"></i>',
    'Hostile / Bitter': '<i class="ph-bold ph-sword"></i>',
    'Scared / Intimidated': '<i class="ph-bold ph-warning-circle"></i>',
    'Submissive / Dependent': '<i class="ph-bold ph-lock-key"></i>',
    'Cold / Guarded': '<i class="ph-bold ph-shield"></i>',
    'Stranger / Neutral': '<i class="ph-bold ph-user"></i>',
    'Acquaintance / Comrade': '<i class="ph-bold ph-handshake"></i>',
    'Close Friend / Confidant': '<i class="ph-bold ph-users-three"></i>',
    'Crush / Infatuated': '<i class="ph-fill ph-heart"></i>',
    'Deep Love / Devoted': '<i class="ph-fill ph-heart"></i>',
    'Obsessed / Possessive': '<i class="ph-fill ph-flame"></i>'
  };

  /**
   * Render Relationship Bar Pill & Director Popover
   */
  function renderRelationshipBar(session, character) {
    if (!chatRelationshipBar) return;

    const char = character || appState.activeCharacter;
    const sess = session || appState.activeSession;

    const affinity = Number(sess?.affinity ?? char?.initial_affinity ?? 0);
    const trust = Number(sess?.trust ?? sess?.affinity ?? char?.initial_affinity ?? 0);
    const strain = Number(sess?.strain ?? 0);
    const stage = normalizeRelationshipStage(sess?.relationshipStage || char?.initial_relationship_stage || 'Stranger / Neutral');
    const mood = sess?.relationshipMood || 'Calm';
    const dynamic = char?.relationship_dynamic || '';

    const percent = Math.min(100, Math.max(0, Math.round(((affinity + 100) / 200) * 100)));

    if (chatRelStageIcon) {
      chatRelStageIcon.innerHTML = STAGE_ICONS[stage] || '<i class="ph-bold ph-heart"></i>';
    }
    if (chatRelStageLabel) {
      chatRelStageLabel.textContent = stage;
    }
    if (chatRelScoreBadge) {
      chatRelScoreBadge.textContent = (affinity > 0 ? '+' : '') + affinity;
    }
    if (chatRelMoodPill) {
      chatRelMoodPill.textContent = mood;
    }
    if (!isStoryMode(sess) && char) {
      const exprAvatar = resolveCharacterExpressionAvatar(char, mood) ||
        `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(char.name || 'Character')}`;
      if (headerAvatar && headerAvatar.src !== exprAvatar) headerAvatar.src = exprAvatar;
      if (drawerCharAvatar && drawerCharAvatar.src !== exprAvatar) drawerCharAvatar.src = exprAvatar;
    }
    if (chatRelProgressFill) {
      chatRelProgressFill.style.width = `${Math.abs(percent-50)}%`;
      chatRelProgressFill.style.marginLeft = `${Math.min(percent,50)}%`;
      chatRelProgressFill.style.background = affinity < 0 ? '#fb7185' : '#34d399';
      const track = chatRelProgressFill.parentElement;
      track.removeAttribute('aria-hidden');
      track.setAttribute('role','meter');
      track.setAttribute('aria-label', 'Closeness: hostile -100, neutral 0, close +100');
      track.setAttribute('aria-valuemin','-100'); track.setAttribute('aria-valuemax','100'); track.setAttribute('aria-valuenow',String(affinity));
      track.style.backgroundImage = 'linear-gradient(to right, transparent 49.5%, #aaa 49.5%, #aaa 50.5%, transparent 50.5%)';
      let explanation = document.getElementById('relationship-change-reason');
      if (!explanation && chatRelationshipPopover) { explanation=document.createElement('p'); explanation.id='relationship-change-reason'; explanation.style.cssText='padding: 10px 14px; font-size: 11px; line-height: 1.5; color: var(--text-secondary);'; chatRelationshipPopover.appendChild(explanation); }
      const detail = `Trust ${trust} · Strain ${strain} · ${sess?.narrativeState?.lastChange || 'No verified relationship change.'}`;
      chatRelationshipBar.title = detail;
      if (explanation) explanation.textContent = `Closeness: hostile −100 / neutral 0 / close +100. ${detail}`;
    }

    if (relMetricAffinity) relMetricAffinity.textContent = (affinity > 0 ? '+' : '') + affinity;
    if (relMetricTrust) relMetricTrust.textContent = (trust > 0 ? '+' : '') + trust;
    if (relMetricStrain) relMetricStrain.textContent = String(strain);
    if (relMetricMood) relMetricMood.textContent = mood;

    if (relAffinitySlider) {
      relAffinitySlider.value = affinity;
    }
    if (relAffinitySliderBadge) {
      relAffinitySliderBadge.textContent = (affinity > 0 ? '+' : '') + affinity;
    }
    if (relMoodSelect) {
      if (relMoodSelect.dataset.canonical !== 'true') {
        relMoodSelect.replaceChildren(...RELATIONSHIP_MOODS.map(m=>{const option=document.createElement('option');option.value=m;option.textContent=m;return option;}));
        relMoodSelect.dataset.canonical='true';
      }
      relMoodSelect.value = mood;
    }

    if (relPopoverDynamicBanner && relPopoverDynamicText) {
      if (dynamic && dynamic.trim()) {
        relPopoverDynamicBanner.style.display = 'flex';
        relPopoverDynamicText.textContent = dynamic.trim();
      } else {
        relPopoverDynamicBanner.style.display = 'none';
      }
    }
  }

  if (chatRelationshipBar) {
    chatRelationshipBar.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = chatRelationshipPopover?.classList.contains('hidden');
      if (isHidden) {
        closeRightDrawer();
        closeHistoryDrawer();
        chatRelationshipPopover?.classList.remove('hidden');
        chatRelationshipBar.setAttribute('aria-expanded', 'true');
        renderRelationshipBar(appState.activeSession, appState.activeCharacter);
      } else {
        closeRelPopover();
      }
    });
  }

  if (btnCloseRelPopover) {
    btnCloseRelPopover.addEventListener('click', closeRelPopover);
  }

  document.addEventListener('click', (e) => {
    if (chatRelationshipPopover && !chatRelationshipPopover.classList.contains('hidden')) {
      if (!chatRelationshipPopover.contains(e.target) && !chatRelationshipBar?.contains(e.target)) {
        closeRelPopover();
      }
    }
    if (storyNpcPopover && !storyNpcPopover.classList.contains('hidden')) {
      if (!storyNpcPopover.contains(e.target) && !storyHudCastList?.contains(e.target)) {
        closeStoryNpcPopover(false);
      }
    }
    if (storySlashPalette && !storySlashPalette.classList.contains('hidden')) {
      if (!storySlashPalette.contains(e.target) && e.target !== chatInput && !storySlashHintBtn?.contains(e.target)) {
        closeSlashPalette(false);
      }
    }
  });

  if (relAffinitySlider && relAffinitySliderBadge) {
    relAffinitySlider.addEventListener('input', () => {
      const val = parseInt(relAffinitySlider.value, 10) || 0;
      if (relOverridePreset) relOverridePreset.value = '';
      relAffinitySliderBadge.textContent = (val > 0 ? '+' : '') + val;
    });
  }

  if (relOverridePreset) {
    relOverridePreset.addEventListener('change', () => {
      const preset = RELATIONSHIP_PRESETS.find(p => p.key === relOverridePreset.value);
      if (preset) {
        if (relAffinitySlider) {
          relAffinitySlider.value = preset.affinity;
          if (relAffinitySliderBadge) {
            relAffinitySliderBadge.textContent = (preset.affinity > 0 ? '+' : '') + preset.affinity;
          }
        }
        if (relMoodSelect) {
          relMoodSelect.value = preset.defaultMood;
        }
      }
    });
  }

  let lastDirectorOverrideTime = 0;

  if (btnResetStrain) {
    btnResetStrain.addEventListener('click', async () => {
      const sessionId = appState.activeSession?.id;
      if (!sessionId) return;
      try {
        lastDirectorOverrideTime = Date.now();
        const updated = await api.updateSessionRelationship(sessionId, {
          strain: 0,
          relationshipMood: 'Calm'
        });
        if (appState.activeSession?.id !== sessionId) return;
        if (updated && updated.session) {
          appState.activeSession = { ...appState.activeSession, ...updated.session };
        } else if (updated && updated.relationship) {
          Object.assign(appState.activeSession, updated.relationship);
        }
        renderRelationshipBar(appState.activeSession, appState.activeCharacter);
        showToast('Conflict strain reset to 0. Scene restored to calm.');
      } catch (err) {
        showToast('Error resetting strain: ' + err.message);
      }
    });
  }

  if (btnApplyRelOverride) {
    btnApplyRelOverride.addEventListener('click', async () => {
      const sessionId = appState.activeSession?.id;
      if (!sessionId) return;
      try {
        lastDirectorOverrideTime = Date.now();
        const affinityVal = parseInt(relAffinitySlider?.value ?? 0, 10);
        const moodVal = relMoodSelect?.value || 'Calm';
        const presetKey = relOverridePreset?.value;
        const matchedPreset = RELATIONSHIP_PRESETS.find(p => p.key === presetKey);
        const stageVal = matchedPreset?.stage;

        const payload = {
          affinity: affinityVal,
          relationshipMood: moodVal
        };
        if (stageVal) {
          payload.relationshipStage = stageVal;
          payload.trust = matchedPreset?.trust ?? affinityVal;
        }

        const updated = await api.updateSessionRelationship(sessionId, payload);
        if (appState.activeSession?.id !== sessionId) return;
        if (updated && updated.session) {
          appState.activeSession = { ...appState.activeSession, ...updated.session };
        } else if (updated && updated.relationship) {
          Object.assign(appState.activeSession, updated.relationship);
        }
        renderRelationshipBar(appState.activeSession, appState.activeCharacter);
        closeRelPopover();
        showToast('Relationship dynamic updated.');
      } catch (err) {
        showToast('Error updating relationship: ' + err.message);
      }
    });
  }

  let inflightSessionsPromise = null;
  let lastSessionsFetchTime = 0;
  const SESSIONS_CACHE_TTL = 3000; // 3 seconds TTL

  /**
   * Load all chat sessions for sidebar & Saved Chats view (cached & deduplicated)
   */
  async function loadAllSessions(force = false) {
    if (!force && appState.sessions && (Date.now() - lastSessionsFetchTime < SESSIONS_CACHE_TTL)) {
      renderSidebarRecentChats(appState.sessions);
      return appState.sessions;
    }

    if (inflightSessionsPromise) {
      return inflightSessionsPromise;
    }

    inflightSessionsPromise = (async () => {
      try {
        const sessions = await api.getChatSessions();
        appState.sessions = sessions;
        lastSessionsFetchTime = Date.now();
        if (sidebarSessionCount) {
          sidebarSessionCount.textContent = String(deduplicateSessionsByCharacter(sessions).length);
        }
        renderSidebarRecentChats(sessions);
        return sessions;
      } catch (err) {
        console.error('Failed to load chat sessions:', err);
      } finally {
        inflightSessionsPromise = null;
      }
    })();

    return inflightSessionsPromise;
  }

  /**
   * Optimistically update the sidebar and saved chats view in-memory without a network roundtrip
   */
  function updateLocalSessionPreview(sessionId, lastMsgContent) {
    if (!Array.isArray(appState.sessions)) return;
    const idx = appState.sessions.findIndex(s => s.id === sessionId);
    if (idx !== -1) {
      const target = appState.sessions[idx];
      target.lastMessage = lastMsgContent;
      target.updatedAt = new Date().toISOString();
      target.messageCount = (target.messageCount || 0) + 1;
      appState.sessions.splice(idx, 1);
      appState.sessions.unshift(target);
      renderSidebarRecentChats(appState.sessions);
    }
  }

  function renderSidebarRecentChats(sessions) {
    if (!sidebarRecentList) return;
    const dedupedSessions = deduplicateSessionsByCharacter(sessions);
    if (!dedupedSessions || dedupedSessions.length === 0) {
      sidebarRecentList.innerHTML = `
        <div class="sidebar-empty-threads" style="padding: 16px 14px; font-size: 0.8rem; color: var(--text-muted); line-height: 1.4; border: 1px dashed var(--border-subtle); border-radius: var(--radius-sm); margin: 6px 0;">
          No active storylines yet.<br>Select any character to begin your fresh story!
        </div>
      `;
      if (sidebarSessionCount) sidebarSessionCount.textContent = '0';
      return;
    }

    if (sidebarSessionCount) {
      sidebarSessionCount.textContent = String(dedupedSessions.length);
    }

    sidebarRecentList.innerHTML = dedupedSessions.slice(0, 10).map(s => {
      const isStory = s.mode === 'story' || (!s.characterId && Boolean(s.storyId));
      const isActive = isStory
        ? Boolean(appState.activeStory?.id && appState.activeStory.id === s.storyId)
        : Boolean(appState.activeCharacter?.id && appState.activeCharacter.id === s.characterId);
      const displayName = isStory ? (s.storyTitle || s.title || 'Story') : (s.characterName || s.title || 'Character');
      const avatarSrc = isStory
        ? safeImageUrl(s.storyCoverImage, '/favicon.svg')
        : (s.characterAvatar || '');
      return `
      <div class="recent-chat-item ${isActive ? 'active' : ''}" data-open-session="${escapeHtml(s.id)}" data-session-mode="${isStory ? 'story' : 'character'}" data-session-char="${escapeHtml(s.characterId || '')}" data-session-story="${escapeHtml(s.storyId || '')}">
        <span class="recent-chat-avatar-wrap">
          <img class="recent-chat-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" onerror="this.src='https://api.dicebear.com/9.x/adventurer/svg?seed=Fallback'" />
        </span>
        <div class="recent-chat-meta">
          <div class="recent-chat-name">${escapeHtml(displayName)}${isStory ? ' <span class="recent-chat-badge">Story</span>' : ''}</div>
          <div class="recent-chat-preview">${escapeHtml((s.lastMessage || '').replace(/\*/g, '').slice(0, 48))}</div>
        </div>
      </div>
    `;
    }).join('');

    sidebarRecentList.querySelectorAll('[data-open-session]').forEach(el => {
      el.addEventListener('click', () => {
        if (el.dataset.sessionMode === 'story' && el.dataset.sessionStory) {
          openChatWithStory(el.dataset.sessionStory, el.dataset.openSession);
        } else {
          openChatWithCharacter(el.dataset.sessionChar, el.dataset.openSession);
        }
      });
    });
  }

  /**
   * Render saved conversation threads for the active character or story in the History Drawer
   */
  let historyRequest = 0;

  async function renderCharacterHistory() {
    if (!chatHistoryList) return;

    if (isStoryMode()) {
      const story = appState.activeStory;
      if (!story) return;
      const request = ++historyRequest;
      const isCurrent = () => request === historyRequest && appState.activeStory?.id === story.id;
      try {
        chatHistoryList.innerHTML = `
          <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 0.8rem;">
            Loading story playthroughs...
          </div>
        `;
        let storySessions = [];
        try {
          const allSessions = await api.getChatSessions();
          storySessions = (Array.isArray(allSessions) ? allSessions : []).filter(
            s => (s.mode === 'story' || (!s.characterId && Boolean(s.storyId))) && s.storyId === story.id
          );
        } catch {
          storySessions = Array.isArray(appState.sessions)
            ? appState.sessions.filter(s => s.storyId === story.id)
            : [];
        }
        if (!isCurrent()) return;
        if (!storySessions.length) {
          chatHistoryList.innerHTML = `
            <div style="padding: 32px 16px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
              No playthroughs found for ${escapeHtml(story.title)}.
            </div>
          `;
          return;
        }
        storySessions.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
        const currentSessionId = appState.activeSession?.id;
        const currentSession = storySessions.find(s => s.id === currentSessionId);
        const otherSessions = storySessions.filter(s => s.id !== currentSessionId);
        const renderStoryItem = (s, isCurr = false) => {
          const timeStr = formatRelativeTime(s.updatedAt);
          const snippet = (s.lastMessage || '').replace(/\*/g, '').trim() || 'No messages yet';
          return `
            <div class="history-thread-item ${isCurr ? 'is-current' : ''}" data-history-session="${escapeHtml(s.id)}">
              ${isCurr ? '<span class="history-current-label">Current playthrough</span>' : ''}
              <div class="history-thread-meta">
                <span class="history-thread-time">${escapeHtml(timeStr)}</span>
                <button class="history-thread-del" data-del-history-session="${escapeHtml(s.id)}" type="button" title="Delete Playthrough" aria-label="Delete Playthrough">
                  <i class="ph-light ph-trash"></i>
                </button>
              </div>
              <button type="button" class="history-thread-snippet atlas-history-open">${escapeHtml(snippet)}</button>
            </div>
          `;
        };
        let html = '';
        if (currentSession) html += renderStoryItem(currentSession, true);
        for (const s of otherSessions) html += renderStoryItem(s, false);
        chatHistoryList.innerHTML = html;

        chatHistoryList.querySelectorAll('.history-thread-item').forEach(item => {
          item.addEventListener('click', (e) => {
            if (e.target.closest('.history-thread-del')) return;
            const targetSessionId = item.dataset.historySession;
            if (targetSessionId && targetSessionId !== appState.activeSession?.id) {
              openChatWithStory(story.id, targetSessionId);
            }
          });
        });

        chatHistoryList.querySelectorAll('[data-del-history-session]').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const targetId = btn.dataset.delHistorySession;
            if (!targetId) return;
            if (!confirm('Are you sure you want to delete this playthrough?')) return;
            try {
              await api.deleteChatSession(targetId);
              clearActiveSessionForStory(story.id, targetId);
              showToast('Playthrough deleted.');
              if (Array.isArray(appState.sessions)) {
                appState.sessions = appState.sessions.filter(s => s.id !== targetId);
              }
              if (appState.activeSession?.id === targetId) {
                const remaining = otherSessions.filter(s => s.id !== targetId);
                if (remaining.length > 0) {
                  await openChatWithStory(story.id, remaining[0].id);
                } else {
                  window.location.href = `/story?id=${encodeURIComponent(story.id)}`;
                }
              } else {
                await renderCharacterHistory();
                await loadAllSessions(true);
              }
            } catch (err) {
              showToast(err.message || 'Failed to delete playthrough');
            }
          });
        });
      } catch (err) {
        if (!isCurrent()) return;
        chatHistoryList.innerHTML = `
          <div style="padding: 24px; text-align: center; color: var(--error); font-size: 0.8rem;">
            Failed to load history: ${escapeHtml(err.message)}
          </div>
        `;
      }
      return;
    }

    if (!appState.activeCharacter) return;
    const character = appState.activeCharacter;
    const request = ++historyRequest;
    const isCurrent = () => request === historyRequest && appState.activeCharacter?.id === character.id;
    try {
      chatHistoryList.innerHTML = `
        <div style="padding: 24px; text-align: center; color: var(--text-muted); font-size: 0.8rem;">
          Loading conversation history...
        </div>
      `;

      let charSessions = [];
      try {
        charSessions = await api.getChatSessions(character.id);
      } catch {
        charSessions = Array.isArray(appState.sessions)
          ? appState.sessions.filter(s => s.characterId === character.id)
          : [];
      }

      if (!isCurrent()) return;
      if (!charSessions || charSessions.length === 0) {
        chatHistoryList.innerHTML = `
          <div style="padding: 32px 16px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
            No chats found for ${escapeHtml(character.name)}.
          </div>
        `;
        return;
      }

      charSessions.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

      const currentSessionId = appState.activeSession?.id;
      const currentSession = charSessions.find(s => s.id === currentSessionId);
      const otherSessions = charSessions.filter(s => s.id !== currentSessionId);

      const renderItem = (s, isCurrent = false) => {
        const timeStr = formatRelativeTime(s.updatedAt);
        const snippet = (s.lastMessage || '').replace(/\*/g, '').trim() || 'No messages yet';
        return `
          <div class="history-thread-item ${isCurrent ? 'is-current' : ''}" data-history-session="${escapeHtml(s.id)}">
            ${isCurrent ? '<span class="history-current-label">Current conversation</span>' : ''}
            <div class="history-thread-meta">
              <span class="history-thread-time">${escapeHtml(timeStr)}</span>
              <button class="history-thread-del" data-del-history-session="${escapeHtml(s.id)}" type="button" title="Delete Chat" aria-label="Delete Chat">
                <i class="ph-light ph-trash"></i>
              </button>
            </div>
            <button type="button" class="history-thread-snippet atlas-history-open">${escapeHtml(snippet)}</button>
          </div>
        `;
      };

      let html = '';
      if (currentSession) {
        html += renderItem(currentSession, true);
      }
      for (const s of otherSessions) {
        html += renderItem(s, false);
      }
      chatHistoryList.innerHTML = html;

      chatHistoryList.querySelectorAll('.history-thread-item').forEach(item => {
        item.addEventListener('click', (e) => {
          if (e.target.closest('.history-thread-del')) return;
          const targetSessionId = item.dataset.historySession;
          if (targetSessionId && targetSessionId !== appState.activeSession?.id) {
            openChatWithCharacter(appState.activeCharacter.id, targetSessionId);
          }
        });
      });

      chatHistoryList.querySelectorAll('[data-del-history-session]').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const targetId = btn.dataset.delHistorySession;
          if (!targetId) return;
          if (!confirm('Are you sure you want to delete this chat?')) return;
          try {
            await api.deleteChatSession(targetId);
            clearActiveSessionForCharacter(appState.activeCharacter?.id, targetId);
            showToast('Chat deleted.');

            if (Array.isArray(appState.sessions)) {
              appState.sessions = appState.sessions.filter(s => s.id !== targetId);
            }

            if (appState.activeSession?.id === targetId) {
              const remaining = otherSessions.filter(s => s.id !== targetId);
              if (remaining.length > 0) {
                await openChatWithCharacter(appState.activeCharacter.id, remaining[0].id);
              } else {
                if (newSessionBtn) newSessionBtn.click();
              }
            } else {
              await renderCharacterHistory();
              await loadAllSessions(true);
            }
          } catch (err) {
            showToast(err.message || 'Failed to delete chat');
          }
        });
      });
    } catch (err) {
      if (!isCurrent()) return;
      console.error('Failed to render character history:', err);
      chatHistoryList.innerHTML = `
        <div style="padding: 24px; text-align: center; color: var(--error); font-size: 0.8rem;">
          Failed to load history: ${escapeHtml(err.message)}
        </div>
      `;
    }
  }

  /**
   * Open the Chat Room for a specific Character and optional Session ID
   */
  let chatRequest = 0;
  let creatingSession = false;

  async function openChatWithCharacter(characterId, sessionId = null, startFresh = false) {
    if (creatingSession) return;
    if (isSending) {
      showToast('Wait for the current reply before switching chats.');
      return;
    }
    const request = ++chatRequest;
    if (startFresh) creatingSession = true;
    stopActiveVoicePlayback();
    const previousSession = appState.activeSession;
    const composer = chatInput?.closest('.chat-composer-wrap');
    composer?.querySelector('.atlas-chat-action-error')?.remove();
    const controls = [chatInput, sendBtn, continueBtn, autoPlayBtn, newSessionBtn, btnHistoryNewThread].filter(Boolean);
    controls.forEach(control => { control.disabled = true; });
    if (!previousSession) renderChatSkeleton();
    streamInner?.setAttribute('aria-busy', 'true');
    try {
      const [character, charSessions] = await Promise.all([
        startFresh ? appState.activeCharacter : api.getCharacter(characterId),
        sessionId || startFresh ? Promise.resolve([]) : api.getChatSessions(characterId)
      ]);

      const savedId = getActiveSessionForCharacter(character.id);
      const targetId = sessionId || charSessions.find(s => s.id === savedId)?.id || charSessions[0]?.id;
      if (request !== chatRequest) return;
      const session = targetId
        ? await api.getChatSession(targetId)
        : await api.createChatSession({
            characterId: character.id,
            personaId: (startFresh && chatPersonaSelect?.value) || appState.activePersona?.id || 'persona_default',
            provider: aiProviderSelect?.value || 'gemini',
            ...(startFresh ? { title: `Storyline ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` } : {})
          });

      if (request !== chatRequest) return;
      if (session.characterId !== character.id) throw new Error('This chat belongs to another character.');
      appState.activeStory = null;
      appState.activeCharacter = character;
      appState.activeSession = session;
      sessionModel.setStory(null);
      sessionModel.setCharacter(character);
      sessionModel.setSession(session);
      setModeUI('character');
      if (chatPersonaSelect) {
        const persona = appState.personas?.find(p => p.id === session?.personaId)
          || appState.personas?.find(p => p.isDefault)
          || appState.personas?.[0];
        if (persona) {
          appState.activePersona = persona;
          chatPersonaSelect.value = persona.id;
          initCustomSelects(chatPersonaSelect.closest('.select-wrap') || document);
        }
      }
      setActiveSessionForCharacter(character.id, session.id);

      const url = `/chat?id=${encodeURIComponent(character.id)}${session?.id ? `&session=${encodeURIComponent(session.id)}` : ''}`;
      if (window.location.pathname + window.location.search !== url) {
        window.history.replaceState({ view: 'chat', characterId: character.id, sessionId: session?.id }, '', url);
      }

      navigateTo('chat', false);
      renderChatHeader(character, session);
      renderChatStream(character, session);
      renderRelationshipBar(session, character);
      await Promise.all([
        refreshRightDrawer(character, session),
        loadAllSessions(startFresh)
      ]);

      if (request !== chatRequest) return;
      if (startFresh) showToast('Started a fresh chat.');
      if (chatHistoryDrawer && !chatHistoryDrawer.classList.contains('hidden')) {
        renderCharacterHistory().catch(() => {});
      }
    } catch (error) {
      if (request !== chatRequest) return;
      const notice = document.createElement('div');
      notice.className = previousSession ? 'atlas-chat-action-error' : 'atlas-chat-state';
      notice.setAttribute('role', 'alert');
      notice.innerHTML = `<h2>Could not open chat</h2>
        <p>${escapeHtml(error.message || 'Check your connection and try again.')}</p>
        <button type="button" class="btn-secondary">Try again</button>
        ${previousSession ? '' : '<a href="/chats" class="btn-secondary">Saved chats</a>'}`;
      if (previousSession && composer) composer.prepend(notice);
      else streamInner?.replaceChildren(notice);
      notice.querySelector('button').addEventListener('click', () => {
        openChatWithCharacter(characterId, sessionId, startFresh);
      });
    } finally {
      if (startFresh) creatingSession = false;
      if (request === chatRequest) {
        streamInner?.removeAttribute('aria-busy');
        controls.forEach(control => { control.disabled = !appState.activeSession; });
      }
    }
  }

  async function openChatWithStory(storyId, sessionId = null, startFresh = false, preloadedSession = null) {
    if (creatingSession) return;
    if (isSending) {
      showToast('Wait for the current reply before switching stories.');
      return;
    }
    const request = ++chatRequest;
    if (startFresh) creatingSession = true;
    stopActiveVoicePlayback();
    const previousSession = appState.activeSession;
    const composer = chatInput?.closest('.chat-composer-wrap');
    composer?.querySelector('.atlas-chat-action-error')?.remove();
    const controls = [chatInput, sendBtn, continueBtn, autoPlayBtn, newSessionBtn, btnHistoryNewThread].filter(Boolean);
    controls.forEach(control => { control.disabled = true; });
    if (!previousSession) renderChatSkeleton();
    streamInner?.setAttribute('aria-busy', 'true');
    try {
      const [storyRes, allSessions] = await Promise.all([
        startFresh && appState.activeStory?.id === storyId ? Promise.resolve(appState.activeStory) : api.getStory(storyId),
        preloadedSession || sessionId || startFresh ? Promise.resolve([]) : api.getChatSessions()
      ]);
      const story = storyRes?.story || storyRes;
      if (!story?.id) throw new Error('Story could not be loaded.');
      if (request !== chatRequest) return;

      let session = preloadedSession || null;
      if (!session) {
        if (sessionId) {
          session = await api.getChatSession(sessionId);
        } else if (!startFresh) {
          const storySessions = (Array.isArray(allSessions) ? allSessions : []).filter(
            s => (s.mode === 'story' || (!s.characterId && Boolean(s.storyId))) && s.storyId === story.id
          );
          const savedId = getActiveSessionForStory(story.id);
          const targetId = storySessions.find(s => s.id === savedId)?.id || storySessions[0]?.id;
          if (!targetId) {
            window.location.href = `/story?id=${encodeURIComponent(story.id)}`;
            return;
          }
          session = await api.getChatSession(targetId);
        } else {
          const prevCfg = appState.activeSession?.storyId === story.id
            ? (appState.activeSession?.storyConfig || {})
            : {};
          const created = await api.createStorySession(story.id, {
            ...prevCfg,
            personaId: (chatPersonaSelect?.value) || appState.activePersona?.id || 'persona_default',
            provider: aiProviderSelect?.value || appState.activeSession?.provider || 'gemini'
          });
          session = created?.session || created;
        }
      }

      if (request !== chatRequest) return;
      if (!session?.id) {
        throw new Error('Story session could not be opened.');
      }
      if (session.storyId && session.storyId !== story.id) {
        throw new Error('This session belongs to another story.');
      }

      appState.activeCharacter = null;
      appState.activeStory = story;
      appState.activeSession = session;
      sessionModel.setCharacter(null);
      sessionModel.setStory(story);
      sessionModel.setSession(session);
      setModeUI('story');

      if (chatPersonaSelect) {
        const persona = appState.personas?.find(p => p.id === session?.personaId)
          || appState.personas?.find(p => p.isDefault)
          || appState.personas?.[0];
        if (persona) {
          appState.activePersona = persona;
          chatPersonaSelect.value = persona.id;
          initCustomSelects(chatPersonaSelect.closest('.select-wrap') || document);
        }
      }
      setActiveSessionForStory(story.id, session.id);

      const url = `/chat?story=${encodeURIComponent(story.id)}${session?.id ? `&session=${encodeURIComponent(session.id)}` : ''}`;
      if (window.location.pathname + window.location.search !== url) {
        window.history.replaceState({ view: 'chat', storyId: story.id, sessionId: session?.id }, '', url);
      }

      navigateTo('chat', false);
      renderStoryHeader(story, session);
      renderStoryHud(story, session);
      renderChatStream(story, session);
      await Promise.all([
        refreshStoryDrawer(story, session),
        loadAllSessions(startFresh)
      ]);

      if (request !== chatRequest) return;
      if (startFresh) showToast('Started a fresh playthrough.');
      if (chatHistoryDrawer && !chatHistoryDrawer.classList.contains('hidden')) {
        renderCharacterHistory().catch(() => {});
      }
    } catch (error) {
      if (request !== chatRequest) return;
      const notice = document.createElement('div');
      notice.className = previousSession ? 'atlas-chat-action-error' : 'atlas-chat-state';
      notice.setAttribute('role', 'alert');
      notice.innerHTML = `<h2>Could not open story</h2>
        <p>${escapeHtml(error.message || 'Check your connection and try again.')}</p>
        <button type="button" class="btn-secondary">Try again</button>
        ${previousSession ? '' : `<a href="/story?id=${encodeURIComponent(storyId)}" class="btn-secondary">Pre-Play Lobby</a>`}`;
      if (previousSession && composer) composer.prepend(notice);
      else streamInner?.replaceChildren(notice);
      notice.querySelector('button').addEventListener('click', () => {
        openChatWithStory(storyId, sessionId, startFresh, preloadedSession);
      });
    } finally {
      if (startFresh) creatingSession = false;
      if (request === chatRequest) {
        streamInner?.removeAttribute('aria-busy');
        controls.forEach(control => { control.disabled = !appState.activeSession; });
      }
    }
  }

  function renderStoryHeader(story, session) {
    const coverUrl = safeImageUrl(story.coverImage, '/favicon.svg');
    if (headerAvatar) headerAvatar.src = coverUrl;
    if (headerName) headerName.textContent = story.title || 'Story';
    if (storyHeaderOriginBadge) {
      const originLabel = story.originType === 'wiki' ? 'Wiki Universe' : 'Original';
      const strictness = session?.storyConfig?.canonStrictness;
      storyHeaderOriginBadge.textContent = story.originType === 'wiki' && strictness
        ? `${originLabel} · ${strictness}`
        : originLabel;
      storyHeaderOriginBadge.dataset.origin = story.originType || 'original';
      storyHeaderOriginBadge.classList.remove('hidden');
    }
    if (headerSub) {
      headerSub.textContent = `${story.tagline || 'Ensemble Story'} · ${formatCount(story.interactions || 0)} turns`;
    }
    if (btnBackToDiscover) {
      btnBackToDiscover.href = '/stories';
      btnBackToDiscover.title = 'Back to Stories';
    }
    if (btnOpenStoryLobby) {
      btnOpenStoryLobby.href = `/story?id=${encodeURIComponent(story.id)}`;
    }
    if (chatInput) {
      chatInput.placeholder = `Act in ${story.title || 'the story'}... (Type / for Director commands, or Enter on empty to continue)`;
    }
    if (aiProviderSelect) {
      const nextProv = session?.provider || 'gemini';
      aiProviderSelect.value = (!isAdminUser && nextProv === 'colab_glm') ? 'gemini' : nextProv;
      syncGlmProviderUi();
    }
  }

  function openStoryNpcPopover(castMember, relData, triggerEl) {
    if (!storyNpcPopover) return;
    lastNpcTriggerEl = triggerEl || document.activeElement;
    const name = castMember?.name || relData?.name || 'Character';
    const roleTier = castMember?.roleTier || 'Cast';
    const moodForExpr = relData?.mood || relData?.disposition || 'Calm';
    const rawExprAvatar = resolveCharacterExpressionAvatar(castMember, moodForExpr) || castMember?.avatar;
    const avatarUrl = safeImageUrl(rawExprAvatar, '/favicon.svg');
    const trust = Number(relData?.trust ?? 0);
    const affinity = Number(relData?.affinity ?? 0);
    const disposition = relData?.disposition || 'Neutral';

    if (storyNpcAvatar) storyNpcAvatar.src = avatarUrl;
    if (storyNpcName) storyNpcName.textContent = name;
    if (storyNpcRole) storyNpcRole.textContent = `${roleTier} · ${disposition}`;
    if (storyNpcMetrics) {
      storyNpcMetrics.innerHTML = `
        <div class="story-npc-metric-cell"><span>Trust</span><strong>${trust > 0 ? `+${trust}` : trust}</strong></div>
        <div class="story-npc-metric-cell"><span>Affinity</span><strong>${affinity > 0 ? `+${affinity}` : affinity}</strong></div>
        <div class="story-npc-metric-cell"><span>Stance</span><strong>${escapeHtml(disposition)}</strong></div>
      `;
    }
    if (storyNpcNote) {
      const noteText = relData?.note || castMember?.motivation || castMember?.frictionTrigger || castMember?.personality || 'Active in the current scene.';
      storyNpcNote.textContent = noteText;
    }

    storyHudCastList?.querySelectorAll('.story-cast-pill').forEach(pill => {
      pill.setAttribute('aria-expanded', String(pill === triggerEl));
    });
    if (storyHudBar && window.innerWidth > 768) {
      storyNpcPopover.style.top = `${storyHudBar.offsetTop + storyHudBar.offsetHeight + 6}px`;
    } else {
      storyNpcPopover.style.top = '';
    }
    storyNpcPopover.classList.remove('hidden');
    btnCloseStoryNpcPopover?.focus();
  }

  function renderStoryHud(story, session) {
    if (!storyHudBar || !story) return;
    const storyState = session?.narrativeState?.story || {};
    const arcs = Array.isArray(story.arcs) ? story.arcs : [];
    const activeArc = arcs.find(a => a.id === (storyState.arcId || session?.storyConfig?.startingArcId)) || arcs[0];
    const hooks = Array.isArray(story.startingHooks) ? story.startingHooks : [];
    const activeHook = hooks[Number(session?.storyConfig?.openingHookIndex ?? 0)];

    const locationText = storyState.location || activeArc?.title || activeHook?.title || 'Opening Scene';
    const timeText = storyState.timeLabel || `Turn ${storyState.turnIndex ?? 0}`;
    const arcText = storyState.arcTitle || activeArc?.title || activeHook?.title || (story.originType === 'wiki' ? 'Canon Timeline' : 'Sandbox');
    if (storyHudLocation) storyHudLocation.textContent = locationText;
    if (storyHudTimeArc) storyHudTimeArc.textContent = `${timeText} · ${arcText}`;

    const isWiki = story.originType === 'wiki';
    const meterVal = Math.max(0, Math.min(100, Math.round(Number(isWiki ? (storyState.canonDivergence ?? 0) : (storyState.tensionLevel ?? 0)))));
    if (storyHudMeterLabel) storyHudMeterLabel.textContent = isWiki ? 'Divergence' : 'Tension';
    if (storyHudMeterVal) storyHudMeterVal.textContent = `${meterVal}%`;
    if (storyHudMeter) {
      storyHudMeter.setAttribute('aria-valuenow', String(meterVal));
      storyHudMeter.title = isWiki
        ? `Canon Divergence: ${meterVal}%`
        : `Scene Tension: ${meterVal}%`;
    }

    if (storyHudCastList) {
      const cast = Array.isArray(story.cast) ? story.cast : [];
      const presentIds = Array.isArray(storyState.presentCastIds) ? storyState.presentCastIds : [];
      const presentNames = Array.isArray(storyState.presentCastNames) ? storyState.presentCastNames : [];
      const npcRelations = storyState.npcRelations && typeof storyState.npcRelations === 'object' ? storyState.npcRelations : {};

      let visibleCast = cast.filter(c =>
        presentIds.includes(c.id) || presentNames.some(n => String(n).toLowerCase() === String(c.name || '').toLowerCase())
      );
      if (visibleCast.length === 0 && presentNames.length > 0) {
        visibleCast = presentNames.map(n => ({ id: n, name: n, roleTier: 'supporting', avatar: '' }));
      }
      if (visibleCast.length === 0) {
        visibleCast = cast.slice(0, 5);
      }

      if (visibleCast.length === 0) {
        storyHudCastList.innerHTML = '<span style="font-size:0.74rem;color:var(--text-muted);">Ensemble open</span>';
      } else {
        storyHudCastList.innerHTML = visibleCast.map(c => {
          const rel = npcRelations[c.id] || npcRelations[c.name] || Object.values(npcRelations).find(r => String(r?.name || '').toLowerCase() === String(c.name || '').toLowerCase()) || null;
          const exprUrl = resolveCharacterExpressionAvatar(c, rel?.mood || rel?.disposition || 'Calm') || c.avatar;
          const avatar = exprUrl ? safeImageUrl(exprUrl, '') : '';
          const initials = getInitials(c.name, 'NP');
          return `<button type="button" class="story-cast-pill" role="listitem" aria-expanded="false" data-hud-cast-id="${escapeHtml(c.id || c.name)}" data-hud-cast-name="${escapeHtml(c.name)}">
            ${avatar
              ? `<img class="story-cast-pill-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.style.display='none'" />`
              : `<span class="story-cast-pill-initials" aria-hidden="true">${escapeHtml(initials)}</span>`}
            <span>${escapeHtml(c.name)}</span>
          </button>`;
        }).join('');

        storyHudCastList.querySelectorAll('.story-cast-pill').forEach(pill => {
          pill.addEventListener('click', (e) => {
            e.stopPropagation();
            const cid = pill.dataset.hudCastId;
            const cname = pill.dataset.hudCastName;
            const member = cast.find(c => c.id === cid || String(c.name || '').toLowerCase() === String(cname || '').toLowerCase()) || { id: cid, name: cname };
            const rel = npcRelations[cid] || npcRelations[cname] || Object.values(npcRelations).find(r => String(r?.name || '').toLowerCase() === String(cname || '').toLowerCase()) || null;
            openStoryNpcPopover(member, rel, pill);
          });
        });
      }
    }
  }

  function renderChatHeader(character, session) {
    if (btnBackToDiscover) {
      btnBackToDiscover.href = '/';
      btnBackToDiscover.title = 'Back to Character Directory';
    }
    if (storyHeaderOriginBadge) {
      storyHeaderOriginBadge.classList.add('hidden');
    }
    const activeMood = session?.relationshipMood || 'Calm';
    const avatarUrl = resolveCharacterExpressionAvatar(character, activeMood) ||
      `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(character.name)}`;
    if (headerAvatar) headerAvatar.src = avatarUrl;
    if (headerName) headerName.textContent = character.name;
    if (headerSub) {
      headerSub.textContent = `${character.tagline || 'Canonical Character'} · ${formatCount(character.interactions || 0)} turns`;
    }
    if (chatInput) {
      chatInput.placeholder = `Message ${character.name}... (Press Enter on empty input to continue scene)`;
    }
    if (aiProviderSelect) {
      const isKanaFallback = Boolean(character && (character.id === '1766394139616' || String(character.name).toLowerCase().includes('kana')));
      const nextProv = session?.provider || character?.defaultProvider || (isKanaFallback ? 'modal_gemma' : 'gemini');
      aiProviderSelect.value = (!isAdminUser && nextProv === 'colab_glm') ? 'gemini' : nextProv;
      syncGlmProviderUi();
    }
    if (selectVoiceBtn && selectVoiceLabel) {
      const hasOverride = Boolean(session?.voiceIdOverride || session?.voice_id_override);
      const activeVoiceId =
        session?.voiceIdOverride || session?.voice_id_override || character?.voiceId || character?.voice_id || '';
      const activeVoiceName =
        session?.voiceNameOverride || session?.voice_name_override || character?.voiceName || character?.voice_name || '';

      selectVoiceBtn.classList.toggle('has-voice', Boolean(activeVoiceId));
      if (activeVoiceName) {
        selectVoiceLabel.textContent = hasOverride ? activeVoiceName : `Voice: ${activeVoiceName}`;
        selectVoiceBtn.title = hasOverride
          ? `Custom Voice for ${character.name}: ${activeVoiceName} (Click to change)`
          : `Author Default Voice for ${character.name}: ${activeVoiceName} (Click to choose voice for ${character.name})`;
      } else {
        selectVoiceLabel.textContent = 'Choose Voice';
        selectVoiceBtn.title = `Choose Voice for ${character.name}`;
      }
    }
  }

  const CHAT_PAGE_SIZE = 20;
  let visibleMessageStartIndex = 0;
  let isLoadingOlderHistory = false;

  function renderChatSkeleton() {
    if (!streamInner) return;
    streamInner.innerHTML = `
      <span class="atlas-sr-only" role="status">Opening chat</span>
      <div class="chat-skeleton-stream" aria-hidden="true">
        <div class="chat-intro-skeleton">
          <div class="skeleton-avatar-circle"></div>
          <div class="skeleton-line title"></div>
          <div class="skeleton-line sub"></div>
        </div>
        <div class="msg-skeleton-row model">
          <div class="skeleton-avatar-circle"></div>
          <div class="msg-skeleton-bubble">
            <div class="skeleton-line" style="width: 85%;"></div>
            <div class="skeleton-line" style="width: 65%;"></div>
          </div>
        </div>
        <div class="msg-skeleton-row user">
          <div class="skeleton-avatar-circle"></div>
          <div class="msg-skeleton-bubble">
            <div class="skeleton-line" style="width: 70%;"></div>
          </div>
        </div>
        <div class="msg-skeleton-row model">
          <div class="skeleton-avatar-circle"></div>
          <div class="msg-skeleton-bubble">
            <div class="skeleton-line" style="width: 90%;"></div>
            <div class="skeleton-line" style="width: 55%;"></div>
          </div>
        </div>
      </div>
    `;
  }

  function buildIntroCardHtml(subject, session = appState.activeSession) {
    if (isStoryMode(session) && subject) {
      const coverUrl = safeImageUrl(subject.coverImage, '/favicon.svg');
      const storyState = session?.narrativeState?.story || {};
      const arcs = Array.isArray(subject.arcs) ? subject.arcs : [];
      const activeArc = arcs.find(a => a.id === (storyState.arcId || session?.storyConfig?.startingArcId)) || arcs[0];
      const hooks = Array.isArray(subject.startingHooks) ? subject.startingHooks : [];
      const activeHook = hooks[Number(session?.storyConfig?.openingHookIndex ?? 0)];
      const canonOverrides = Array.isArray(subject.canonOverrides) ? subject.canonOverrides : [];
      const sessionOverrides = Array.isArray(session?.storyConfig?.sessionOverrides) ? session.storyConfig.sessionOverrides : [];
      const totalOverrides = canonOverrides.length + sessionOverrides.length;
      const originLabel = subject.originType === 'wiki' ? 'Wiki Universe' : 'Original Story';
      const arcLabel = storyState.arcTitle || activeArc?.title || activeHook?.title || '';

      return `
      <div class="chat-intro-card">
        <img class="chat-intro-avatar" src="${escapeHtml(coverUrl)}" alt="${escapeHtml(subject.title || 'Story')}" onerror="this.onerror=null;this.src='/favicon.svg'" />
        <h3>${escapeHtml(subject.title || 'Story')}</h3>
        <p>${escapeHtml(subject.tagline || subject.worldPremise || '')}</p>
        <div class="story-intro-pills">
          <span class="story-origin-badge" data-origin="${escapeHtml(subject.originType || 'original')}">${escapeHtml(originLabel)}</span>
          ${arcLabel ? `<span class="story-origin-badge">${escapeHtml(arcLabel)}</span>` : ''}
          ${totalOverrides > 0 ? `<span class="story-origin-badge">${totalOverrides} universe override${totalOverrides === 1 ? '' : 's'} active</span>` : ''}
        </div>
      </div>
    `;
    }

    const avatarUrl = subject.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(subject.name)}`;
    return `
      <div class="chat-intro-card">
        <img class="chat-intro-avatar" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(subject.name)}" />
        <h3>${escapeHtml(subject.name)}</h3>
        <p>${escapeHtml(subject.tagline || '')}</p>
        <div style="font-family: var(--font-mono); font-size: 0.7rem; color: var(--text-muted);">
          AUTHORED BY ${escapeHtml(((subject.creator && subject.creator !== '@you') ? subject.creator : '@community').toUpperCase())} &middot; SQL SESSION ACTIVE
        </div>
      </div>
    `;
  }

  function getPlayerIdentity(session) {
    if (isStoryMode(session) && session.storyConfig?.playerRoleType === 'canon') {
      const role = appState.activeStory?.cast?.find(member => member.id === session.storyConfig.canonCastId);
      if (role) return role;
    }
    return appState.personas?.find(persona => persona.id === session.personaId)
      || appState.activePersona || { name: 'Traveler' };
  }

  function buildMessageRowHtml(msg, idx, totalCount, userPersona, subject, lastModelIdx) {
    const storyMode = isStoryMode();
    const userMonogram = getInitials(userPersona.name, 'TR');
    const isUser = msg.role === 'user';
    const variants = Array.isArray(msg.variants) && msg.variants.length > 0
      ? msg.variants
      : [{ id: 'v1', text: msg.content }];
    const selectedIdx = Math.min(msg.selectedVariantIndex || 0, variants.length - 1);
    const displayContent = variants[selectedIdx]?.text || msg.content;
    const isLastModel = !isUser && idx === lastModelIdx;

    let avatarUrl = '';
    let senderName = userPersona.name;
    let directorBannerHtml = '';
    if (storyMode) {
      if (!isUser) {
        const primarySpeaker = Array.isArray(msg.metadata?.speakers) && msg.metadata.speakers[0];
        const vis = primarySpeaker ? getSpeakerVisual(primarySpeaker, subject) : null;
        avatarUrl = vis?.avatar || safeImageUrl(subject?.coverImage, '/favicon.svg');
        senderName = subject?.title || 'Story Director';
        const beat = msg.metadata?.directorBeat;
        if (beat && beat.beatType && beat.beatType !== 'none') {
          const beatLabel = beat.label || String(beat.beatType).replace(/_/g, ' ');
          directorBannerHtml = `<div class="story-director-banner" data-beat-type="${escapeHtml(beat.beatType)}"><i class="ph-light ph-film-slate" aria-hidden="true"></i><span>${escapeHtml(beatLabel)}</span></div>`;
        }
      }
    } else {
      avatarUrl = subject.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(subject.name)}`;
      senderName = isUser ? userPersona.name : subject.name;
    }

    const storyStateForRender = appState.activeSession?.narrativeState?.story || null;
    const bubbleHtml = (storyMode && !isUser)
      ? formatStoryMessageHtml(displayContent, subject, storyStateForRender)
      : formatRoleplayText(displayContent);

    return `
      <div class="msg-row ${isUser ? 'user' : 'model'}" data-msg-id="${escapeHtml(msg.id)}">
        ${isUser
          ? `<div class="msg-avatar">${escapeHtml(userMonogram)}</div>`
          : `<img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(senderName)}" onerror="this.onerror=null;this.src='/favicon.svg'" />`
        }
        <div class="msg-body">
          <div class="msg-sender-line">
            <span class="msg-sender-name">${escapeHtml(senderName)}</span>
            ${msg.isPinned ? `<span class="pin-indicator"><i class="ph-fill ph-push-pin"></i> Pinned</span>` : ''}
          </div>
          ${directorBannerHtml}
          <div class="msg-bubble" data-bubble-id="${escapeHtml(msg.id)}">${bubbleHtml}</div>
          <div class="msg-controls">
            ${!isUser ? `
              <div class="variant-swiper">
                <button class="swipe-btn" data-swipe-dir="-1" data-msg-id="${escapeHtml(msg.id)}" ${selectedIdx <= 0 ? 'disabled' : ''} type="button" title="Previous Take">
                  <i class="ph-light ph-caret-left"></i>
                </button>
                <span class="take-switcher-badge"><i class="ph-light ph-film-slate"></i> Take ${selectedIdx + 1}/${variants.length}</span>
                <button class="swipe-btn" data-swipe-dir="1" data-msg-id="${escapeHtml(msg.id)}" ${selectedIdx >= variants.length - 1 ? 'disabled' : ''} type="button" title="Next Take">
                  <i class="ph-light ph-caret-right"></i>
                </button>
                ${isLastModel ? `
                  <button class="swipe-btn" data-regen-msg="${escapeHtml(msg.id)}" type="button" title="Reshoot Take (Synthesize new variant)">
                    <i class="ph-light ph-arrows-clockwise"></i>
                  </button>
                ` : ''}
              </div>
            ` : '<div></div>'}
            <div class="msg-action-btns">
              ${!isUser ? `
                <button class="msg-tool-btn msg-like-btn ${msg.rating === 4 ? 'liked' : ''}" data-like-msg="${escapeHtml(msg.id)}" type="button" title="${msg.rating === 4 ? 'Remove like' : 'Good response'}">
                  <i class="${msg.rating === 4 ? 'ph-fill ph-thumbs-up' : 'ph-light ph-thumbs-up'}"></i>
                </button>
                <button class="msg-tool-btn msg-dislike-btn ${msg.rating === 1 ? 'disliked' : ''}" data-dislike-msg="${escapeHtml(msg.id)}" type="button" title="${msg.rating === 1 ? 'Remove dislike' : 'Bad response'}">
                  <i class="${msg.rating === 1 ? 'ph-fill ph-thumbs-down' : 'ph-light ph-thumbs-down'}"></i>
                </button>
                <button class="msg-tool-btn" data-tts-msg="${escapeHtml(msg.id)}" type="button" title="Speak Line">
                  <i class="ph-light ph-speaker-high"></i>
                </button>
              ` : ''}
              <button class="msg-tool-btn ${msg.isPinned ? 'pinned' : ''}" data-pin-msg="${escapeHtml(msg.id)}" type="button" title="Pin to Context">
                <i class="${msg.isPinned ? 'ph-fill ph-push-pin' : 'ph-light ph-push-pin'}"></i>
              </button>
              <button class="msg-tool-btn" data-edit-msg="${escapeHtml(msg.id)}" type="button" title="Edit Turn">
                <i class="ph-light ph-pencil-simple"></i>
              </button>
              <button class="msg-tool-btn" data-rewind-msg="${escapeHtml(msg.id)}" type="button" title="Rewind chat to here">
                <i class="ph-light ph-clock-counter-clockwise"></i>
              </button>
              <button class="msg-tool-btn" data-copy-msg="${escapeHtml(msg.id)}" type="button" title="Copy text">
                <i class="ph-light ph-copy"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function loadOlderMessages() {
    if (isLoadingOlderHistory || visibleMessageStartIndex <= 0) return;
    const session = appState.activeSession;
    const subject = getActiveSubject();
    if (!session || !subject || !scrollWrap) return;

    isLoadingOlderHistory = true;
    const loader = document.getElementById('chatHistoryLoader');
    if (loader) {
      loader.classList.add('loading');
      loader.innerHTML = `
        <div class="history-loading-indicator">
          <span class="loading-spinner-pip"></span>
          <span>Loading earlier messages...</span>
        </div>
      `;
    }

    requestAnimationFrame(() => {
      const messages = session.messages || [];
      const userPersona = getPlayerIdentity(session);
      const lastModelIdx = messages.map(m => m.role).lastIndexOf('model');

      const newStartIndex = Math.max(0, visibleMessageStartIndex - CHAT_PAGE_SIZE);
      const chunk = messages.slice(newStartIndex, visibleMessageStartIndex);

      const chunkHtml = chunk.map((m, relIdx) => {
        const absIdx = newStartIndex + relIdx;
        return buildMessageRowHtml(m, absIdx, messages.length, userPersona, subject, lastModelIdx);
      }).join('');

      const prevScrollHeight = scrollWrap.scrollHeight;
      const prevScrollTop = scrollWrap.scrollTop;

      const temp = document.createElement('div');
      temp.innerHTML = chunkHtml;
      const newRows = Array.from(temp.querySelectorAll(':scope > .msg-row'));

      const insertionRef = loader ? loader.nextSibling : streamInner.firstChild;
      for (const row of newRows) {
        streamInner.insertBefore(row, insertionRef);
      }

      visibleMessageStartIndex = newStartIndex;

      if (visibleMessageStartIndex === 0) {
        if (loader) {
          loader.outerHTML = buildIntroCardHtml(subject, session);
        } else {
          const introDiv = document.createElement('div');
          introDiv.innerHTML = buildIntroCardHtml(subject, session);
          streamInner.insertBefore(introDiv.firstElementChild, streamInner.firstChild);
        }
      } else if (loader) {
        loader.classList.remove('loading');
        loader.innerHTML = `
          <button type="button" class="btn-history-load" id="btnLoadMoreHistory">
            <i class="ph-light ph-clock-counter-clockwise"></i>
            <span>Load earlier messages (${visibleMessageStartIndex} older turns)</span>
          </button>
        `;
        document.getElementById('btnLoadMoreHistory')?.addEventListener('click', () => loadOlderMessages());
      }

      bindStreamEvents(subject, session);

      // Anchor scroll position
      const scrollDelta = scrollWrap.scrollHeight - prevScrollHeight;
      scrollWrap.scrollTop = prevScrollTop + scrollDelta;

      isLoadingOlderHistory = false;
    });
  }

  function renderChatStream(subject, session) {
    if (!streamInner) return;
    const messages = session.messages || [];
    const userPersona = getPlayerIdentity(session);
    const lastModelIdx = messages.map(m => m.role).lastIndexOf('model');

    if (messages.length <= CHAT_PAGE_SIZE) {
      visibleMessageStartIndex = 0;
      const introHtml = buildIntroCardHtml(subject, session);
      const messagesHtml = messages.map((m, idx) => buildMessageRowHtml(m, idx, messages.length, userPersona, subject, lastModelIdx)).join('');
      streamInner.innerHTML = introHtml + messagesHtml;
    } else {
      visibleMessageStartIndex = messages.length - CHAT_PAGE_SIZE;
      const visibleMessages = messages.slice(visibleMessageStartIndex);
      const loaderHtml = `
        <div class="chat-history-loader" id="chatHistoryLoader" data-remaining="${visibleMessageStartIndex}">
          <button type="button" class="btn-history-load" id="btnLoadMoreHistory">
            <i class="ph-light ph-clock-counter-clockwise"></i>
            <span>Load earlier messages (${visibleMessageStartIndex} older turns)</span>
          </button>
        </div>
      `;
      const messagesHtml = visibleMessages.map((m, relIdx) => {
        const absIdx = visibleMessageStartIndex + relIdx;
        return buildMessageRowHtml(m, absIdx, messages.length, userPersona, subject, lastModelIdx);
      }).join('');
      streamInner.innerHTML = loaderHtml + messagesHtml;
      document.getElementById('btnLoadMoreHistory')?.addEventListener('click', () => loadOlderMessages());
    }

    scrollToBottom();
    bindStreamEvents(subject, session);
  }

  function scrollToBottom() {
    if (scrollWrap) {
      scrollWrap.scrollTop = scrollWrap.scrollHeight;
    }
  }

  function bindStreamEvents(subject, session) {
    if (!streamInner) return;
    const storyMode = isStoryMode(session);

    streamInner.querySelectorAll('[data-swipe-dir]').forEach(btn => {
      btn.addEventListener('click', () => {
        const msgId = btn.dataset.msgId;
        const dir = Number(btn.dataset.swipeDir);
        const activeSess = appState.activeSession || session;
        const msg = activeSess.messages?.find(m => m.id === msgId) || session.messages?.find(m => m.id === msgId);
        if (!msg || !Array.isArray(msg.variants)) return;

        // 1. Instant local model update via shared ChatSessionModel (0ms optimistic + 250ms debounced sync)
        if (sessionModel.getState().session?.id !== activeSess.id) {
          sessionModel.setSession(activeSess);
        }
        const updatedMsg = sessionModel.swipeVariant(msgId, dir);
        if (!updatedMsg) return;
        const nextIdx = updatedMsg.selectedVariantIndex;
        const variantText = updatedMsg.content;
        msg.selectedVariantIndex = nextIdx;
        msg.content = variantText;

        // 2. Instant in-place DOM update with directional slide animation
        const msgRow = streamInner.querySelector(`[data-msg-id="${msgId}"]`);
        if (msgRow) {
          const bubble = msgRow.querySelector(`[data-bubble-id="${msgId}"]`);
          if (bubble) {
            bubble.classList.remove('take-slide-right', 'take-slide-left', 'take-reveal');
            void bubble.offsetWidth;
            bubble.classList.add(dir > 0 ? 'take-slide-right' : 'take-slide-left');
            bubble.innerHTML = (storyMode && msg.role !== 'user')
              ? formatStoryMessageHtml(variantText, subject, appState.activeSession?.narrativeState?.story || null)
              : formatRoleplayText(variantText);
          }
          const badge = msgRow.querySelector('.take-switcher-badge');
          if (badge) {
            badge.innerHTML = `<i class="ph-light ph-film-slate"></i> Take ${nextIdx + 1}/${msg.variants.length}`;
            badge.classList.remove('is-popping');
            void badge.offsetWidth;
            badge.classList.add('is-popping');
          }
          const prevBtn = msgRow.querySelector('[data-swipe-dir="-1"]');
          if (prevBtn) prevBtn.disabled = (nextIdx <= 0);
          const nextBtn = msgRow.querySelector('[data-swipe-dir="1"]');
          if (nextBtn) nextBtn.disabled = (nextIdx >= msg.variants.length - 1);
        }

        // 3. Debounced background sync handled by sessionModel.swipeVariant (UI is never blocked)
      });
    });

    streamInner.querySelectorAll('[data-regen-msg]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await handleRegenerateVariant(btn);
      });
    });

    streamInner.querySelectorAll('[data-tts-msg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const activeSess = appState.activeSession || session;
        const msg = activeSess.messages?.find(m => m.id === btn.dataset.ttsMsg) || session.messages?.find(m => m.id === btn.dataset.ttsMsg);
        if (msg) {
          const variantIdx = msg.selectedVariantIndex || 0;
          const variantText = (Array.isArray(msg.variants) && msg.variants[variantIdx]?.text) || msg.content;
          speakText(variantText, msg.id, variantIdx, activeSess.id);
        }
      });
    });

    streamInner.querySelectorAll('[data-like-msg]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.likeMsg;
        const msg = session.messages.find(m => m.id === msgId);
        if (!msg) return;
        const newRating = msg.rating === 4 ? 0 : 4;
        msg.rating = newRating;
        btn.classList.toggle('liked', newRating === 4);
        btn.title = newRating === 4 ? 'Remove like' : 'Good response';
        const icon = btn.querySelector('i');
        if (icon) icon.className = newRating === 4 ? 'ph-fill ph-thumbs-up' : 'ph-light ph-thumbs-up';
        const dislikeBtn = streamInner.querySelector(`[data-dislike-msg="${msgId}"]`);
        if (dislikeBtn) {
          dislikeBtn.classList.remove('disliked');
          dislikeBtn.title = 'Bad response';
          const disIcon = dislikeBtn.querySelector('i');
          if (disIcon) disIcon.className = 'ph-light ph-thumbs-down';
        }
        try {
          await api.updateChatMessage(session.id, msgId, { rating: newRating });
          showToast(newRating === 4 ? 'Marked response as good.' : 'Removed response rating.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    streamInner.querySelectorAll('[data-dislike-msg]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.dislikeMsg;
        const msg = session.messages.find(m => m.id === msgId);
        if (!msg) return;
        const newRating = msg.rating === 1 ? 0 : 1;
        msg.rating = newRating;
        btn.classList.toggle('disliked', newRating === 1);
        btn.title = newRating === 1 ? 'Remove dislike' : 'Bad response';
        const icon = btn.querySelector('i');
        if (icon) icon.className = newRating === 1 ? 'ph-fill ph-thumbs-down' : 'ph-light ph-thumbs-down';
        const likeBtn = streamInner.querySelector(`[data-like-msg="${msgId}"]`);
        if (likeBtn) {
          likeBtn.classList.remove('liked');
          likeBtn.title = 'Good response';
          const likeIcon = likeBtn.querySelector('i');
          if (likeIcon) likeIcon.className = 'ph-light ph-thumbs-up';
        }
        try {
          await api.updateChatMessage(session.id, msgId, { rating: newRating });
          showToast(newRating === 1 ? 'Marked response as bad.' : 'Removed response rating.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    streamInner.querySelectorAll('[data-pin-msg]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.pinMsg;
        const msg = session.messages.find(m => m.id === msgId);
        if (!msg) return;
        try {
          const updated = await api.updateChatMessage(session.id, msgId, {
            isPinned: !msg.isPinned
          });
          if (appState.activeSession?.id !== session.id) return;
          appState.activeSession = updated.session;
          sessionModel.setSession(updated.session);
          renderChatStream(subject, updated.session);
          if (isStoryMode(updated.session)) {
            await refreshStoryDrawer(subject, updated.session);
          } else {
            await refreshRightDrawer(subject, updated.session);
          }
          showToast(msg.isPinned ? 'Unpinned turn from context.' : 'Pinned turn to memory.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    streamInner.querySelectorAll('[data-edit-msg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const msgId = btn.dataset.editMsg;
        const msg = session.messages.find(m => m.id === msgId);
        const bubble = streamInner.querySelector(`[data-bubble-id="${msgId}"]`);
        if (!msg || !bubble) return;

        bubble.innerHTML = `
          <textarea class="form-textarea" id="inline-edit-${msgId}" style="min-height: 90px; margin-bottom: 8px;">${escapeHtml(msg.content)}</textarea>
          <div style="display: flex; gap: 6px; justify-content: flex-end;">
            <button class="btn-secondary btn-sm" id="cancel-edit-${msgId}" type="button">Cancel</button>
            <button class="btn-primary btn-sm" id="save-edit-${msgId}" type="button">Save Turn</button>
          </div>
        `;

        document.getElementById(`cancel-edit-${msgId}`).onclick = () => renderChatStream(subject, session);
        document.getElementById(`save-edit-${msgId}`).onclick = async () => {
          const newText = document.getElementById(`inline-edit-${msgId}`).value.trim();
          if (!newText) return;
          try {
            const updated = await api.updateChatMessage(session.id, msgId, { content: newText });
            if (appState.activeSession?.id !== session.id) return;
            appState.activeSession = updated.session;
            sessionModel.setSession(updated.session);
            renderChatStream(subject, updated.session);
            if (isStoryMode(updated.session)) {
              renderStoryHud(subject, updated.session);
              refreshStoryDrawer(subject, updated.session).catch(() => {});
            }
            showToast('Turn updated in SQL.');
          } catch (err) {
            showToast(err.message);
          }
        };
      });
    });

    streamInner.querySelectorAll('[data-rewind-msg]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const msgId = btn.dataset.rewindMsg;
        const idx = session.messages.findIndex(m => m.id === msgId);
        if (idx === -1 || idx === session.messages.length - 1) {
          showToast('Already at the latest turn.');
          return;
        }
        try {
          const updatedSession = await api.rewindChatSession(session.id, msgId);
          if (appState.activeSession?.id !== session.id) return;
          appState.activeSession = updatedSession;
          sessionModel.setSession(updatedSession);
          renderChatStream(subject, updatedSession);
          if (isStoryMode(updatedSession)) {
            renderStoryHud(subject, updatedSession);
            refreshStoryDrawer(subject, updatedSession).catch(() => {});
          }
          showToast('Rewound storyline to selected turn.');
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    streamInner.querySelectorAll('[data-copy-msg]').forEach(btn => {
      btn.addEventListener('click', () => {
        const msg = session.messages.find(m => m.id === btn.dataset.copyMsg);
        if (!msg) return;
        navigator.clipboard?.writeText(msg.content);
        showToast('Copied dialogue to clipboard.');
      });
    });
  }

  /**
   * Send user message or trigger AI continuation if input is empty
   */
  async function handleSendOrContinue() {
    if (isSending || !appState.activeSession || (!appState.activeCharacter && !appState.activeStory)) return;
    closeSlashPalette(false);
    const text = (chatInput?.value || '').trim();
    if (text) {
      await sendUserMessage(text);
    } else {
      await handleContinueScene();
    }
  }

  function autoAgreePreviousTakes() {
    if (!appState.activeSession?.messages) return;
    const msgs = appState.activeSession.messages;
    const lastModel = msgs.slice().reverse().find(m => m.role === 'model');
    if (lastModel && Array.isArray(lastModel.variants) && lastModel.variants.length > 1 && !lastModel.rating) {
      lastModel.rating = 4;
      const likeBtn = streamInner?.querySelector(`[data-like-msg="${lastModel.id}"]`);
      if (likeBtn) {
        likeBtn.classList.add('liked');
        likeBtn.title = 'Remove like';
        const icon = likeBtn.querySelector('i');
        if (icon) icon.className = 'ph-fill ph-thumbs-up';
      }
    }
  }

  function renderStreamingDirectorBanner(modelRow, beat) {
    if (!modelRow || !beat || !beat.beatType || beat.beatType === 'none') return;
    const msgBody = modelRow.querySelector('.msg-body');
    const bubble = modelRow.querySelector('.msg-bubble');
    if (!msgBody || !bubble) return;
    let banner = msgBody.querySelector('.story-director-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'story-director-banner';
      msgBody.insertBefore(banner, bubble);
    }
    banner.dataset.beatType = beat.beatType;
    const beatLabel = beat.label || String(beat.beatType).replace(/_/g, ' ');
    banner.innerHTML = `<i class="ph-light ph-film-slate" aria-hidden="true"></i><span>${escapeHtml(beatLabel)}</span>`;
  }

  async function sendUserMessage(text) {
    const storyMode = isStoryMode();
    const character = appState.activeCharacter;
    const story = appState.activeStory;
    const session = appState.activeSession;
    if (!session || (storyMode ? !story : !character)) return;
    autoAgreePreviousTakes();

    if (!storyMode && text.startsWith('/update ')) {
      isSending = true;
      chatInput.value = '';
      chatInput.style.height = 'auto';
      try {
        const result = await api.sendChatMessage({
          charId: character.id,
          sessionId: session.id,
          message: text
        });
        if (result.characterUpdated) {
          appState.activeCharacter = result.characterUpdated;
          renderChatHeader(result.characterUpdated, session);
          showToast(result.response.replace(/✅|\*\*/g, ''));
        }
        await refreshRightDrawer(appState.activeCharacter, session);
      } catch (err) {
        showToast(err.message);
      } finally {
        isSending = false;
      }
      return;
    }

    isSending = true;
    chatInput.value = '';
    chatInput.style.height = 'auto';
    setComposerBusy(true, true);

    const userPersona = getPlayerIdentity(session);
    const userMonogram = getInitials(userPersona.name, 'TR');
    const subjectName = storyMode ? (story.title || 'Story Director') : character.name;
    const avatarUrl = storyMode
      ? safeImageUrl(story.coverImage, '/favicon.svg')
      : (character.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(character.name)}`);

    // 1. Instantly display user bubble
    const userRow = document.createElement('div');
    userRow.className = 'msg-row user';
    userRow.innerHTML = `
      <div class="msg-avatar">${escapeHtml(userMonogram)}</div>
      <div class="msg-body">
        <div class="msg-sender-line"><span class="msg-sender-name">${escapeHtml(userPersona.name)}</span></div>
        <div class="msg-bubble">${formatRoleplayText(text)}</div>
      </div>
    `;
    streamInner.appendChild(userRow);

    // 2. Display model bubble with typewriter cursor
    const modelRow = document.createElement('div');
    modelRow.className = 'msg-row model';
    modelRow.innerHTML = `
      <img class="msg-avatar is-generating" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(subjectName)}" onerror="this.onerror=null;this.src='/favicon.svg'" />
      <div class="msg-body">
        <div class="msg-sender-line">
          <span class="msg-sender-name">${escapeHtml(subjectName)}</span>
        </div>
        <div class="msg-bubble streaming-bubble">
          <span class="stream-text"></span><span class="stream-cursor">▌</span>
        </div>
      </div>
    `;
    streamInner.appendChild(modelRow);
    scrollToBottom();

    const streamTextEl = modelRow.querySelector('.stream-text');
    let accumulatedText = '';
    let isFinished = false;

    try {
      const provider = (!isAdminUser && aiProviderSelect?.value === 'colab_glm')
        ? 'gemini'
        : (aiProviderSelect?.value || 'gemini');
      const reasoningLevel = provider === 'colab_glm' ? (glmReasoningSelect?.value || 'off') : undefined;
      const personaId = chatPersonaSelect?.value || appState.activePersona?.id;
      const historyPayload = (session.messages || []).slice(-60).map(m => ({
        role: m.role,
        content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
      }));

      const payload = storyMode
        ? {
            storyId: story.id,
            sessionId: session.id,
            personaId,
            provider,
            ...(reasoningLevel ? { reasoningLevel } : {}),
            message: text,
            memory: historyPayload
          }
        : {
            charId: character.id,
            sessionId: session.id,
            personaId,
            provider,
            ...(reasoningLevel ? { reasoningLevel } : {}),
            message: text,
            memory: historyPayload
          };

      const onDirector = (beat) => {
        renderStreamingDirectorBanner(modelRow, beat);
        scrollToBottom();
      };

      const onToken = (token) => {
        setComposerBusy(true, false); // Clear thinking spinner on first token
        accumulatedText += token;
        if (streamTextEl) {
          streamTextEl.innerHTML = storyMode
            ? formatStoryMessageHtml(accumulatedText, appState.activeStory || story, appState.activeSession?.narrativeState?.story || null)
            : formatRoleplayText(accumulatedText);
        }
        scrollToBottom();
      };

      const onDone = async (donePayload) => {
        isFinished = true;
        const finalizeTurnSession = (nextSession) => {
          if (!storyMode && Date.now() - lastDirectorOverrideTime < 4000 && appState.activeSession) {
            nextSession.affinity = appState.activeSession.affinity;
            nextSession.trust = appState.activeSession.trust;
            nextSession.strain = appState.activeSession.strain;
            nextSession.relationshipStage = appState.activeSession.relationshipStage;
            nextSession.relationshipMood = appState.activeSession.relationshipMood;
          }
          appState.activeSession = nextSession;
          const activeSubj = storyMode ? appState.activeStory : appState.activeCharacter;
          renderChatStream(activeSubj, nextSession);
          if (storyMode) {
            renderStoryHud(appState.activeStory, nextSession);
            refreshStoryDrawer(appState.activeStory, nextSession).catch(() => {});
          } else {
            renderRelationshipBar(nextSession, appState.activeCharacter);
            refreshRightDrawer(appState.activeCharacter, nextSession).catch(() => {});
          }
          updateLocalSessionPreview(nextSession.id, donePayload.response || accumulatedText);

          const lastModelRow = streamInner?.querySelector('.msg-row.model:last-of-type');
          const lastModelBubble = lastModelRow?.querySelector('.msg-bubble');
          if (lastModelBubble) {
            lastModelBubble.classList.add('take-reveal');
          }

          if (!storyMode && autoSpeakTTS && donePayload.response) {
            const latestMsgs = nextSession.messages || [];
            const lastAiMsg = donePayload.aiMessage || latestMsgs[latestMsgs.length - 1];
            speakText(donePayload.response, lastAiMsg?.id || null, lastAiMsg?.selectedVariantIndex ?? 0, nextSession.id);
          }
        };

        const canApplyDirect = storyMode
          ? Boolean(donePayload.userMessage && donePayload.aiMessage && appState.activeSession)
          : Boolean(donePayload.userMessage && donePayload.aiMessage && donePayload.relationship && appState.activeSession);

        if (canApplyDirect) {
          sessionModel.setSession(appState.activeSession);
          const finalized = sessionModel.applyStreamDone(donePayload, { accumulatedText });
          finalizeTurnSession(finalized.session);
        } else {
          const freshSession = await api.getChatSession(donePayload.sessionId || session.id);
          finalizeTurnSession(freshSession);
        }
      };

      if (storyMode && typeof api.sendStoryTurnStream === 'function') {
        await api.sendStoryTurnStream(payload, { onDirector, onToken, onDone });
      } else {
        await api.sendChatMessageStream(payload, onToken, onDone, { onDirector });
      }

      if (!isFinished) {
        const updatedSession = await api.getChatSession(session.id);
        if (!storyMode && Date.now() - lastDirectorOverrideTime < 4000 && appState.activeSession) {
          updatedSession.affinity = appState.activeSession.affinity;
          updatedSession.trust = appState.activeSession.trust;
          updatedSession.strain = appState.activeSession.strain;
          updatedSession.relationshipStage = appState.activeSession.relationshipStage;
          updatedSession.relationshipMood = appState.activeSession.relationshipMood;
        }
        appState.activeSession = updatedSession;
        const activeSubj = storyMode ? appState.activeStory : appState.activeCharacter;
        renderChatStream(activeSubj, updatedSession);
        if (storyMode) {
          renderStoryHud(appState.activeStory, updatedSession);
          refreshStoryDrawer(appState.activeStory, updatedSession).catch(() => {});
        } else {
          renderRelationshipBar(updatedSession, appState.activeCharacter);
          refreshRightDrawer(appState.activeCharacter, updatedSession).catch(() => {});
        }
        updateLocalSessionPreview(updatedSession.id, accumulatedText);

        const lastModelRow = streamInner?.querySelector('.msg-row.model:last-of-type');
        const lastModelBubble = lastModelRow?.querySelector('.msg-bubble');
        if (lastModelBubble) {
          lastModelBubble.classList.add('take-reveal');
        }
      }
    } catch (streamError) {
      try {
        const updatedSession = await api.getChatSession(session.id);
        appState.activeSession = updatedSession;
        const activeSubj = storyMode ? appState.activeStory : appState.activeCharacter;
        renderChatStream(activeSubj, updatedSession);
        if (storyMode) {
          renderStoryHud(appState.activeStory, updatedSession);
        } else {
          renderRelationshipBar(updatedSession, appState.activeCharacter);
        }
      } catch { modelRow.remove(); }
      if (!chatInput.value && !appState.activeSession?.messages?.slice(-2).some(msg => msg.role === 'user' && msg.content === text)) {
        chatInput.value = text;
        chatInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const errMsg = streamError?.message && !/^Failed to fetch$/i.test(streamError.message)
        ? streamError.message
        : 'Connection interrupted. Review the conversation before sending again.';
      showToast(errMsg);
    } finally {
      isSending = false;
      setComposerBusy(false);
    }
  }

  async function handleRegenerateVariant(btnElement) {
    const storyMode = isStoryMode();
    const subject = storyMode ? appState.activeStory : appState.activeCharacter;
    const session = appState.activeSession;
    if (isSending || !subject || !session) return;
    const subjectName = storyMode ? (subject.title || 'Story Director') : subject.name;

    const messages = session.messages || [];
    const targetMsgId = btnElement?.dataset?.regenMsg;
    const targetModelIdx = targetMsgId
      ? messages.findIndex(m => m.id === targetMsgId)
      : messages.map(m => m.role).lastIndexOf('model');
    if (targetModelIdx === -1) return;

    const targetModelMsg = messages[targetModelIdx];
    const isContinuation = targetModelIdx > 0 && messages[targetModelIdx - 1].role === 'model';
    const precedingUserMsg = !isContinuation && targetModelIdx > 0 && messages[targetModelIdx - 1].role === 'user'
      ? ((messages[targetModelIdx - 1].variants && messages[targetModelIdx - 1].variants[messages[targetModelIdx - 1].selectedVariantIndex]?.text) || messages[targetModelIdx - 1].content)
      : '';

    const targetAnchorMsg = isContinuation
      ? ((messages[targetModelIdx - 1].variants && messages[targetModelIdx - 1].variants[messages[targetModelIdx - 1].selectedVariantIndex]?.text) || messages[targetModelIdx - 1].content)
      : '';

    isSending = true;
    setComposerBusy(true, true);
    if (btnElement) {
      btnElement.disabled = true;
      btnElement.classList.add('is-spinning');
    }

    const targetRow = streamInner?.querySelector(`[data-msg-id="${targetModelMsg.id}"]`);
    const targetBubble = targetRow?.querySelector(`[data-bubble-id="${targetModelMsg.id}"]`);
    const avatarEl = targetRow?.querySelector('.msg-avatar');

    if (targetBubble) {
      targetBubble.classList.add('is-reshooting');
      targetBubble.innerHTML = `
        <div class="reshoot-status-badge">
          <i class="ph-bold ph-arrows-clockwise spinning"></i>
          <span>${escapeHtml(subjectName)} is reshooting take ${(targetModelMsg.variants?.length || 1) + 1}<span class="typing-dots"><span></span><span></span><span></span></span></span>
          <span class="stream-cursor">▌</span>
        </div>
      `;
    }
    if (avatarEl) {
      avatarEl.classList.add('is-generating');
    }
    scrollToBottom();

    let watchdogTimer = setTimeout(() => {
      isSending = false;
      setComposerBusy(false);
      if (btnElement) {
        btnElement.classList.remove('is-spinning');
        btnElement.disabled = false;
      }
      renderChatStream(subject, session);
      showToast('Reshoot timed out. Please try again.');
    }, 45000);

    try {
      const activeVariantText = (targetModelMsg.variants && targetModelMsg.variants[targetModelMsg.selectedVariantIndex]?.text) || targetModelMsg.content;
      const regenProvider = (!isAdminUser && aiProviderSelect?.value === 'colab_glm') ? 'gemini' : (aiProviderSelect?.value || 'gemini');
      const result = await api.sendChatMessage({
        ...(storyMode ? { storyId: subject.id } : { charId: subject.id }),
        sessionId: session.id,
        messageId: targetModelMsg.id,
        provider: regenProvider,
        ...(regenProvider === 'colab_glm' ? { reasoningLevel: glmReasoningSelect?.value || 'off' } : {}),
        message: precedingUserMsg,
        regenerate: true,
        isContinuation,
        continueFromAssistant: isContinuation,
        lastMessage: targetAnchorMsg,
        previousResponse: activeVariantText,
        excludeVariants: (targetModelMsg.variants || []).map(v => v.text)
      });

      clearTimeout(watchdogTimer);
      const updatedSession = await api.getChatSession(result.sessionId || session.id);
      appState.activeSession = updatedSession;
      renderChatStream(subject, updatedSession);
      if (storyMode) {
        renderStoryHud(subject, updatedSession);
        refreshStoryDrawer(subject, updatedSession).catch(() => {});
      } else {
        renderRelationshipBar(updatedSession, subject);
      }

      // Animate the newly synthesized take with a smooth entrance
      const newTargetRow = streamInner?.querySelector(`[data-msg-id="${targetModelMsg.id}"]`);
      const newTargetBubble = newTargetRow?.querySelector(`[data-bubble-id="${targetModelMsg.id}"]`);
      if (newTargetBubble) {
        newTargetBubble.classList.add('take-slide-right');
      }
      const badge = newTargetRow?.querySelector('.take-switcher-badge');
      if (badge) {
        badge.classList.add('is-popping');
      }

      if (!storyMode && autoSpeakTTS && result.response) {
        speakText(
          result.response,
          result.message?.id || targetModelMsg.id,
          result.message?.selectedVariantIndex ?? 0,
          updatedSession.id
        );
      }
    } catch (error) {
      clearTimeout(watchdogTimer);
      renderChatStream(subject, session);
      showToast('Failed to regenerate variant: ' + error.message);
    } finally {
      clearTimeout(watchdogTimer);
      if (btnElement) {
        btnElement.classList.remove('is-spinning');
        btnElement.disabled = false;
      }
      isSending = false;
      setComposerBusy(false);
    }
  }

  async function handleContinueScene() {
    const storyMode = isStoryMode();
    const subject = storyMode ? appState.activeStory : appState.activeCharacter;
    const session = appState.activeSession;
    if (isSending || !subject || !session) return;
    autoAgreePreviousTakes();
    const messages = session.messages || [];
    if (messages.length === 0) return;

    const lastMsg = messages[messages.length - 1];
    isSending = true;
    setComposerBusy(true, true);

    const subjectName = storyMode ? (subject.title || 'Story Director') : subject.name;
    const avatarUrl = storyMode
      ? safeImageUrl(subject.coverImage, '/favicon.svg')
      : (subject.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(subject.name)}`);
    const tempIndicator = document.createElement('div');
    tempIndicator.className = 'msg-row model temp-continuation';
    tempIndicator.innerHTML = `
      <img class="msg-avatar is-generating" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(subjectName)}" onerror="this.onerror=null;this.src='/favicon.svg'" />
      <div class="msg-body">
        <div class="msg-sender-line">
          <span class="msg-sender-name">${escapeHtml(subjectName)}</span>
        </div>
        <div class="msg-bubble streaming-bubble">
          <em>*${escapeHtml(subjectName)} advances the moment<span class="typing-dots"><span></span><span></span><span></span></span>*</em>
          <span class="stream-cursor">▌</span>
        </div>
      </div>
    `;
    streamInner.appendChild(tempIndicator);
    scrollToBottom();

    let watchdogTimer = setTimeout(() => {
      isSending = false;
      setComposerBusy(false);
      if (tempIndicator?.parentNode) tempIndicator.remove();
      showToast('Scene advance timed out. Please try again.');
    }, 45000);

    try {
      const lastContent = (lastMsg.variants && lastMsg.variants[lastMsg.selectedVariantIndex]?.text) || lastMsg.content;
      const contProvider = (!isAdminUser && aiProviderSelect?.value === 'colab_glm') ? 'gemini' : (aiProviderSelect?.value || 'gemini');
      const result = await api.sendChatMessage({
        ...(storyMode ? { storyId: subject.id } : { charId: subject.id }),
        sessionId: session.id,
        provider: contProvider,
        ...(contProvider === 'colab_glm' ? { reasoningLevel: glmReasoningSelect?.value || 'off' } : {}),
        message: '',
        continue: true,
        continueFromAssistant: true,
        lastMessage: lastContent,
        memory: messages.slice(-60).map(m => ({
          role: m.role,
          content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
        }))
      });

      clearTimeout(watchdogTimer);
      const updatedSession = await api.getChatSession(result.sessionId || session.id);
      appState.activeSession = updatedSession;
      renderChatStream(subject, updatedSession);
      if (storyMode) {
        renderStoryHud(subject, updatedSession);
        refreshStoryDrawer(subject, updatedSession).catch(() => {});
      } else {
        renderRelationshipBar(updatedSession, subject);
        refreshRightDrawer(subject, updatedSession).catch(() => {});
      }
      updateLocalSessionPreview(updatedSession.id, result.response || '');

      const lastModelRow = streamInner?.querySelector('.msg-row.model:last-of-type');
      const lastModelBubble = lastModelRow?.querySelector('.msg-bubble');
      if (lastModelBubble) {
        lastModelBubble.classList.add('take-reveal');
      }

      if (!storyMode && autoSpeakTTS && result.response) {
        const latestMsgs = updatedSession.messages || [];
        const contMsg = result.message || latestMsgs[latestMsgs.length - 1];
        speakText(result.response, contMsg?.id || null, contMsg?.selectedVariantIndex ?? 0, updatedSession.id);
      }
    } catch (error) {
      clearTimeout(watchdogTimer);
      if (tempIndicator?.parentNode) tempIndicator.remove();
      showToast('Continuation error: ' + error.message);
    } finally {
      clearTimeout(watchdogTimer);
      isSending = false;
      setComposerBusy(false);
    }
  }

  function bindCommonDrawerActions() {
    if (drawerShareBtn && !drawerShareBtn.dataset.bound) {
      drawerShareBtn.dataset.bound = 'true';
      drawerShareBtn.addEventListener('click', async () => {
        try {
          if (navigator.clipboard) {
            await navigator.clipboard.writeText(window.location.href);
            showToast('Đã sao chép liên kết vào bộ nhớ tạm!');
          }
        } catch {
          showToast('Không thể sao chép liên kết');
        }
      });
    }

    if (drawerLikeBtn && !drawerLikeBtn.dataset.bound) {
      drawerLikeBtn.dataset.bound = 'true';
      drawerLikeBtn.addEventListener('click', async () => {
        if (isStoryMode() && appState.activeStory) {
          try {
            const res = await api.toggleStoryLike(appState.activeStory.id);
            const liked = Boolean(res?.liked ?? res?.isLiked);
            drawerLikeBtn.classList.toggle('active', liked);
            if (drawerLikeCount && res?.likes !== undefined) {
              drawerLikeCount.textContent = formatCount(res.likes);
            }
          } catch (err) {
            console.warn('Story like toggle error:', err);
          }
          return;
        }
        if (!appState.activeCharacter) return;
        try {
          const res = await api.toggleLike(appState.activeCharacter.id);
          drawerLikeBtn.classList.toggle('active', res.isLiked);
          if (drawerLikeCount) drawerLikeCount.textContent = formatCount(res.likes);
        } catch (err) {
          console.warn('Like toggle error:', err);
        }
      });
    }

    if (drawerBookmarkBtn && !drawerBookmarkBtn.dataset.bound) {
      drawerBookmarkBtn.dataset.bound = 'true';
      drawerBookmarkBtn.addEventListener('click', () => {
        drawerBookmarkBtn.classList.toggle('active');
        showToast(drawerBookmarkBtn.classList.contains('active')
          ? (isStoryMode() ? 'Đã lưu dấu câu chuyện!' : 'Đã lưu dấu nhân vật!')
          : 'Đã bỏ lưu dấu');
      });
    }

    if (drawerDislikeBtn && !drawerDislikeBtn.dataset.bound) {
      drawerDislikeBtn.dataset.bound = 'true';
      drawerDislikeBtn.addEventListener('click', () => {
        drawerDislikeBtn.classList.toggle('active');
        if (drawerDislikeBtn.classList.contains('active')) {
          drawerLikeBtn?.classList.remove('active');
        }
      });
    }
  }

  async function refreshRightDrawer(character, session) {
    if (!character) return;

    if (drawerCharAvatar) {
      const activeMood = session?.relationshipMood || 'Calm';
      drawerCharAvatar.src = resolveCharacterExpressionAvatar(character, activeMood) || 'https://api.dicebear.com/9.x/adventurer/svg?seed=Default';
    }
    if (drawerCharName) {
      drawerCharName.textContent = character.name || 'Character';
    }
    if (drawerCharCreator) {
      drawerCharCreator.textContent = character.creator ? `Người thực hiện @${character.creator}` : 'Người thực hiện @cai_creator';
    }
    if (drawerChatCountLabel) {
      const chatNum = Number(character.interactions ?? character.chats ?? character.chatCount ?? 0);
      drawerChatCountLabel.textContent = formatCount(chatNum) + ' lượt tương tác';
    }
    if (drawerLikeCount) {
      const likesNum = Number(character.likes ?? 0);
      drawerLikeCount.textContent = formatCount(likesNum);
    }
    if (drawerCharStatus) {
      drawerCharStatus.textContent = character.tagline || (character.description ? character.description.slice(0, 100) : '');
    }

    if (selectVoiceLabel) {
      const activeVoiceName = session?.voiceNameOverride || session?.voice_name_override || character?.voiceName || character?.voice_name || '';
      selectVoiceLabel.textContent = activeVoiceName || 'Mặc định';
    }

    bindCommonDrawerActions();

    if (drawerLoreContent) {
      drawerLoreContent.innerHTML = `
        <div style="text-align: center; margin-bottom: 16px;">
          <img src="${escapeHtml(character.avatar || '')}" alt="" style="width: 68px; height: 68px; aspect-ratio: 1 / 1; border-radius: var(--radius-md); object-fit: cover; object-position: center top; border: 1px solid var(--border-strong);" />
          <h3 style="margin-top: 8px; font-family: var(--font-display); font-size: 1.08rem;">${escapeHtml(character.name)}</h3>
          <p style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(character.tagline || '')}</p>
          <div style="display: flex; gap: 6px; justify-content: center; margin-top: 10px;">
            <button class="btn-secondary btn-sm" id="drawer-edit-char-btn" type="button">
              <i class="ph-light ph-sliders"></i> <span>Edit Dossier</span>
            </button>
            <button class="btn-secondary btn-sm" id="drawer-export-chat-btn" type="button">
              <i class="ph-light ph-download-simple"></i> <span>Export JSON</span>
            </button>
          </div>
          ${character.wiki && /^https?:\/\//i.test(character.wiki) ? `<div style="margin-top: 8px;"><a href="${escapeHtml(character.wiki)}" target="_blank" rel="noopener noreferrer" style="color: var(--accent); font-size: 0.76rem; text-decoration: none;">Source Canon Wiki <i class="ph-light ph-arrow-up-right"></i></a></div>` : ''}
        </div>
        ${character.personality ? `<div class="lore-block"><h4>Temperament</h4><p>${escapeHtml(character.personality)}</p></div>` : ''}
        ${character.appearance ? `<div class="lore-block"><h4>Visual Design</h4><p>${escapeHtml(character.appearance)}</p></div>` : ''}
        ${character.abilities ? `<div class="lore-block"><h4>Capabilities</h4><p>${escapeHtml(character.abilities)}</p></div>` : ''}
        ${character.background ? `<div class="lore-block"><h4>Canon Backstory</h4><p>${escapeHtml(character.background)}</p></div>` : ''}
        ${character.speaking_style ? `<div class="lore-block"><h4>Cadence</h4><p>${escapeHtml(character.speaking_style)}</p></div>` : ''}
      `;

      const editBtn = document.getElementById('drawer-edit-char-btn');
      if (editBtn) editBtn.onclick = () => openStudioForEdit(character);

      const exportBtn = document.getElementById('drawer-export-chat-btn');
      if (exportBtn) {
        exportBtn.onclick = () => {
          const blob = new Blob([JSON.stringify({ character, session }, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${character.name.replace(/\s+/g, '_')}_chat.json`;
          a.click();
        };
      }
    }

    // Fetch memories and story summary in a SINGLE call if either panel is active
    let sharedMemData = null;
    if (character && (document.getElementById('drawer-story-chronicle') || drawerMemoriesList)) {
      try {
        sharedMemData = await api.getMemories(character.id, session?.id);
      } catch (err) {
        console.warn('Memory load error:', err);
      }
    }

    if (appState.activeCharacter?.id !== character.id || appState.activeSession?.id !== session?.id) return;

    const drawerStoryChronicle = document.getElementById('drawer-story-chronicle');
    if (drawerStoryChronicle && character) {
      const storySummary = sharedMemData?.storySummary || '';
      drawerStoryChronicle.innerHTML = storySummary
        ? `<div class="story-chronicle-box">
             <div class="story-chronicle-title"><i class="ph-fill ph-book-bookmark"></i> Active Narrative Arc</div>
             <div class="story-chronicle-text">${escapeHtml(storySummary)}</div>
           </div>`
        : `<p style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 12px; font-style: italic;">
             Chronicle active. Narrative milestones are summarized automatically every 12 turns once the scene passes turn 24.
           </p>`;
    }

    if (drawerPinsList && session) {
      const pins = (session.messages || []).filter(m => m.isPinned);
      drawerPinsList.innerHTML = pins.length === 0
        ? `<p style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 12px;">No pinned messages. Use the pin icon on any dialogue turn to lock it in context.</p>`
        : pins.map(p => `
            <div class="memory-item">
              <div><strong>${p.role === 'user' ? 'You' : escapeHtml(character.name)}:</strong> ${escapeHtml(p.content.slice(0, 110))}</div>
            </div>
          `).join('');
    }

    if (drawerMemoriesList) {
      const memories = (sharedMemData?.memories || []).filter(m => m.source !== 'story_summary');
      drawerMemoriesList.innerHTML = memories.length === 0
        ? `<p style="font-size: 0.78rem; color: var(--text-muted);">No custom memories indexed yet.</p>`
        : memories.map(m => `
            <div class="memory-item">
              <div>
                <div>${escapeHtml(m.content)}</div>
                <div style="font-family: var(--font-mono); font-size: 0.65rem; color: var(--text-muted); margin-top: 3px;">SOURCE: ${escapeHtml((m.source || 'conversation').toUpperCase())}${m.evidence ? `<br>From your message: ${escapeHtml(m.evidence)}` : ''}</div>
              </div>
              <button class="msg-tool-btn" data-del-mem="${escapeHtml(m.id)}" type="button" title="Delete memory">
                <i class="ph-light ph-x"></i>
              </button>
            </div>
          `).join('');

      drawerMemoriesList.querySelectorAll('[data-del-mem]').forEach(btn => {
        btn.addEventListener('click', async () => {
          await api.deleteMemory(btn.dataset.delMem);
          await refreshRightDrawer(character, session);
          showToast('Memory removed from SQL.');
        });
      });
    }

    if (drawerSessionsList) {
      const charSessions = Array.isArray(appState.sessions) && appState.sessions.length > 0
        ? appState.sessions.filter(s => s.characterId === character.id)
        : await api.getChatSessions(character.id);
      drawerSessionsList.innerHTML = charSessions.map(s => `
        <div class="memory-item" style="cursor: pointer; ${s.id === session?.id ? 'border-color: var(--accent);' : ''}" data-switch-session="${escapeHtml(s.id)}">
          <div>
            <div style="font-weight: 600; color: var(--text-primary);">${escapeHtml(s.title)} (${s.messageCount} turns)</div>
            <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 2px;">
              ${escapeHtml((s.lastMessage || '').replace(/\*/g, '').slice(0, 70))}
            </div>
            <div style="font-family: var(--font-mono); font-size: 0.65rem; color: var(--text-muted); margin-top: 3px;">
              ${new Date(s.updatedAt).toLocaleString()}
            </div>
          </div>
        </div>
      `).join('');

      drawerSessionsList.querySelectorAll('[data-switch-session]').forEach(item => {
        item.addEventListener('click', () => {
          openChatWithCharacter(character.id, item.dataset.switchSession);
        });
      });
    }
  }

  async function refreshStoryDrawer(story, session) {
    if (!story) return;

    const coverUrl = safeImageUrl(story.coverImage, '/favicon.svg');
    if (drawerCharAvatar) drawerCharAvatar.src = coverUrl;
    if (drawerCharName) drawerCharName.textContent = story.title || 'Story';
    if (drawerCharCreator) {
      const creatorHandle = String(story.creator || '@cai_creator').replace(/^@+/, '');
      drawerCharCreator.textContent = `Creator @${creatorHandle}`;
    }
    if (drawerChatCountLabel) {
      const chatNum = Number(story.interactions ?? 0);
      drawerChatCountLabel.textContent = `${formatCount(chatNum)} turns`;
    }
    if (drawerLikeCount) {
      drawerLikeCount.textContent = formatCount(Number(story.likes ?? 0));
    }
    if (drawerCharStatus) {
      drawerCharStatus.textContent = story.tagline || (story.worldPremise ? story.worldPremise.slice(0, 110) : '');
    }
    if (btnOpenStoryLobby) {
      btnOpenStoryLobby.href = `/story?id=${encodeURIComponent(story.id)}`;
    }

    bindCommonDrawerActions();

    const storyState = session?.narrativeState?.story || {};
    const cast = Array.isArray(story.cast) ? story.cast : [];
    const presentIds = Array.isArray(storyState.presentCastIds) ? storyState.presentCastIds : [];
    const presentNames = Array.isArray(storyState.presentCastNames) ? storyState.presentCastNames : [];
    const npcRelations = storyState.npcRelations && typeof storyState.npcRelations === 'object' ? storyState.npcRelations : {};

    const isPresentMember = (member) =>
      presentIds.includes(member.id) ||
      presentNames.some(n => String(n).toLowerCase() === String(member.name || '').toLowerCase());

    if (storyDrawerCastPanel) {
      const canEditStory = Boolean(
        appState.currentUser &&
        (appState.currentUser.id === story.ownerUserId || appState.currentUser.role === 'admin')
      );
      const headerActionsHtml = `
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <a href="/story?id=${encodeURIComponent(story.id)}" class="btn-secondary btn-sm">
            <i class="ph-light ph-compass"></i> <span>Lobby</span>
          </a>
          ${canEditStory ? `<button type="button" class="btn-secondary btn-sm" id="drawerEditStoryBtn"><i class="ph-light ph-sliders"></i> <span>Edit Universe</span></button>` : ''}
        </div>
      `;
      if (cast.length === 0) {
        storyDrawerCastPanel.innerHTML = `${headerActionsHtml}<p class="story-drawer-empty">No cast members defined yet.</p>`;
      } else {
        const sortedCast = [...cast].sort((a, b) => Number(isPresentMember(b)) - Number(isPresentMember(a)));
        storyDrawerCastPanel.innerHTML = `${headerActionsHtml}${sortedCast.map(member => {
          const present = isPresentMember(member);
          const rel = npcRelations[member.id]
            || npcRelations[member.name]
            || Object.values(npcRelations).find(r => String(r?.name || '').toLowerCase() === String(member.name || '').toLowerCase())
            || null;
          const trust = Number(rel?.trust ?? 0);
          const affinity = Number(rel?.affinity ?? 0);
          const disposition = rel?.disposition || (present ? 'In Scene' : 'Dormant');
          const avatar = member.avatar ? safeImageUrl(member.avatar, '/favicon.svg') : '/favicon.svg';
          const summaryText = rel?.note || member.motivation || member.personality || member.frictionTrigger || '';
          return `
            <div class="story-drawer-card">
              <div class="story-drawer-card-head">
                <div class="story-drawer-cast-head">
                  <img class="story-drawer-cast-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.onerror=null;this.src='/favicon.svg'" />
                  <div>
                    <div class="story-drawer-card-title">${escapeHtml(member.name)}</div>
                    <div class="story-drawer-card-meta">${escapeHtml(member.roleTier || 'cast')} · ${escapeHtml(disposition)}</div>
                  </div>
                </div>
                ${present
                  ? `<span class="story-slash-badge">In scene</span>`
                  : `<button type="button" class="btn-secondary btn-sm" data-summon-cast="${escapeHtml(member.name)}" title="Queue /summon ${escapeHtml(member.name)}">Summon</button>`}
              </div>
              <div class="story-drawer-card-meta">Trust ${trust > 0 ? `+${trust}` : trust} · Affinity ${affinity > 0 ? `+${affinity}` : affinity}</div>
              ${summaryText ? `<div class="story-drawer-card-body">${escapeHtml(summaryText.slice(0, 140))}</div>` : ''}
            </div>
          `;
        }).join('')}`;

        storyDrawerCastPanel.querySelectorAll('[data-summon-cast]').forEach(btn => {
          btn.addEventListener('click', () => {
            if (!chatInput) return;
            chatInput.value = `/summon ${btn.dataset.summonCast} `;
            chatInput.dispatchEvent(new Event('input', { bubbles: true }));
            closeRightDrawer();
            chatInput.focus();
          });
        });
      }

      document.getElementById('drawerEditStoryBtn')?.addEventListener('click', () => {
        openStudioForEdit(story);
      });
    }

    if (storyDrawerEventsPanel) {
      const activeEvents = Array.isArray(storyState.activeEvents) ? storyState.activeEvents : [];
      const canonOverrides = Array.isArray(story.canonOverrides) ? story.canonOverrides : [];
      const sessionOverrides = Array.isArray(session?.storyConfig?.sessionOverrides) ? session.storyConfig.sessionOverrides : [];
      const allOverrides = [
        ...canonOverrides.map(o => ({ ...o, scope: 'Universe' })),
        ...sessionOverrides.map(o => ({ ...o, scope: 'Session' }))
      ];
      const triggered = Array.isArray(storyState.triggeredMilestones) ? storyState.triggeredMilestones : [];
      const arcs = Array.isArray(story.arcs) ? story.arcs : [];
      const activeArc = arcs.find(a => a.id === (storyState.arcId || session?.storyConfig?.startingArcId)) || arcs[0];
      const milestones = Array.isArray(activeArc?.canonMilestones) ? activeArc.canonMilestones : [];
      const eventDeck = Array.isArray(story.eventDeck) ? story.eventDeck : [];
      const lorebooks = Array.isArray(story.lorebooks) ? story.lorebooks : [];

      const activeEventsHtml = activeEvents.length === 0
        ? `<p class="story-drawer-empty">No active plot events right now.</p>`
        : activeEvents.map(ev => `
            <div class="story-drawer-card">
              <div class="story-drawer-card-head">
                <span class="story-drawer-card-title">${escapeHtml(ev.title || 'Event')}</span>
                ${ev.ttlTurns !== undefined ? `<span class="story-drawer-card-meta">${escapeHtml(String(ev.ttlTurns))}t left</span>` : ''}
              </div>
              ${ev.description ? `<div class="story-drawer-card-body">${escapeHtml(ev.description)}</div>` : ''}
            </div>
          `).join('');

      const overridesHtml = allOverrides.length === 0
        ? `<p class="story-drawer-empty">Standard universe rules (no overrides active).</p>`
        : allOverrides.map(ov => {
            const labelMap = {
              delete_event: 'Erased',
              alter_event: 'Rewritten',
              add_fact: 'World Truth',
              alter_relationship: 'Relationship'
            };
            return `
              <div class="story-drawer-card">
                <div class="story-drawer-card-head">
                  <span class="story-drawer-card-title">${escapeHtml(labelMap[ov.type] || ov.type || 'Override')}</span>
                  <span class="story-drawer-card-meta">${escapeHtml(ov.scope)}</span>
                </div>
                ${ov.target ? `<div class="story-drawer-card-meta">Target: ${escapeHtml(ov.target)}</div>` : ''}
                ${ov.replacement ? `<div class="story-drawer-card-body">${escapeHtml(ov.replacement)}</div>` : ''}
              </div>
            `;
          }).join('');

      let timelineHtml = '';
      if (story.originType === 'wiki' && activeArc) {
        timelineHtml = milestones.length === 0
          ? `<p class="story-drawer-empty">Arc: ${escapeHtml(activeArc.title)}</p>`
          : milestones.map(ms => {
              const hit = triggered.includes(ms);
              const overridden = allOverrides.find(o => o.target === ms && (o.type === 'delete_event' || o.type === 'alter_event'));
              const statusText = overridden ? (overridden.type === 'delete_event' ? 'Erased' : 'Altered') : (hit ? 'Triggered' : 'Pending');
              return `
                <div class="story-drawer-card">
                  <div class="story-drawer-card-head">
                    <span class="story-drawer-card-title">${escapeHtml(ms)}</span>
                    <span class="story-drawer-card-meta">${escapeHtml(statusText)}</span>
                  </div>
                </div>
              `;
            }).join('');
      } else {
        timelineHtml = eventDeck.length === 0
          ? (story.worldRules ? `<div class="story-drawer-card"><div class="story-drawer-card-body">${escapeHtml(story.worldRules)}</div></div>` : `<p class="story-drawer-empty">Open sandbox timeline.</p>`)
          : eventDeck.map(seed => `
              <div class="story-drawer-card">
                <div class="story-drawer-card-title">${escapeHtml(seed.title || 'Plot Seed')}</div>
                ${seed.description ? `<div class="story-drawer-card-body">${escapeHtml(seed.description)}</div>` : ''}
              </div>
            `).join('');
      }

      const loreHtml = lorebooks.length === 0
        ? ''
        : `
          <div class="story-drawer-section-label"><i class="ph-light ph-book-bookmark"></i><span>Lorebook Entries (${lorebooks.length})</span></div>
          ${lorebooks.slice(0, 12).map(l => `
            <div class="story-drawer-card">
              <div class="story-drawer-card-head">
                <span class="story-drawer-card-title">${escapeHtml(l.title || 'Entry')}</span>
                <span class="story-drawer-card-meta">${escapeHtml(l.category || 'rule')}</span>
              </div>
              ${l.content ? `<div class="story-drawer-card-body">${escapeHtml(String(l.content).slice(0, 160))}</div>` : ''}
            </div>
          `).join('')}
        `;

      storyDrawerEventsPanel.innerHTML = `
        <div class="story-drawer-section-label"><i class="ph-light ph-lightning"></i><span>Active Scene Events</span></div>
        ${activeEventsHtml}
        <div class="story-drawer-section-label"><i class="ph-light ph-git-branch"></i><span>Canon &amp; Session Overrides</span></div>
        ${overridesHtml}
        <div class="story-drawer-section-label"><i class="ph-light ph-path"></i><span>${story.originType === 'wiki' ? 'Arc Timeline' : 'Event Deck &amp; Rules'}</span></div>
        ${timelineHtml}
        ${loreHtml}
      `;
    }

    if (storyDrawerMemoriesPanel) {
      const pins = (session?.messages || []).filter(m => m.isPinned);
      const directorBeats = (session?.messages || [])
        .filter(m => m.metadata?.directorBeat?.beatType && m.metadata.directorBeat.beatType !== 'none')
        .slice(-8)
        .reverse();
      const storyMemories = Array.isArray(story.memories) ? story.memories : [];

      const pinsHtml = pins.length === 0
        ? `<p class="story-drawer-empty">No pinned turns yet. Pin any message to lock it in story context.</p>`
        : pins.map(p => `
            <div class="story-drawer-card">
              <div class="story-drawer-card-meta">${p.role === 'user' ? 'Player' : escapeHtml(story.title || 'Director')}</div>
              <div class="story-drawer-card-body">${escapeHtml((p.content || '').slice(0, 140))}</div>
            </div>
          `).join('');

      const beatsHtml = directorBeats.length === 0
        ? `<p class="story-drawer-empty">No Director beats triggered yet.</p>`
        : directorBeats.map(m => `
            <div class="story-drawer-card">
              <div class="story-drawer-card-head">
                <span class="story-drawer-card-title">${escapeHtml(m.metadata.directorBeat.label || m.metadata.directorBeat.beatType)}</span>
                <span class="story-drawer-card-meta">${escapeHtml(String(m.metadata.directorBeat.beatType))}</span>
              </div>
              <div class="story-drawer-card-body">${escapeHtml((m.content || '').slice(0, 120))}</div>
            </div>
          `).join('');

      const memEntriesHtml = storyMemories.length === 0
        ? ''
        : `
          <div class="story-drawer-section-label"><i class="ph-light ph-database"></i><span>Recorded Milestones</span></div>
          ${storyMemories.slice(0, 15).map(mem => `
            <div class="story-drawer-card">
              <div class="story-drawer-card-meta">${escapeHtml(String(mem.kind || 'event').toUpperCase())}</div>
              <div class="story-drawer-card-body">${escapeHtml(mem.content || '')}</div>
            </div>
          `).join('')}
        `;

      storyDrawerMemoriesPanel.innerHTML = `
        <div class="story-drawer-section-label"><i class="ph-light ph-push-pin"></i><span>Pinned Context</span></div>
        ${pinsHtml}
        <div class="story-drawer-section-label"><i class="ph-light ph-film-slate"></i><span>Director Beats</span></div>
        ${beatsHtml}
        ${memEntriesHtml}
      `;
    }

    if (drawerSessionsList) {
      let storySessions = [];
      try {
        const allSessions = Array.isArray(appState.sessions) && appState.sessions.length > 0
          ? appState.sessions
          : await api.getChatSessions();
        storySessions = (Array.isArray(allSessions) ? allSessions : []).filter(
          s => (s.mode === 'story' || (!s.characterId && Boolean(s.storyId))) && s.storyId === story.id
        );
      } catch {
        storySessions = [];
      }
      if (appState.activeStory?.id !== story.id) return;
      drawerSessionsList.innerHTML = storySessions.length === 0
        ? `<p class="story-drawer-empty">No other playthroughs yet.</p>`
        : storySessions.map(s => `
            <div class="memory-item" style="cursor: pointer; ${s.id === session?.id ? 'border-color: var(--accent);' : ''}" data-switch-story-session="${escapeHtml(s.id)}">
              <div>
                <div style="font-weight: 600; color: var(--text-primary);">${escapeHtml(s.title || story.title)} (${s.messageCount ?? 0} turns)</div>
                <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 2px;">
                  ${escapeHtml((s.lastMessage || '').replace(/\*/g, '').slice(0, 70))}
                </div>
                <div style="font-family: var(--font-mono); font-size: 0.65rem; color: var(--text-muted); margin-top: 3px;">
                  ${new Date(s.updatedAt || s.createdAt).toLocaleString()}
                </div>
              </div>
            </div>
          `).join('');

      drawerSessionsList.querySelectorAll('[data-switch-story-session]').forEach(item => {
        item.addEventListener('click', () => {
          openChatWithStory(story.id, item.dataset.switchStorySession);
        });
      });
    }
  }

  async function handleAutoPlay() {
    if (isSending || !isStoryMode() || !appState.activeStory || !appState.activeSession) return;
    const story = appState.activeStory;
    const session = appState.activeSession;
    autoAgreePreviousTakes();
    closeSlashPalette(false);

    isSending = true;
    setComposerBusy(true, true);

    const avatarUrl = safeImageUrl(story.coverImage, '/favicon.svg');
    const storyTitle = story.title || 'Story Director';
    const modelRow = document.createElement('div');
    modelRow.className = 'msg-row model';
    modelRow.innerHTML = `
      <img class="msg-avatar is-generating" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(storyTitle)}" onerror="this.onerror=null;this.src='/favicon.svg'" />
      <div class="msg-body">
        <div class="msg-sender-line">
          <span class="msg-sender-name">${escapeHtml(storyTitle)}</span>
        </div>
        <div class="msg-bubble streaming-bubble">
          <span class="stream-text"><em>*The Story Director advances the scene<span class="typing-dots"><span></span><span></span><span></span></span>*</em></span><span class="stream-cursor">▌</span>
        </div>
      </div>
    `;
    streamInner.appendChild(modelRow);
    scrollToBottom();

    const streamTextEl = modelRow.querySelector('.stream-text');
    let accumulatedText = '';
    let isFinished = false;

    try {
      const provider = (!isAdminUser && aiProviderSelect?.value === 'colab_glm') ? 'gemini' : (aiProviderSelect?.value || 'gemini');
      const personaId = chatPersonaSelect?.value || appState.activePersona?.id;
      const historyPayload = (session.messages || []).slice(-60).map(m => ({
        role: m.role,
        content: (m.variants && m.variants[m.selectedVariantIndex]?.text) || m.content
      }));

      const payload = {
        storyId: story.id,
        sessionId: session.id,
        personaId,
        provider,
        ...(provider === 'colab_glm' ? { reasoningLevel: glmReasoningSelect?.value || 'off' } : {}),
        message: '',
        autoPlay: true,
        memory: historyPayload
      };

      const onDirector = (beat) => {
        renderStreamingDirectorBanner(modelRow, beat);
        scrollToBottom();
      };

      const onToken = (token) => {
        setComposerBusy(true, false);
        accumulatedText += token;
        if (streamTextEl) {
          streamTextEl.innerHTML = formatStoryMessageHtml(accumulatedText, appState.activeStory || story, appState.activeSession?.narrativeState?.story || null);
        }
        scrollToBottom();
      };

      const onDone = async (donePayload) => {
        isFinished = true;
        let nextSession = null;
        if ((donePayload.aiMessage || donePayload.response) && appState.activeSession) {
          sessionModel.setSession(appState.activeSession);
          const finalized = sessionModel.applyStreamDone(donePayload, { accumulatedText });
          nextSession = finalized?.session;
        }
        if (!nextSession) {
          nextSession = await api.getChatSession(donePayload.sessionId || session.id);
        }
        appState.activeSession = nextSession;
        renderChatStream(appState.activeStory || story, nextSession);
        renderStoryHud(appState.activeStory || story, nextSession);
        updateLocalSessionPreview(nextSession.id, donePayload.response || accumulatedText);
        refreshStoryDrawer(appState.activeStory || story, nextSession).catch(() => {});

        const lastModelRow = streamInner?.querySelector('.msg-row.model:last-of-type');
        const lastModelBubble = lastModelRow?.querySelector('.msg-bubble');
        if (lastModelBubble) {
          lastModelBubble.classList.add('take-reveal');
        }
      };

      if (typeof api.sendStoryTurnStream === 'function') {
        await api.sendStoryTurnStream(payload, { onDirector, onToken, onDone });
      } else {
        await api.sendChatMessageStream(payload, onToken, onDone, { onDirector });
      }

      if (!isFinished) {
        const updatedSession = await api.getChatSession(session.id);
        appState.activeSession = updatedSession;
        renderChatStream(appState.activeStory || story, updatedSession);
        renderStoryHud(appState.activeStory || story, updatedSession);
        updateLocalSessionPreview(updatedSession.id, accumulatedText);
        refreshStoryDrawer(appState.activeStory || story, updatedSession).catch(() => {});
      }
    } catch (err) {
      try {
        const updatedSession = await api.getChatSession(session.id);
        appState.activeSession = updatedSession;
        renderChatStream(appState.activeStory || story, updatedSession);
        renderStoryHud(appState.activeStory || story, updatedSession);
      } catch {
        modelRow.remove();
      }
      showToast(err.message || 'Auto-Play interrupted.');
    } finally {
      isSending = false;
      setComposerBusy(false);
    }
  }

  function renderSlashPalette(items, headingText = 'Director Commands') {
    if (!storySlashPalette) return;
    slashPaletteItems = items;
    if (!items.length) {
      closeSlashPalette(false);
      return;
    }
    if (slashSelectedIdx < 0 || slashSelectedIdx >= items.length) {
      slashSelectedIdx = 0;
    }

    const headHtml = `<div class="story-slash-palette-head">${escapeHtml(headingText)}</div>`;
    const rowsHtml = items.map((item, idx) => {
      const selected = idx === slashSelectedIdx;
      if (item.kind === 'cast') {
        const avatar = item.avatar ? safeImageUrl(item.avatar, '') : '';
        return `
          <button type="button" class="story-slash-item" role="option" aria-selected="${selected ? 'true' : 'false'}" data-slash-idx="${idx}">
            <span class="story-slash-item-left">
              ${avatar
                ? `<img class="story-slash-item-avatar" src="${escapeHtml(avatar)}" alt="" onerror="this.style.display='none'" />`
                : `<span class="story-cast-pill-initials" aria-hidden="true">${escapeHtml(getInitials(item.name, 'NP'))}</span>`}
              <span class="story-slash-cmd">${escapeHtml(item.name)}</span>
              <span class="story-slash-desc">${escapeHtml(item.roleTier || 'cast')}</span>
            </span>
            <span class="story-slash-badge ${item.isDormant ? 'is-dormant' : ''}">${item.isDormant ? 'Dormant' : 'In scene'}</span>
          </button>
        `;
      }
      return `
        <button type="button" class="story-slash-item" role="option" aria-selected="${selected ? 'true' : 'false'}" data-slash-idx="${idx}">
          <span class="story-slash-item-left">
            <span class="story-slash-cmd">${escapeHtml(item.usage)}</span>
            <span class="story-slash-desc">${escapeHtml(item.desc)}</span>
          </span>
        </button>
      `;
    }).join('');

    storySlashPalette.innerHTML = headHtml + rowsHtml;
    storySlashPalette.classList.remove('hidden');

    storySlashPalette.querySelectorAll('[data-slash-idx]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
      });
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.slashIdx);
        applySlashSelection(idx);
      });
    });
  }

  function moveSlashSelection(delta) {
    if (!slashPaletteItems.length || !storySlashPalette) return;
    slashSelectedIdx = (slashSelectedIdx + delta + slashPaletteItems.length) % slashPaletteItems.length;
    storySlashPalette.querySelectorAll('[data-slash-idx]').forEach((btn, idx) => {
      const selected = idx === slashSelectedIdx;
      btn.setAttribute('aria-selected', String(selected));
      if (selected) btn.scrollIntoView({ block: 'nearest' });
    });
  }

  function applySlashSelection(idx = slashSelectedIdx) {
    const item = slashPaletteItems[idx];
    if (!item || !chatInput) return;

    if (item.kind === 'cast') {
      chatInput.value = `/${item.cmdVerb} ${item.name} `;
      closeSlashPalette(false);
    } else if (item.hasCastAutocomplete) {
      chatInput.value = `${item.cmd} `;
      slashSelectedIdx = 0;
      updateSlashPaletteFromInput(true);
    } else if (item.cmd === '/recap') {
      chatInput.value = '/recap';
      closeSlashPalette(false);
    } else {
      chatInput.value = `${item.cmd} `;
      closeSlashPalette(false);
    }
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 140) + 'px';
    chatInput.focus();
  }

  function updateSlashPaletteFromInput(forceShow = false) {
    if (!isStoryMode() || !chatInput) {
      closeSlashPalette(false);
      return;
    }
    const raw = chatInput.value || '';
    const castMatch = raw.match(/^\/(summon|meanwhile)\s+(.*)$/i) || (raw.match(/^\/(summon|meanwhile)\s+$/i));
    if (castMatch) {
      const verb = castMatch[1].toLowerCase();
      const query = (castMatch[2] || '').trim().toLowerCase();
      const story = appState.activeStory;
      const storyState = appState.activeSession?.narrativeState?.story || {};
      const presentIds = Array.isArray(storyState.presentCastIds) ? storyState.presentCastIds : [];
      const presentNames = Array.isArray(storyState.presentCastNames) ? storyState.presentCastNames : [];
      const cast = Array.isArray(story?.cast) ? story.cast : [];

      const castItems = cast
        .map(member => {
          const isPresent = presentIds.includes(member.id)
            || presentNames.some(n => String(n).toLowerCase() === String(member.name || '').toLowerCase());
          return {
            kind: 'cast',
            cmdVerb: verb,
            name: member.name,
            avatar: member.avatar || '',
            roleTier: member.roleTier || 'cast',
            isDormant: !isPresent
          };
        })
        .filter(c => !query || String(c.name || '').toLowerCase().includes(query))
        .sort((a, b) => Number(b.isDormant) - Number(a.isDormant));

      if (!castItems.length) {
        closeSlashPalette(false);
        return;
      }
      slashSelectedIdx = 0;
      renderSlashPalette(castItems, `Select Cast for /${verb}`);
      return;
    }

    if (raw.startsWith('/') && !raw.includes(' ')) {
      const q = raw.toLowerCase();
      const matched = STORY_SLASH_COMMANDS
        .filter(c => c.cmd.startsWith(q))
        .map(c => ({ kind: 'command', ...c }));
      slashSelectedIdx = 0;
      renderSlashPalette(matched, 'Story Director Commands');
      return;
    }

    if (forceShow && !raw.trim()) {
      slashSelectedIdx = 0;
      renderSlashPalette(
        STORY_SLASH_COMMANDS.map(c => ({ kind: 'command', ...c })),
        'Story Director Commands'
      );
      return;
    }

    closeSlashPalette(false);
  }

  if (addMemoryForm) {
    addMemoryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = newMemoryInput?.value.trim();
      if (!text || !appState.activeCharacter) return;
      try {
        await api.addMemory(appState.activeCharacter.id, text);
        newMemoryInput.value = '';
        await refreshRightDrawer(appState.activeCharacter, appState.activeSession);
        showToast('Indexed fact into character semantic memory.');
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  if (chatInput) {
    chatInput.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(chatInput.scrollHeight, 140) + 'px';
      if (isStoryMode()) {
        updateSlashPaletteFromInput(false);
      }
    });

    chatInput.addEventListener('keydown', (e) => {
      const paletteOpen = isStoryMode() && storySlashPalette && !storySlashPalette.classList.contains('hidden') && slashPaletteItems.length > 0;
      if (paletteOpen) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          moveSlashSelection(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          moveSlashSelection(-1);
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          applySlashSelection(slashSelectedIdx);
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          const val = (chatInput.value || '').trim();
          const selected = slashPaletteItems[slashSelectedIdx];
          const isExactRecap = val.toLowerCase() === '/recap' && selected?.cmd === '/recap';
          const isCompletedCast = selected?.kind === 'cast' && val.toLowerCase() === `/${selected.cmdVerb} ${selected.name}`.toLowerCase();
          if (!isExactRecap && !isCompletedCast) {
            e.preventDefault();
            applySlashSelection(slashSelectedIdx);
            return;
          }
        }
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendOrContinue();
      }
    });
  }

  if (sendBtn) {
    sendBtn.addEventListener('click', () => handleSendOrContinue());
  }

  if (continueBtn) {
    continueBtn.addEventListener('click', () => handleContinueScene());
  }

  if (autoPlayBtn) {
    autoPlayBtn.addEventListener('click', () => handleAutoPlay());
  }

  if (storySlashHintBtn && chatInput) {
    storySlashHintBtn.addEventListener('click', () => {
      if (!isStoryMode()) return;
      const isOpen = storySlashPalette && !storySlashPalette.classList.contains('hidden');
      if (isOpen) {
        closeSlashPalette(true);
        return;
      }
      if (!chatInput.value.trim()) {
        chatInput.value = '/';
      }
      chatInput.focus();
      updateSlashPaletteFromInput(true);
    });
  }

  if (updateCmdBtn && chatInput) {
    updateCmdBtn.addEventListener('click', () => {
      chatInput.value = '/update personality: ';
      chatInput.focus();
    });
  }

  if (newSessionBtn) {
    newSessionBtn.addEventListener('click', () => {
      if (isStoryMode() && appState.activeStory) {
        openChatWithStory(appState.activeStory.id, null, true);
        return;
      }
      if (!appState.activeCharacter) return;
      openChatWithCharacter(appState.activeCharacter.id, null, true);
    });
  }

  return {
    loadAllSessions,
    openChatWithCharacter,
    openChatWithStory,
    toggleHistoryDrawer,
    renderCharacterHistory
  };
}

/**
 * ChatRoomController Class (Frontend OOP Controller for Chat Sessions, Variants & Memories)
 */
export class ChatRoomController {
  constructor(appState, navigateTo, openStudioForEdit, showToast) {
    const controller = initChatModule(appState, navigateTo, openStudioForEdit, showToast);
    this.loadAllSessions = controller.loadAllSessions;
    this.openChatWithCharacter = controller.openChatWithCharacter;
    this.openChatWithStory = controller.openChatWithStory;
    this.toggleHistoryDrawer = controller.toggleHistoryDrawer;
    this.renderCharacterHistory = controller.renderCharacterHistory;
  }
}
