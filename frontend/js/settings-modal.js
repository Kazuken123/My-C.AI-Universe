import { api } from './api.js';
import { escapeHtml, isSafeImageSrc, showToast } from './common.js';

const AVATAR_PRESETS = ['👤', '🚀', '🌟', '🛡️', '⚔️', '🎭', '🧙', '🐺'];

let modalBackdrop = null;
let currentUser = null;
let activePersona = null;
let activeTab = 'account';
let lastFocusedEl = null;
let delegatedBound = false;

function ensureCropperStyles() {
  if (typeof document === 'undefined') return;
  if (document.querySelector('link[href*="/css/cropper.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/css/cropper.css';
  document.head.appendChild(link);
}

function renderAvatarInto(el, avatarValue) {
  if (!el) return;
  const val = String(avatarValue || '').trim() || '👤';
  if (isSafeImageSrc(val)) {
    el.innerHTML = `<img src="${escapeHtml(val)}" alt="Avatar" />`;
  } else {
    el.textContent = val;
  }
}

function setModalAlert(message, type = 'error') {
  const alertEl = modalBackdrop?.querySelector('#settingsModalAlert');
  if (!alertEl) return;
  if (!message) {
    alertEl.textContent = '';
    alertEl.hidden = true;
    alertEl.className = 'settings-modal-alert';
    return;
  }
  alertEl.textContent = message;
  alertEl.className = `settings-modal-alert ${type}`;
  alertEl.hidden = false;
}

function setActiveTab(tab) {
  activeTab = tab === 'persona' ? 'persona' : 'account';
  if (!modalBackdrop) return;
  modalBackdrop.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    const isSelected = btn.getAttribute('data-settings-tab') === activeTab;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-selected', String(isSelected));
  });
  modalBackdrop.querySelectorAll('[data-settings-panel]').forEach((panel) => {
    panel.hidden = panel.getAttribute('data-settings-panel') !== activeTab;
  });
}

function syncSidebarAccountDom(user, persona) {
  if (user) {
    const nameEl = document.getElementById('authUserName');
    const handleEl = document.getElementById('authUserHandle');
    const avatarEl = document.getElementById('authUserAvatar');
    if (nameEl) nameEl.textContent = user.displayName || user.username || 'User';
    if (handleEl) handleEl.textContent = `@${user.username || 'user'}`;
    if (avatarEl) renderAvatarInto(avatarEl, user.avatar || '👤');
  }
  if (persona) {
    const personaNameEl = document.getElementById('sidebar-persona-name');
    const personaEmojiEl = document.getElementById('sidebar-persona-emoji');
    if (personaNameEl) personaNameEl.textContent = persona.name || 'Traveler';
    if (personaEmojiEl) {
      const glyph = String(persona.avatar || '').trim();
      if (isSafeImageSrc(glyph)) {
        personaEmojiEl.innerHTML = `<img src="${escapeHtml(glyph)}" alt="" class="persona-avatar-image" />`;
      } else {
        personaEmojiEl.textContent = glyph || (persona.name || 'TR').slice(0, 2).toUpperCase();
      }
    }
  }
  window.dispatchEvent(new CustomEvent('cai:profile-updated', { detail: { user, persona } }));
}

