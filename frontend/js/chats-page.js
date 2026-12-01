import { api } from './api.js';
import { initSidebar, showToast, escapeHtml, deduplicateSessionsByCharacter, clearActiveSessionForCharacter } from './common.js';
import { getSessionScopeKey } from './shared/session-store.js';

function safeImageUrl(url, fallback = '/favicon.svg') {
  const raw = String(url || '').trim();
  if (!raw) return fallback;
  if (/^(https?:\/\/|\/(?!\/)|data:image\/)/i.test(raw)) return raw;
  return fallback;
}

class ChatsPageApp {
  constructor() {
    this.grid = document.getElementById('saved-chats-grid');
    this.loadingMarkup = this.grid?.innerHTML;
    this.rawSessions = [];
  }

  async loadSessions() {
    if (!this.grid) return;
    if (this.grid.getAttribute('aria-busy') !== 'true') {
      this.grid.innerHTML = this.loadingMarkup;
    }
    this.grid.setAttribute('aria-busy', 'true');
    try {
      this.rawSessions = await api.getChatSessions();
      this.renderSessions();
    } catch {
      this.grid.innerHTML = `<div class="atlas-chat-state" role="alert">
        <h2>Saved chats are unavailable</h2>
        <p>Check your connection and try again.</p>
        <button class="btn-secondary" type="button">Try again</button>
      </div>`;
      this.grid.querySelector('button').addEventListener('click', () => this.loadSessions());
    } finally {
      this.grid.removeAttribute('aria-busy');
    }
  }

  renderSessions() {
    const sessions = deduplicateSessionsByCharacter(this.rawSessions);
      if (!sessions.length) {
      this.grid.innerHTML = `<div class="atlas-chat-state">
        <h2>No saved chats yet</h2>
        <p>Start a conversation or enter a Story Universe to find it here.</p>
        <div class="atlas-chat-actions">
          <a href="/" class="btn-secondary">Browse characters</a>
          <a href="/stories" class="btn-secondary">Browse stories</a>
        </div>
      </div>`;
      return;
    }

    this.grid.innerHTML = sessions.map(s => {
      const isStory = s.mode === 'story' || (!s.characterId && Boolean(s.storyId));
      const preview = (s.lastMessage || 'Scene opened.').replace(/\*/g, '');
      const updated = new Date(s.updatedAt || s.createdAt).toLocaleDateString();
      const threadLabel = s.threadCount > 1 ? ` · ${s.threadCount} threads` : '';
      const scopeKey = getSessionScopeKey(s) || (isStory ? `story:${s.storyId}` : s.characterId);

      if (isStory) {
        const href = s.storyId
          ? `/chat?story=${encodeURIComponent(s.storyId)}&session=${encodeURIComponent(s.id)}`
          : `/chat?session=${encodeURIComponent(s.id)}`;
        const storyDisplayTitle = s.storyTitle || s.title || 'Story';
        const storyCover = safeImageUrl(s.storyCoverImage, '/favicon.svg');
        const originLabel = s.storyOriginType === 'wiki'
          ? 'Wiki Universe'
          : s.storyOriginType === 'original'
            ? 'Original'
            : 'Story';
        return `<article class="atlas-saved-entry" data-session-mode="story">
        <img class="atlas-saved-avatar" src="${escapeHtml(storyCover)}" alt="" onerror="this.onerror=null;this.src='/favicon.svg'" />
        <div class="atlas-saved-text">
          <h2><a href="${href}">${escapeHtml(storyDisplayTitle)}</a></h2>
          <p class="atlas-saved-meta"><span class="story-origin-badge" data-origin="${escapeHtml(s.storyOriginType || 'story')}">${escapeHtml(originLabel)}</span> · ${s.messageCount ?? 0} messages${threadLabel} · ${escapeHtml(updated)}</p>
          <p class="atlas-saved-preview">${escapeHtml(preview)}</p>
        </div>
        <div class="atlas-saved-actions">
          <a href="${href}" class="btn-secondary btn-sm">Resume <i class="ph-light ph-arrow-right" aria-hidden="true"></i></a>
          <button class="icon-btn" data-del-session="${escapeHtml(s.id)}" data-scope-key="${escapeHtml(scopeKey || '')}" type="button" aria-label="Delete chat">
            <i class="ph-light ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </article>`;
      }

      const href = `/chat?id=${encodeURIComponent(s.characterId)}&session=${encodeURIComponent(s.id)}`;
      const charAvatar = safeImageUrl(s.characterAvatar, '/favicon.svg');
      return `<article class="atlas-saved-entry">
        <img class="atlas-saved-avatar" src="${escapeHtml(charAvatar)}" alt="" onerror="this.onerror=null;this.src='/favicon.svg'" />
        <div class="atlas-saved-text">
          <h2><a href="${href}">${escapeHtml(s.characterName || s.title || 'Character')}</a></h2>
          <p class="atlas-saved-meta">${s.messageCount ?? 0} messages${threadLabel} · ${escapeHtml(updated)}</p>
          <p class="atlas-saved-preview">${escapeHtml(preview)}</p>
        </div>
        <div class="atlas-saved-actions">
          <a href="${href}" class="btn-secondary btn-sm">Resume <i class="ph-light ph-arrow-right" aria-hidden="true"></i></a>
          <button class="icon-btn" data-del-session="${escapeHtml(s.id)}" data-char-id="${escapeHtml(s.characterId || '')}" data-scope-key="${escapeHtml(scopeKey || '')}" type="button" aria-label="Delete chat">
            <i class="ph-light ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </article>`;
    }).join('');

    this.grid.querySelectorAll('[data-del-session]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Permanently delete this saved chat?')) return;
        btn.disabled = true;
        const sessionId = btn.dataset.delSession;
        const scopeKey = btn.dataset.scopeKey || btn.dataset.charId;
        try {
          await api.deleteChatSession(sessionId);
          this.rawSessions = this.rawSessions.filter(s => s.id !== sessionId);
          clearActiveSessionForCharacter(scopeKey, sessionId);
          const entry = btn.closest('article');
          const entries = Array.from(this.grid.querySelectorAll('article'));
          const deletedIndex = Math.max(0, entries.indexOf(entry));
          this.renderSessions();
          const remaining = this.grid.querySelectorAll('article');
          const focusTarget = remaining[Math.min(deletedIndex, remaining.length - 1)]?.querySelector('a') || this.grid.querySelector('a');
          focusTarget?.focus();
          showToast('Chat deleted.');
          await initSidebar('chats');
        } catch (err) {
          showToast(err.message);
          btn.disabled = false;
        }
      });
    });
  }

  async init() {
    const currentUser = await api.getCurrentUser();
    if (!currentUser) {
      window.location.href = '/auth?mode=signin&return=/chats';
      return;
    }
    await Promise.allSettled([initSidebar('chats'), this.loadSessions()]);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new ChatsPageApp();
  app.init();
});
