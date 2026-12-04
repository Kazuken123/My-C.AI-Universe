import { api } from './api.js';
import { playableStoryCast, storySignInUrl } from './shared/story-role.js';
import {
  initSidebar,
  showToast,
  escapeHtml,
  formatCount,
  isSafeImageSrc,
  bindSpotlightHover,
  initCustomSelects,
  clearActiveSessionForStory,
} from './common.js';

function makeLobbyOverrideId() {
  return `sov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const STRICTNESS_OPTIONS = [
  {
    id: 'faithful',
    title: 'Faithful',
    desc: 'Follows wiki canon & creator overrides closely unless you directly intervene.',
  },
  {
    id: 'butterfly',
    title: 'Butterfly Effect',
    desc: 'Starts from canon + creator overrides, then ripples dynamically from your actions.',
  },
  {
    id: 'au',
    title: 'Full AU',
    desc: 'Freeform alternate universe — any canon trajectory can break immediately.',
  },
];

class StoryLobbyApp {
  constructor() {
    this.loadStatus = document.getElementById('lobby-load-status');
    this.root = document.getElementById('story-lobby-root');

    this.storyId = null;
    this.story = null;
    this.currentUser = null;
    this.personas = [];
    this.existingSessions = [];

    this.startingArcId = null;
    this.playerRoleType = 'oc'; // 'oc' | 'canon'
    this.canonCastId = null;
    this.canonStrictness = 'butterfly';
    this.openingHookIndex = 0;
    this.personaId = '';
    this.provider = 'gemini';
    this.glmStatus = null;
    this.sessionOverrides = [];
    this.isLaunching = false;
    this.isDeletingStory = false;
  }

  revealLobby() {
    if (this.loadStatus) this.loadStatus.hidden = true;
    if (this.root) this.root.hidden = false;
  }

  showLoadError(message, showAuth = false) {
    if (!this.loadStatus) return;
    this.loadStatus.hidden = false;
    const ret = window.location.pathname + window.location.search;
    this.loadStatus.innerHTML = `
      <div class="story-inline-alert" role="alert">
        <span>${escapeHtml(message)}</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${showAuth ? `<a class="btn-island btn-sm" href="/auth?mode=signin&return=${encodeURIComponent(ret)}">Sign In</a>` : ''}
          <button type="button" class="btn-secondary btn-sm" id="btnRetryLobbyLoad">Try Again</button>
          <a class="btn-ghost btn-sm" href="/stories">Back to Stories</a>
        </div>
      </div>
    `;
    this.loadStatus.querySelector('#btnRetryLobbyLoad')?.addEventListener('click', () => this.loadData());
  }

  canModifyStory() {
    if (!this.currentUser || !this.story) return false;
    if (this.currentUser.role === 'admin') return true;
    if (this.story.ownerUserId && this.story.ownerUserId === this.currentUser.id) return true;
    return false;
  }

  getPlayableCanonCast() {
    const cast = Array.isArray(this.story?.cast) ? this.story.cast : [];
    return playableStoryCast(cast);
  }

  getArcOverridesCount(arc) {
    const overrides = Array.isArray(this.story?.canonOverrides) ? this.story.canonOverrides : [];
    if (!arc || overrides.length === 0) return 0;
    const milestones = new Set((arc.canonMilestones || []).map(m => String(m || '').trim()));
    return overrides.filter(ov => {
      if (ov.note && ov.note.trim() === String(arc.title || '').trim()) return true;
      return milestones.has(String(ov.target || '').trim());
    }).length;
  }

  getMilestoneOverride(milestoneText) {
    const target = String(milestoneText || '').trim();
    const overrides = Array.isArray(this.story?.canonOverrides) ? this.story.canonOverrides : [];
    return overrides.find(ov => (ov.type === 'delete_event' || ov.type === 'alter_event') && String(ov.target || '').trim() === target) || null;
  }

  render() {
    if (!this.root || !this.story) return;
    const s = this.story;
    const isWiki = s.originType === 'wiki';
    const safeCover = isSafeImageSrc(s.coverImage) ? s.coverImage : '/favicon.svg';
    const tags = Array.isArray(s.genreTags) ? s.genreTags : [];
    const canModify = this.canModifyStory();
    const wikiUrlSafe = s.wikiSourceUrl && /^https?:\/\//i.test(s.wikiSourceUrl) ? s.wikiSourceUrl : '';

    this.root.innerHTML = `
      <section class="story-lobby-hero ${isWiki ? 'is-wiki' : ''}" aria-label="Story Overview">
        <div class="story-lobby-cover">
          <img src="${escapeHtml(safeCover)}" alt="${escapeHtml(s.title)}" width="220" height="280" onerror="this.onerror=null;this.src='/favicon.svg'" />
        </div>
        <div class="story-lobby-hero-copy">
          <div>
            <div class="story-lobby-badges" style="margin-bottom:10px;">
              <span class="story-origin-badge ${isWiki ? 'is-wiki' : 'is-original'}">${isWiki ? 'Wiki Universe' : 'Original Story'}</span>
              ${s.visibility === 'draft' ? '<span class="mono-tag">Draft</span>' : ''}
              <span class="mono-tag">By ${escapeHtml(s.creator || '@community')}</span>
              <span class="mono-tag">${formatCount(s.interactions || 0)} plays</span>
              <span class="mono-tag">${Array.isArray(s.cast) ? s.cast.length : 0} cast</span>
            </div>
            <h1 class="view-title" style="margin:0 0 8px;">${escapeHtml(s.title)}</h1>
            <p class="view-subtitle" style="margin:0 0 12px;">${escapeHtml(s.tagline || s.worldPremise || 'Enter this universe and shape its unfolding scenes.')}</p>
            <div class="cai-card-tags" style="margin-bottom:8px;">
              ${tags.map(t => `<span class="tag-badge">${escapeHtml(t)}</span>`).join('')}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button type="button" class="btn-secondary btn-sm" id="btnLobbyLikeStory" aria-pressed="${Boolean(s.isLiked)}">
              <i class="${s.isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart'}"></i>
              <span>Like (${formatCount(s.likes || 0)})</span>
            </button>
            ${wikiUrlSafe ? `
              <a href="${escapeHtml(wikiUrlSafe)}" target="_blank" rel="noopener noreferrer" class="btn-ghost btn-sm">
                <i class="ph-light ph-arrow-square-out"></i>
                <span>Wiki Source</span>
              </a>
            ` : ''}
            ${canModify ? `
              <a href="/create-story?id=${encodeURIComponent(s.id)}" class="btn-secondary btn-sm">
                <i class="ph-light ph-pencil-simple"></i>
                <span>Edit Story</span>
              </a>
              <button type="button" class="btn-ghost btn-sm story-delete-btn" id="btnLobbyDeleteStory" ${this.isDeletingStory ? 'disabled' : ''}>
                <i class="ph-light ph-trash"></i>
                <span>${this.isDeletingStory ? 'Deleting...' : 'Delete'}</span>
              </button>
            ` : ''}
          </div>
        </div>
      </section>

      ${isWiki ? this.renderRoleShelf() : ''}

      <div class="story-lobby-grid">
        <div class="studio-left-col">
          ${isWiki ? this.renderWikiLobbyLeftHtml() : this.renderOriginalLobbyLeftHtml()}
        </div>

        <div class="studio-right-col">
          ${this.renderRightColumnHtml()}
        </div>
      </div>
    `;

    this.bindEvents();
    bindSpotlightHover(this.root);
    initCustomSelects(this.root);
  }

  renderRoleShelf() {
    return `
      <section class="story-role-section" aria-labelledby="story-role-title">
        <h2 id="story-role-title">Play as</h2>
        <div class="story-role-shelf" role="radiogroup" aria-labelledby="story-role-title">
          <label class="story-role-option">
            <input type="radio" name="story-role" value="" ${this.playerRoleType === 'oc' ? 'checked' : ''} />
            <span class="story-role-portrait story-role-persona" aria-hidden="true"><i class="ph-light ph-identification-card"></i></span>
            <span>Custom persona</span>
          </label>
          ${this.getPlayableCanonCast().map(member => `
            <label class="story-role-option">
              <input type="radio" name="story-role" value="${escapeHtml(member.id)}" ${this.playerRoleType === 'canon' && this.canonCastId === member.id ? 'checked' : ''} />
              ${isSafeImageSrc(member.avatar)
                ? `<img class="story-role-portrait" src="${escapeHtml(member.avatar)}" alt="" width="64" height="64" onerror="this.onerror=null;this.src='/favicon.svg'" />`
                : `<span class="story-role-portrait story-role-persona" aria-hidden="true">${escapeHtml(member.name.slice(0, 1))}</span>`}
              <span>${escapeHtml(member.name)}</span>
            </label>
          `).join('')}
        </div>
        ${this.playerRoleType === 'oc' ? this.renderPersonaSelectHtml() : ''}
      </section>`;
  }

  renderWikiLobbyLeftHtml() {
    const s = this.story;
    const arcs = Array.isArray(s.arcs) ? s.arcs : [];
    const selectedArc = arcs.find(a => a.id === this.startingArcId) || arcs[0] || null;
    const creatorOverrides = Array.isArray(s.canonOverrides) ? s.canonOverrides : [];

    return `
      <!-- Starting Canon Arc -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">Starting Canon Arc</h2>
            <span class="mono-tag">${arcs.length} ${arcs.length === 1 ? 'Arc' : 'Arcs'}</span>
          </div>
          <p class="card-hint">Choose where on the timeline your playthrough begins. Creator canon overrides are highlighted.</p>

          ${arcs.length === 0 ? '<p class="hint">This universe opens directly from the world premise.</p>' : `
            <div class="lobby-choice-grid">
              ${arcs.map(arc => {
                const isSelected = selectedArc && selectedArc.id === arc.id;
                const ovCount = this.getArcOverridesCount(arc);
                return `
                  <button type="button" class="lobby-choice-card" data-select-arc="${escapeHtml(arc.id)}" aria-pressed="${isSelected}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;">
                      <strong style="color:var(--text-primary);font-size:.94rem;">${escapeHtml(arc.title)}</strong>
                      ${ovCount > 0 ? `<span class="lobby-arc-override-tag">${ovCount} altered</span>` : ''}
                    </div>
                    <span style="font-size:.8rem;color:var(--text-secondary);line-height:1.45;">${escapeHtml((arc.summary || '').slice(0, 140))}</span>
                    ${Array.isArray(arc.activeCastNames) && arc.activeCastNames.length ? `
                      <span class="mono-tag" style="margin-top:auto;">Cast: ${escapeHtml(arc.activeCastNames.slice(0, 3).join(', '))}</span>
                    ` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          `}

          ${selectedArc ? `
            <div class="atlas-section" style="padding-top:12px;">
              <div class="mono-tag" style="margin-bottom:6px;">SELECTED ARC TIMELINE</div>
              ${selectedArc.startingScene ? `<p style="font-size:.84rem;color:var(--text-secondary);margin:0 0 10px;">${escapeHtml(selectedArc.startingScene)}</p>` : ''}
              ${Array.isArray(selectedArc.canonMilestones) && selectedArc.canonMilestones.length ? `
                <ul style="margin:0;padding-left:18px;display:grid;gap:5px;font-size:.8rem;color:var(--text-secondary);">
                  ${selectedArc.canonMilestones.map(m => {
                    const ov = this.getMilestoneOverride(m);
                    if (ov?.type === 'delete_event') {
                      return `<li><span style="text-decoration:line-through;opacity:.6;">${escapeHtml(m)}</span> &rarr; <strong style="color:var(--danger);">${escapeHtml(ov.replacement || 'Erased')}</strong></li>`;
                    }
                    if (ov?.type === 'alter_event') {
                      return `<li><strong style="color:var(--warning);">Rewritten:</strong> ${escapeHtml(ov.replacement || m)}</li>`;
                    }
                    return `<li>${escapeHtml(m)}</li>`;
                  }).join('')}
                </ul>
              ` : ''}
            </div>
          ` : ''}
        </div>
      </div>

      <!-- Canon Strictness -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">Canon Strictness</h2>
          </div>
          <div class="lobby-strictness-pills" role="group" aria-label="Canon Strictness">
            ${STRICTNESS_OPTIONS.map(opt => `
              <button type="button" class="lobby-choice-card" data-strictness="${opt.id}" aria-pressed="${this.canonStrictness === opt.id}">
                <strong style="color:var(--text-primary);font-size:.9rem;">${escapeHtml(opt.title)}</strong>
                <span style="font-size:.78rem;color:var(--text-secondary);line-height:1.45;">${escapeHtml(opt.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- Personal What-If Overrides & Creator Overrides -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row" style="flex-wrap:wrap;">
            <h2 class="card-heading">Personal "What-If" Rules</h2>
            <button type="button" class="btn-secondary btn-sm" id="btnAddSessionOverride">
              <i class="ph-light ph-plus"></i>
              <span>Add What-If Rule</span>
            </button>
          </div>
          <p class="card-hint">Add private twists just for this playthrough (e.g., "I am Kana's childhood rival" or "Ai survived"). These never overwrite the creator's story.</p>

          <div class="lobby-session-overrides">
            ${this.sessionOverrides.length === 0 ? '<p class="hint" style="margin:0;">No personal playthrough overrides added.</p>' : this.sessionOverrides.map((ov, idx) => `
              <div class="canon-truth-card">
                <div class="story-editor-item-head">
                  <span class="mono-tag">Personal Override #${idx + 1}</span>
                  <button type="button" class="btn-ghost btn-sm" data-remove-sov="${idx}">Remove</button>
                </div>
                <div class="form-row-2col">
                  <div class="form-group" style="margin:0;">
                    <label>Rule Type</label>
                    <div class="select-wrap">
                      <select class="select-control" data-sov-field="type" data-sov-idx="${idx}">
                        <option value="alter_relationship" ${ov.type === 'alter_relationship' ? 'selected' : ''}>Alter Relationship</option>
                        <option value="add_fact" ${ov.type === 'add_fact' ? 'selected' : ''}>Add World Fact</option>
                        <option value="alter_event" ${ov.type === 'alter_event' ? 'selected' : ''}>Rewrite Canon Event</option>
                        <option value="delete_event" ${ov.type === 'delete_event' ? 'selected' : ''}>Erase Canon Event</option>
                      </select>
                    </div>
                  </div>
                  <div class="form-group" style="margin:0;">
                    <label>Target</label>
                    <input type="text" class="form-input" data-sov-field="target" data-sov-idx="${idx}" value="${escapeHtml(ov.target)}" placeholder="Character or event" />
                  </div>
                </div>
                <div class="form-group" style="margin:0;">
                  <label>Truth for This Playthrough</label>
                  <input type="text" class="form-input" data-sov-field="replacement" data-sov-idx="${idx}" value="${escapeHtml(ov.replacement)}" placeholder="What is true in your run..." />
                </div>
              </div>
            `).join('')}
          </div>

          ${creatorOverrides.length > 0 ? `
            <div class="atlas-section" style="padding-top:12px;">
              <div class="mono-tag" style="margin-bottom:6px;">CREATOR CANON OVERRIDES ALREADY ACTIVE (${creatorOverrides.length})</div>
              <ul style="margin:0;padding-left:18px;display:grid;gap:4px;font-size:.8rem;color:var(--text-secondary);">
                ${creatorOverrides.map(ov => `<li><strong>${escapeHtml(ov.type)}:</strong> ${escapeHtml(ov.replacement || ov.target)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  renderOriginalLobbyLeftHtml() {
    const s = this.story;
    const hooks = Array.isArray(s.startingHooks) && s.startingHooks.length
      ? s.startingHooks
      : [{ id: 'hook_default', title: 'Opening Scene', summary: s.tagline || '', openingScene: s.worldPremise || '', activeCastNames: [] }];
    const selectedHook = hooks[this.openingHookIndex] || hooks[0];
    const cast = Array.isArray(s.cast) ? s.cast : [];

    return `
      <!-- 1. Opening Scenario Hook -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">1. Choose Opening Scenario</h2>
            <span class="mono-tag">${hooks.length} ${hooks.length === 1 ? 'Hook' : 'Hooks'}</span>
          </div>
          <div class="lobby-choice-grid">
            ${hooks.map((hook, idx) => `
              <button type="button" class="lobby-choice-card" data-select-hook="${idx}" aria-pressed="${this.openingHookIndex === idx}">
                <strong style="color:var(--text-primary);font-size:.94rem;">${escapeHtml(hook.title || `Hook ${idx + 1}`)}</strong>
                <span style="font-size:.8rem;color:var(--text-secondary);line-height:1.45;">${escapeHtml(hook.summary || 'Start here.')}</span>
                ${Array.isArray(hook.activeCastNames) && hook.activeCastNames.length ? `
                  <span class="mono-tag" style="margin-top:auto;">Cast: ${escapeHtml(hook.activeCastNames.slice(0, 3).join(', '))}</span>
                ` : ''}
              </button>
            `).join('')}
          </div>
          ${selectedHook?.openingScene ? `
            <div class="atlas-section" style="padding-top:12px;">
              <div class="mono-tag" style="margin-bottom:6px;">OPENING SCENE PREVIEW</div>
              <p style="font-size:.86rem;color:var(--text-secondary);line-height:1.55;margin:0;">${escapeHtml(selectedHook.openingScene)}</p>
            </div>
          ` : ''}
        </div>
      </div>

      <!-- 2. Your Persona -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">2. Choose Your Persona</h2>
          </div>
          ${this.renderPersonaSelectHtml()}
        </div>
      </div>

      <!-- 3. Cast & World Rules Preview -->
      <div class="double-bezel-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">3. World Rules &amp; Cast Dossier</h2>
            <span class="mono-tag">${cast.length} Cast · ${Array.isArray(s.lorebooks) ? s.lorebooks.length : 0} Lore</span>
          </div>
          ${s.worldPremise ? `<p style="font-size:.88rem;color:var(--text-primary);margin:0 0 8px;">${escapeHtml(s.worldPremise)}</p>` : ''}
          ${s.worldRules ? `<p class="hint" style="margin:0 0 12px;"><strong>World Rules:</strong> ${escapeHtml(s.worldRules)}</p>` : ''}
          ${cast.length === 0 ? '<p class="hint">No cast members defined.</p>' : `
            <div class="lobby-cast-grid-readonly">
              ${cast.map(c => {
                const avatarSrc = isSafeImageSrc(c.avatar)
                  ? c.avatar
                  : `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(c.name)}`;
                return `
                  <div class="lobby-cast-dossier">
                    <div class="lobby-cast-dossier-head">
                      <img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(c.name)}" width="44" height="44" onerror="this.onerror=null;this.src='/favicon.svg'" />
                      <div style="min-width:0;">
                        <strong style="display:block;color:var(--text-primary);font-size:.88rem;">${escapeHtml(c.name)}</strong>
                        <span class="mono-tag">${escapeHtml(c.roleTier || 'supporting')}</span>
                      </div>
                    </div>
                    <p style="margin:0;font-size:.78rem;color:var(--text-secondary);line-height:1.45;">${escapeHtml((c.motivation || c.personality || '').slice(0, 140))}</p>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    `;
  }

  renderPersonaSelectHtml() {
    if (!api.getToken()) {
      return '<p class="hint" style="margin:6px 0 0;">Sign in when launching to select one of your custom personas.</p>';
    }
    if (this.personas.length === 0) {
      return '<p class="hint" style="margin:6px 0 0;">Default Traveler persona will be used. <a href="/personas" style="color:var(--accent);">Create a Persona &rarr;</a></p>';
    }
    return `
      <div class="form-group" style="margin:8px 0 0;">
        <label for="lobbyPersonaSelect">Active Persona</label>
        <div class="select-wrap">
          <select class="select-control" id="lobbyPersonaSelect">
            ${this.personas.map(p => `
              <option value="${escapeHtml(p.id)}" ${p.id === this.personaId ? 'selected' : ''}>${escapeHtml(p.name)}${p.isDefault ? ' (Default)' : ''}</option>
            `).join('')}
          </select>
        </div>
      </div>
    `;
  }

  renderRightColumnHtml() {
    const s = this.story;
    const isWiki = s.originType === 'wiki';
    const arcs = Array.isArray(s.arcs) ? s.arcs : [];
    const selectedArc = arcs.find(a => a.id === this.startingArcId) || arcs[0] || null;
    const hooks = Array.isArray(s.startingHooks) ? s.startingHooks : [];
    const selectedHook = hooks[this.openingHookIndex] || hooks[0] || null;
    const selectedCanon = this.getPlayableCanonCast().find(c => c.id === this.canonCastId) || null;
    const selectedPersona = this.personas.find(p => p.id === this.personaId) || null;

    const roleLabel = isWiki && this.playerRoleType === 'canon'
      ? (selectedCanon ? `Canon: ${selectedCanon.name}` : 'Select Canon Character')
      : `OC: ${selectedPersona?.name || 'Default Traveler'}`;

    const storySessions = this.existingSessions.filter(
      sess => (sess.mode === 'story' || (!sess.characterId && Boolean(sess.storyId))) && sess.storyId === s.id
    );

    return `
      <div class="double-bezel-shell sticky-preview-shell">
        <div class="double-bezel-core studio-card">
          <div class="card-header-row">
            <h2 class="card-heading">Launch Setup</h2>
            <span class="story-origin-badge ${isWiki ? 'is-wiki' : 'is-original'}">${isWiki ? 'Wiki' : 'Original'}</span>
          </div>

          <div class="lobby-summary-list">
            <div class="lobby-summary-row">
              <span>${isWiki ? 'Starting Arc' : 'Opening Hook'}</span>
              <strong>${escapeHtml(isWiki ? (selectedArc?.title || 'World Opening') : (selectedHook?.title || 'Opening Scene'))}</strong>
            </div>
            <div class="lobby-summary-row">
              <span>Your Identity</span>
              <strong>${escapeHtml(roleLabel)}</strong>
            </div>
            ${isWiki ? `
              <div class="lobby-summary-row">
                <span>Strictness</span>
                <strong>${escapeHtml(STRICTNESS_OPTIONS.find(o => o.id === this.canonStrictness)?.title || this.canonStrictness)}</strong>
              </div>
              <div class="lobby-summary-row">
                <span>Personal What-Ifs</span>
                <strong>${this.sessionOverrides.filter(o => o.target.trim() || o.replacement.trim()).length}</strong>
              </div>
            ` : ''}
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label for="lobbyProviderSelect">AI Engine</label>
            <div class="select-wrap">
              <select class="select-control" id="lobbyProviderSelect">
                <option value="gemini" ${this.provider === 'gemini' ? 'selected' : ''}>Gemini (Default)</option>
                <option value="modal_gemma" ${this.provider === 'modal_gemma' ? 'selected' : ''}>Modal Gemma</option>
                ${this.currentUser?.role === 'admin' ? `<option value="colab_glm" ${this.provider === 'colab_glm' ? 'selected' : ''}>GLM-5.3-Flash (Colab G4) · ${this.glmStatus?.online ? `● Online (${escapeHtml(this.glmStatus.quantTier || '3.05')} bpw)` : '○ Offline'}</option>` : ''}
                <option value="ollama" ${this.provider === 'ollama' ? 'selected' : ''}>Ollama (Local)</option>
              </select>
            </div>
            ${this.currentUser?.role === 'admin' ? `
              <div style="margin-top:6px;font-size:.74rem;color:${this.glmStatus?.online ? '#34d399' : 'var(--text-muted)'};">
                ${this.glmStatus?.online
                  ? `● Colab G4 Online (${escapeHtml(this.glmStatus.quantTier || '3.05')} bpw)`
                  : '○ Colab G4 Offline'}
              </div>
            ` : ''}
          </div>

          <button type="button" class="btn-island" id="btnLaunchStory" style="width:100%;justify-content:center;" ${this.isLaunching ? 'disabled' : ''}>
            <span>${this.isLaunching ? 'Starting Story...' : 'Enter Story'}</span>
            <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-play"></i></span>
          </button>

          ${storySessions.length > 0 ? `
            <div class="atlas-section" style="padding-top:12px;">
              <div class="mono-tag" style="margin-bottom:8px;">RESUME EXISTING PLAYTHROUGHS (${storySessions.length})</div>
              <div class="lobby-resume-list">
                ${storySessions.slice(0, 6).map(sess => `
                  <div class="lobby-resume-item">
                    <a href="/chat?story=${encodeURIComponent(s.id)}&session=${encodeURIComponent(sess.id)}" style="text-decoration:none;color:inherit;min-width:0;flex:1;">
                      <div style="font-size:.82rem;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(sess.storyTitle || sess.title || s.title)}</div>
                      <div style="font-size:.74rem;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml((sess.lastMessage || 'Continue playthrough...').replace(/\*/g, '').slice(0, 60))}</div>
                    </a>
                    <button type="button" class="icon-btn" data-delete-session="${escapeHtml(sess.id)}" title="Delete playthrough" aria-label="Delete playthrough">
                      <i class="ph-light ph-trash"></i>
                    </button>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  bindEvents() {
    document.querySelectorAll('[data-select-arc]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.startingArcId = btn.dataset.selectArc;
        this.render();
      });
    });

    this.root.querySelectorAll('input[name="story-role"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const scrollLeft = radio.closest('.story-role-shelf').scrollLeft;
        this.playerRoleType = radio.value ? 'canon' : 'oc';
        this.canonCastId = radio.value || null;
        this.render();
        const selected = this.root.querySelector('input[name="story-role"]:checked');
        selected.closest('.story-role-shelf').scrollLeft = scrollLeft;
        selected.focus({ preventScroll: true });
        selected.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    });

    document.querySelectorAll('[data-strictness]').forEach(btn => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.strictness;
        if (['faithful', 'butterfly', 'au'].includes(val)) {
          this.canonStrictness = val;
          this.render();
        }
      });
    });

    document.querySelectorAll('[data-select-hook]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.openingHookIndex = Number(btn.dataset.selectHook) || 0;
        this.render();
      });
    });

    document.getElementById('lobbyPersonaSelect')?.addEventListener('change', (e) => {
      this.personaId = e.target.value;
      this.render();
    });

    document.getElementById('lobbyProviderSelect')?.addEventListener('change', (e) => {
      this.provider = e.target.value;
    });

    document.getElementById('btnAddSessionOverride')?.addEventListener('click', () => {
      this.sessionOverrides.push({
        id: makeLobbyOverrideId(),
        type: 'alter_relationship',
        target: this.story?.cast?.[0]?.name || '',
        replacement: '',
        note: 'Player session override',
      });
      this.render();
    });

    document.querySelectorAll('[data-remove-sov]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.sessionOverrides.splice(Number(btn.dataset.removeSov), 1);
        this.render();
      });
    });

    document.querySelectorAll('[data-sov-field]').forEach(el => {
      const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evtName, () => {
        const idx = Number(el.dataset.sovIdx);
        const field = el.dataset.sovField;
        if (this.sessionOverrides[idx] && field) {
          this.sessionOverrides[idx][field] = el.value;
        }
      });
    });

    document.getElementById('btnLobbyLikeStory')?.addEventListener('click', async () => {
      if (!api.getToken()) {
        window.location.href = storySignInUrl(`/story?id=${encodeURIComponent(this.story.id)}`, this.playerRoleType === 'canon' ? this.canonCastId : null);
        return;
      }
      try {
        const res = await api.toggleStoryLike(this.story.id);
        this.story.likes = Number(res?.likes ?? this.story.likes);
        this.story.isLiked = Boolean(res?.liked ?? res?.isLiked ?? !this.story.isLiked);
        this.render();
      } catch (err) {
        showToast(err?.message || 'Could not update like.');
      }
    });

    document.getElementById('btnLobbyDeleteStory')?.addEventListener('click', async () => {
      if (this.isDeletingStory) return;
      if (!window.confirm(`Delete "${this.story.title}" and all its cast & lorebooks?`)) return;
      this.isDeletingStory = true;
      this.render();
      try {
        await api.deleteStory(this.story.id);
        showToast('Story deleted.');
        window.location.href = '/stories';
      } catch (err) {
        showToast(err?.message || 'Failed to delete story.');
        this.isDeletingStory = false;
        this.render();
      }
    });

    document.querySelectorAll('[data-delete-session]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sid = btn.dataset.deleteSession;
        if (!sid || !window.confirm('Delete this saved playthrough?')) return;
        try {
          await api.deleteChatSession(sid);
          clearActiveSessionForStory(this.story.id, sid);
          this.existingSessions = this.existingSessions.filter(s => s.id !== sid);
          showToast('Playthrough deleted.');
          this.render();
        } catch (err) {
          showToast(err?.message || 'Could not delete playthrough.');
        }
      });
    });

    document.getElementById('btnLaunchStory')?.addEventListener('click', () => this.launchStory());
  }

  async launchStory() {
    if (this.isLaunching || !this.story) return;
    if (!api.getToken()) {
      window.location.href = storySignInUrl(`/story?id=${encodeURIComponent(this.story.id)}`, this.playerRoleType === 'canon' ? this.canonCastId : null);
      return;
    }

    const isWiki = this.story.originType === 'wiki';
    if (isWiki && this.playerRoleType === 'canon' && !this.canonCastId) {
      showToast('Please select a canon character to step into, or switch to Custom OC.');
      return;
    }

    this.isLaunching = true;
    this.render();

    const cleanSessionOverrides = this.sessionOverrides
      .map(ov => ({
        ...ov,
        target: String(ov.target || '').trim(),
        replacement: String(ov.replacement || '').trim(),
        note: String(ov.note || '').trim(),
      }))
      .filter(ov => ov.target || ov.replacement);

    const payload = {
      personaId: this.playerRoleType === 'oc' ? this.personaId || undefined : undefined,
      provider: this.provider || 'gemini',
      ...(isWiki
        ? {
            startingArcId: this.startingArcId || undefined,
            playerRoleType: this.playerRoleType,
            canonCastId: this.playerRoleType === 'canon' ? this.canonCastId : undefined,
            canonStrictness: this.canonStrictness,
            sessionOverrides: cleanSessionOverrides,
          }
        : {
            playerRoleType: 'oc',
            openingHookIndex: this.openingHookIndex,
          }),
    };

    try {
      const res = await api.createStorySession(this.story.id, payload);
      const session = res?.session;
      if (!session?.id) throw new Error('Story session could not be initialized.');
      window.location.href = `/chat?story=${encodeURIComponent(this.story.id)}&session=${encodeURIComponent(session.id)}`;
    } catch (err) {
      showToast(err?.message || 'Could not start story session.');
      this.isLaunching = false;
      this.render();
    }
  }

  async loadData() {
    if (!this.storyId) {
      this.showLoadError('No story ID was specified.');
      return;
    }

    try {
      const hasToken = Boolean(api.getToken());
      const [storyRes, userRes, personasRes, sessionsRes] = await Promise.all([
        api.getStory(this.storyId),
        hasToken ? api.getCurrentUser().catch(() => null) : Promise.resolve(null),
        hasToken ? api.getPersonas().catch(() => []) : Promise.resolve([]),
        hasToken ? api.getChatSessions().catch(() => []) : Promise.resolve([]),
      ]);

      const story = storyRes?.story || storyRes;
      if (!story || !story.id) {
        throw new Error('Story not found.');
      }

      this.story = story;
      this.currentUser = userRes;
      this.personas = Array.isArray(personasRes) ? personasRes : [];
      this.existingSessions = Array.isArray(sessionsRes) ? sessionsRes : [];
      if (this.currentUser?.role === 'admin') {
        this.glmStatus = await api.getColabGlmStatus({ silent: true }).catch(() => null);
      }

      const defaultPersona = this.personas.find(p => p.isDefault) || this.personas[0] || null;
      this.personaId = defaultPersona?.id || '';
      this.startingArcId = Array.isArray(story.arcs) && story.arcs[0] ? story.arcs[0].id : null;
      const requested = new URLSearchParams(window.location.search).get('playAs');
      const cast = this.getPlayableCanonCast();
      const role = story.originType === 'wiki' && cast.find(member => member.id === requested);
      this.playerRoleType = role ? 'canon' : 'oc';
      this.canonCastId = role ? role.id : null;
      this.openingHookIndex = 0;

      document.title = `${story.title} — Story Lobby — My C.AI Universe`;
      this.revealLobby();
      this.render();
    } catch (err) {
      const isAuthErr = err?.status === 401 || /authentication required/i.test(String(err?.message || ''));
      this.showLoadError(err?.message || 'Failed to load story.', isAuthErr);
    }
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    this.storyId = params.get('id');
    const sidebarReady = initSidebar('stories');
    await Promise.all([this.loadData(), sidebarReady]);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new StoryLobbyApp();
  app.init();
});