function buildModal() {
  if (modalBackdrop) return modalBackdrop;

  const backdrop = document.createElement('div');
  backdrop.id = 'globalSettingsModal';
  backdrop.className = 'settings-modal-backdrop';
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'presentation');

  backdrop.innerHTML = `
    <div class="settings-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="settingsModalTitle">
      <header class="settings-modal-header">
        <div class="settings-modal-title-group">
          <span class="settings-modal-icon" aria-hidden="true">
            <i class="ph-light ph-gear"></i>
          </span>
          <div>
            <h2 class="settings-modal-title" id="settingsModalTitle">Settings</h2>
            <p class="settings-modal-subtitle">Account identity &amp; active roleplay persona</p>
          </div>
        </div>
        <button type="button" class="settings-modal-close" id="settingsModalCloseBtn" aria-label="Close Settings">
          <i class="ph-light ph-x"></i>
        </button>
      </header>

      <div id="settingsModalGuestView" class="settings-modal-body" hidden>
        <div class="settings-modal-guest">
          <span class="settings-modal-icon" aria-hidden="true" style="width:44px;height:44px;font-size:1.35rem;">
            <i class="ph-light ph-user-circle"></i>
          </span>
          <p>Sign in to customize your display name, avatar, username handle, and active roleplay persona.</p>
          <a href="/auth" id="settingsModalSignInLink" class="btn-island">
            <span>Sign In / Register</span>
            <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-arrow-right"></i></span>
          </a>
        </div>
      </div>

      <div id="settingsModalAuthView">
        <div class="settings-modal-tabs" role="tablist" aria-label="Settings sections">
          <button type="button" class="settings-modal-tab active" role="tab" aria-selected="true" data-settings-tab="account">
            <i class="ph-light ph-user"></i>
            <span>Account</span>
          </button>
          <button type="button" class="settings-modal-tab" role="tab" aria-selected="false" data-settings-tab="persona">
            <i class="ph-light ph-identification-card"></i>
            <span>Active Persona</span>
          </button>
        </div>

        <form id="settingsModalForm" novalidate>
          <div class="settings-modal-body">
            <div class="settings-modal-alert" id="settingsModalAlert" role="alert" hidden></div>

            <div class="settings-modal-panel" data-settings-panel="account">
              <div class="settings-modal-field" style="margin-bottom: 14px;">
                <label for="settingsAvatarInput">Account Avatar</label>
                <div class="settings-modal-avatar-row">
                  <div class="settings-modal-avatar-preview" id="settingsAvatarPreview" role="button" tabindex="0" title="Click to upload and crop photo">👤</div>
                  <div class="settings-modal-avatar-controls">
                    <input type="text" id="settingsAvatarInput" placeholder="Image URL or emoji symbol" />
                    <button type="button" class="btn-secondary" id="settingsUploadAvatarBtn" style="white-space: nowrap; flex-shrink: 0; padding: 0 12px; gap: 6px; display: inline-flex; align-items: center; border-radius: 9px; font-size: 0.78rem;">
                      <i class="ph-light ph-crop"></i>
                      <span>Upload &amp; Crop</span>
                    </button>
                  </div>
                </div>
                <div class="settings-modal-presets" id="settingsAvatarPresets">
                  ${AVATAR_PRESETS.map((emoji) => `<button type="button" class="settings-modal-preset-btn" data-avatar-preset="${emoji}">${emoji}</button>`).join('')}
                </div>
              </div>

              <div class="settings-modal-grid">
                <div class="settings-modal-field">
                  <label for="settingsDisplayName">Display Name</label>
                  <input type="text" id="settingsDisplayName" placeholder="e.g. Commander Shepard" required maxlength="50" autocomplete="name" />
                  <span class="settings-modal-hint">How characters address you in dialogue.</span>
                </div>
                <div class="settings-modal-field">
                  <label for="settingsUsername">Username Handle</label>
                  <input type="text" id="settingsUsername" placeholder="e.g. nova_pilot" required pattern="[a-zA-Z0-9_]{3,25}" autocomplete="username" />
                  <span class="settings-modal-hint">3–25 letters, numbers, or underscores.</span>
                </div>
              </div>
            </div>

            <div class="settings-modal-panel" data-settings-panel="persona" hidden>
              <div class="settings-modal-grid" style="margin-bottom: 12px;">
                <div class="settings-modal-field">
                  <label for="settingsPersonaName">Persona Name</label>
                  <input type="text" id="settingsPersonaName" placeholder="e.g. Galactic Commander" required maxlength="50" />
                </div>
                <div class="settings-modal-field">
                  <label for="settingsPersonaAvatar">Persona Glyph</label>
                  <input type="text" id="settingsPersonaAvatar" placeholder="GC" maxlength="4" style="font-family: var(--font-mono); font-weight: 700;" />
                  <span class="settings-modal-hint">Monogram or emoji shown on your badge.</span>
                </div>
              </div>
              <div class="settings-modal-field">
                <label for="settingsPersonaDesc">Backstory &amp; Roleplay Traits</label>
                <textarea id="settingsPersonaDesc" rows="4" placeholder="Describe who you are in roleplay scenes so AI characters adapt naturally."></textarea>
              </div>
            </div>
          </div>

          <footer class="settings-modal-footer">
            <div class="settings-modal-footer-links">
              <a href="/personas" class="settings-modal-link">
                <i class="ph-light ph-identification-card"></i>
                <span>All Personas</span>
              </a>
              <a href="/profile-setup" class="settings-modal-link">
                <i class="ph-light ph-arrow-square-out"></i>
                <span>Full Page</span>
              </a>
            </div>
            <div class="settings-modal-footer-actions">
              <button type="button" class="btn-secondary" id="settingsModalCancelBtn" style="padding: 8px 14px; border-radius: 9px; font-size: 0.82rem;">Cancel</button>
              <button type="submit" class="btn-island" id="settingsModalSaveBtn" style="padding: 7px 14px; font-size: 0.82rem;">
                <span>Save Changes</span>
                <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-check"></i></span>
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  modalBackdrop = backdrop;

  const closeBtn = backdrop.querySelector('#settingsModalCloseBtn');
  const cancelBtn = backdrop.querySelector('#settingsModalCancelBtn');
  const form = backdrop.querySelector('#settingsModalForm');
  const avatarInput = backdrop.querySelector('#settingsAvatarInput');
  const avatarPreview = backdrop.querySelector('#settingsAvatarPreview');
  const uploadBtn = backdrop.querySelector('#settingsUploadAvatarBtn');

  closeBtn?.addEventListener('click', () => closeSettingsModal());
  cancelBtn?.addEventListener('click', () => closeSettingsModal());

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeSettingsModal();
  });

  backdrop.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveTab(btn.getAttribute('data-settings-tab') || 'account');
    });
  });

  const updatePreview = () => {
    renderAvatarInto(avatarPreview, avatarInput?.value || '👤');
  };

  avatarInput?.addEventListener('input', updatePreview);

  backdrop.querySelectorAll('[data-avatar-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-avatar-preset');
      if (avatarInput && val) {
        avatarInput.value = val;
        updatePreview();
      }
    });
  });

  const launchCropper = async () => {
    try {
      ensureCropperStyles();
      const { openImageCropper } = await import('./cropper.js');
      const currentVal = avatarInput?.value.trim() || '';
      const initial = isSafeImageSrc(currentVal) ? currentVal : null;
      openImageCropper({
        initialImage: initial,
        title: 'Profile Avatar Framing',
        shape: 'circle',
        onCrop: ({ url }) => {
          if (avatarInput) {
            avatarInput.value = url;
            updatePreview();
          }
        },
      });
    } catch (err) {
      setModalAlert(err?.message || 'Unable to open avatar cropper.');
    }
  };

  uploadBtn?.addEventListener('click', launchCropper);
  avatarPreview?.addEventListener('click', launchCropper);
  avatarPreview?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      launchCropper();
    }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setModalAlert('');

    const displayName = backdrop.querySelector('#settingsDisplayName')?.value.trim() || '';
    const username = (backdrop.querySelector('#settingsUsername')?.value.trim() || '').toLowerCase();
    const avatar = avatarInput?.value.trim() || '👤';

    const personaName = backdrop.querySelector('#settingsPersonaName')?.value.trim() || '';
    const personaAvatar = (backdrop.querySelector('#settingsPersonaAvatar')?.value.trim() || 'TR').toUpperCase();
    const personaDesc = backdrop.querySelector('#settingsPersonaDesc')?.value.trim() || '';

    if (!displayName) {
      setActiveTab('account');
      setModalAlert('Display name is required.');
      return;
    }
    if (!username || !/^[a-zA-Z0-9_]{3,25}$/.test(username)) {
      setActiveTab('account');
      setModalAlert('Username must be 3–25 characters (letters, numbers, underscores).');
      return;
    }
    if (!personaName) {
      setActiveTab('persona');
      setModalAlert('Persona name is required.');
      return;
    }

    const saveBtn = backdrop.querySelector('#settingsModalSaveBtn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.style.opacity = '0.6';
    }

    try {
      const updatedUserRes = await api.updateProfile({ displayName, username, avatar });
      const updatedUser = updatedUserRes?.user || { ...currentUser, displayName, username, avatar };
      currentUser = updatedUser;

      let updatedPersona = activePersona;
      if (activePersona?.id) {
        const personaRes = await api.updatePersona(activePersona.id, {
          name: personaName,
          avatar: personaAvatar,
          description: personaDesc,
          isDefault: true,
        });
        updatedPersona = personaRes?.persona || { ...activePersona, name: personaName, avatar: personaAvatar, description: personaDesc };
      } else {
        const personaRes = await api.createPersona({
          name: personaName,
          avatar: personaAvatar,
          description: personaDesc,
          isDefault: true,
        });
        updatedPersona = personaRes?.persona || { name: personaName, avatar: personaAvatar, description: personaDesc };
      }
      activePersona = updatedPersona;

      syncSidebarAccountDom(updatedUser, updatedPersona);
      showToast('Settings saved', 'success');
      closeSettingsModal();
    } catch (err) {
      setModalAlert(err?.message || 'Failed to save settings.');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.style.opacity = '';
      }
    }
  });

  return backdrop;
}

async function hydrateSettingsData() {
  if (!modalBackdrop) return;
  const guestView = modalBackdrop.querySelector('#settingsModalGuestView');
  const authView = modalBackdrop.querySelector('#settingsModalAuthView');
  const signInLink = modalBackdrop.querySelector('#settingsModalSignInLink');

  setModalAlert('');

  if (!api.getToken()) {
    if (guestView) guestView.hidden = false;
    if (authView) authView.hidden = true;
    if (signInLink) {
      const ret = window.location.pathname + window.location.search;
      signInLink.setAttribute('href', `/auth?mode=signin&return=${encodeURIComponent(ret)}`);
    }
    return;
  }

  if (guestView) guestView.hidden = true;
  if (authView) authView.hidden = false;

  try {
    const [user, personas] = await Promise.all([
      api.getCurrentUser(),
      api.getPersonas().catch(() => []),
    ]);

    if (!user) {
      if (guestView) guestView.hidden = false;
      if (authView) authView.hidden = true;
      return;
    }

    currentUser = user;
    activePersona = Array.isArray(personas) && personas.length > 0
      ? (personas.find((p) => p.isDefault) || personas[0])
      : null;

    const displayNameInput = modalBackdrop.querySelector('#settingsDisplayName');
    const usernameInput = modalBackdrop.querySelector('#settingsUsername');
    const avatarInput = modalBackdrop.querySelector('#settingsAvatarInput');
    const avatarPreview = modalBackdrop.querySelector('#settingsAvatarPreview');

    if (displayNameInput) displayNameInput.value = user.displayName || user.username || '';
    if (usernameInput) usernameInput.value = user.username || '';
    if (avatarInput) avatarInput.value = user.avatar || '👤';
    renderAvatarInto(avatarPreview, user.avatar || '👤');

    const personaNameInput = modalBackdrop.querySelector('#settingsPersonaName');
    const personaAvatarInput = modalBackdrop.querySelector('#settingsPersonaAvatar');
    const personaDescInput = modalBackdrop.querySelector('#settingsPersonaDesc');

    if (activePersona) {
      if (personaNameInput) personaNameInput.value = activePersona.name || '';
      if (personaAvatarInput) personaAvatarInput.value = activePersona.avatar || '';
      if (personaDescInput) personaDescInput.value = activePersona.description || '';
    } else {
      const defaultName = user.displayName || 'Traveler';
      if (personaNameInput) personaNameInput.value = defaultName;
      if (personaAvatarInput) {
        personaAvatarInput.value = defaultName.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase() || 'TR';
      }
      if (personaDescInput) {
        personaDescInput.value = `Roleplay persona for @${user.username}.`;
      }
    }
  } catch (err) {
    setModalAlert(err?.message || 'Failed to load settings.');
  }
}

function handleEscapeKey(e) {
  if (e.key === 'Escape' && modalBackdrop && !modalBackdrop.hidden) {
    e.preventDefault();
    closeSettingsModal();
  }
}

export async function openSettingsModal({ tab = 'account' } = {}) {
  const backdrop = buildModal();
  lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  setActiveTab(tab);
  backdrop.hidden = false;
  document.body.classList.add('settings-modal-open');
  document.addEventListener('keydown', handleEscapeKey);

  // Close mobile sidebar drawer if open so modal sits cleanly on top
  document.querySelector('.sidebar.mobile-open')?.classList.remove('mobile-open');
  document.getElementById('sidebarBackdrop')?.classList.remove('active');
  document.getElementById('mobileSidebarBackdrop')?.classList.remove('active');
  document.body.classList.remove('mobile-drawer-locked');

  await hydrateSettingsData();

  const focusTarget = backdrop.querySelector('#settingsModalCloseBtn');
  focusTarget?.focus();
}

export function closeSettingsModal() {
  if (!modalBackdrop) return;
  modalBackdrop.hidden = true;
  document.body.classList.remove('settings-modal-open');
  document.removeEventListener('keydown', handleEscapeKey);
  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    lastFocusedEl.focus();
  }
  lastFocusedEl = null;
}

export function initSettingsModal() {
  if (typeof document === 'undefined' || delegatedBound) return;
  delegatedBound = true;

  document.addEventListener('click', (e) => {
    const trigger = e.target?.closest?.('.sidebar-settings-link, [data-open-settings]');
    if (!trigger) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
    e.preventDefault();
    e.stopPropagation();
    const tab = trigger.getAttribute('data-settings-tab') || 'account';
    openSettingsModal({ tab });
  });
}
