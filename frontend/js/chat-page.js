import { api } from './api.js';
import { initSidebar, showToast, initCustomSelects, escapeHtml } from './common.js';
import { initChatModule } from './chat.js';

class ChatPageApp {
  constructor() {
    this.state = {
      currentUser: null,
      characters: [],
      sessions: [],
      personas: [],
      activePersona: null,
      activeCharacter: null,
      activeStory: null,
      activeSession: null
    };
    this.chatController = null;
  }

  async init() {
    // Restrict chat access strictly to authenticated users with an account
    const currentUser = await api.getCurrentUser();
    if (!currentUser) {
      const returnUrl = window.location.pathname + window.location.search;
      window.location.href = `/auth?mode=signin&return=${encodeURIComponent(returnUrl)}`;
      return;
    }
    this.state.currentUser = currentUser;

    await initSidebar('chats');

    // Load initial personas for persona dropdown
    try {
      this.state.personas = await api.getPersonas();
      this.state.activePersona = this.state.personas.find(p => p.isDefault) || this.state.personas[0];
      const personaSelect = document.getElementById('chatPersonaSelect');
      if (personaSelect) {
        personaSelect.innerHTML = this.state.personas.map(p => `
          <option value="${escapeHtml(p.id)}" ${p.isDefault ? 'selected' : ''}>${escapeHtml(p.name)}</option>
        `).join('');
        initCustomSelects(personaSelect.closest('.select-wrap') || document);
      }

      // Synchronize in-page persona selection when switched via sidebar quick-switcher
      window.addEventListener('persona-switched', (evt) => {
        if (evt.detail) {
          this.state.activePersona = evt.detail;
          const select = document.getElementById('chatPersonaSelect');
          if (select) {
            select.value = evt.detail.id;
            initCustomSelects(select.closest('.select-wrap') || document);
          }
        }
      });
    } catch (err) {
      console.warn('Could not load personas for chat:', err);
    }

    const navFn = (target) => {
      if (target === 'discover') window.location.href = '/';
      else if (target === 'stories') window.location.href = '/stories';
      else if (target === 'create') window.location.href = '/create';
      else if (target === 'chats') window.location.href = '/chats';
      else if (target === 'personas') window.location.href = '/personas';
    };

    const editFn = (item) => {
      if (!item?.id) return;
      if (item.originType || (this.state.activeStory && this.state.activeStory.id === item.id)) {
        window.location.href = `/create-story?id=${encodeURIComponent(item.id)}`;
        return;
      }
      window.location.href = `/create?id=${encodeURIComponent(item.id)}`;
    };

    this.chatController = initChatModule(
      this.state,
      navFn,
      editFn,
      showToast
    );

    const params = new URLSearchParams(window.location.search);
    const charId = params.get('id');
    const storyId = params.get('story');
    const sessionId = params.get('session');

    const opener = params.get('opener')?.trim().slice(0, 1000);
    const input = document.getElementById('chatInput');
    if (opener && input && !input.value) {
      input.value = opener;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const url = new URL(window.location.href);
      url.searchParams.delete('opener');
      window.history.replaceState(window.history.state, '', url);
    }

    if (storyId) {
      await this.chatController.openChatWithStory(storyId, sessionId);
    } else if (charId) {
      await this.chatController.openChatWithCharacter(charId, sessionId);
    } else if (sessionId) {
      try {
        const sess = await api.getChatSession(sessionId);
        if (sess && (sess.mode === 'story' || (!sess.characterId && sess.storyId))) {
          await this.chatController.openChatWithStory(sess.storyId, sess.id, false, sess);
        } else if (sess?.characterId) {
          await this.chatController.openChatWithCharacter(sess.characterId, sess.id);
        } else {
          this.renderStartupError();
        }
      } catch (err) {
        this.renderStartupError();
      }
    } else {
      // Find latest character or fallback to first seeded character
      try {
        const chars = await api.getCharacters();
        if (chars && chars.length > 0) {
          await this.chatController.openChatWithCharacter(chars[0].id);
        } else {
          showToast('No characters registered. Redirecting to Studio...');
          setTimeout(() => {
            window.location.href = '/create';
          }, 1200);
        }
      } catch (err) {
        this.renderStartupError();
      }
    }
  }
  renderStartupError() {
    const stream = document.getElementById('chat-stream-inner');
    if (!stream) return;
    stream.removeAttribute('aria-busy');
    stream.innerHTML = `<div class="atlas-chat-state" role="alert">
      <h2>Could not open chat</h2>
      <p>Could not load the character directory.</p>
      <button type="button" class="btn-secondary">Try again</button>
      <a href="/" class="btn-secondary">Browse characters</a>
    </div>`;
    stream.querySelector('button').addEventListener('click', () => window.location.reload());
  }

}

document.addEventListener('DOMContentLoaded', () => {
  const app = new ChatPageApp();
  app.init().catch(error => {
    console.error('Could not initialize chat:', error);
    app.renderStartupError();
  });
});
