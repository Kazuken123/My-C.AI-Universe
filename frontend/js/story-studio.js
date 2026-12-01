import { api } from './api.js';
import {
  initSidebar,
  showToast,
  escapeHtml,
  isSafeImageSrc,
  bindSpotlightHover,
  initCustomSelects,
} from './common.js';
import { openImageCropper } from './cropper.js';

const MAX_WIKI_CAST = 15;
const WIKI_EXAMPLES = [
  {
    label: 'Oshi no Ko (Fandom)',
    url: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko',
  },
  {
    label: 'Jujutsu Kaisen (Fandom)',
    url: 'https://jujutsu-kaisen.fandom.com/wiki/Jujutsu_Kaisen_Wiki',
  },
  {
    label: 'Attack on Titan (Wikipedia)',
    url: 'https://en.wikipedia.org/wiki/Attack_on_Titan',
  },
];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyDraft(originType = 'wiki', creator = '@you') {
  return {
    id: null,
    originType,
    title: '',
    tagline: '',
    coverImage: '',
    wikiSourceUrl: '',
    genreTags: [],
    worldPremise: '',
    worldRules: '',
    toneStyle: 'Cinematic ensemble drama',
    arcs: [],
    eventDeck: [],
    canonOverrides: [],
    startingHooks: originType === 'original'
      ? [{ id: makeId('hook'), title: 'Opening Scene', summary: '', openingScene: '', activeCastNames: [] }]
      : [],
    visibility: 'public',
    creator,
    cast: [],
    lorebooks: [],
  };
}

function normalizeDraft(raw, originFallback = 'wiki', creatorFallback = '@you') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const originType = src.originType === 'original' ? 'original' : (src.originType === 'wiki' ? 'wiki' : originFallback);
  const arcs = Array.isArray(src.arcs)
    ? src.arcs.map((arc, idx) => ({
        id: arc?.id || makeId(`arc_${idx}`),
        title: String(arc?.title || `Arc ${idx + 1}`),
        summary: String(arc?.summary || ''),
        startingScene: String(arc?.startingScene || ''),
        canonMilestones: Array.isArray(arc?.canonMilestones)
          ? arc.canonMilestones.map(m => String(m || '')).filter(Boolean)
          : [],
        activeCastNames: Array.isArray(arc?.activeCastNames)
          ? arc.activeCastNames.map(n => String(n || '')).filter(Boolean)
          : [],
      }))
    : [];

  const cast = Array.isArray(src.cast)
    ? src.cast.map((m, idx) => ({
        id: m?.id || makeId(`cast_${idx}`),
        storyId: m?.storyId || src.id || '',
        sourceCharacterId: m?.sourceCharacterId || null,
        name: String(m?.name || ''),
        roleTier: ['lead', 'supporting', 'antagonist', 'minor'].includes(m?.roleTier) ? m.roleTier : 'supporting',
        avatar: String(m?.avatar || ''),
        appearance: String(m?.appearance || ''),
        personality: String(m?.personality || ''),
        motivation: String(m?.motivation || ''),
        frictionTrigger: String(m?.frictionTrigger || ''),
        speechStyle: String(m?.speechStyle || ''),
        canonArcIntro: String(m?.canonArcIntro || ''),
        keywords: Array.isArray(m?.keywords) ? m.keywords.map(String) : [],
        isPlayableCanon: m?.isPlayableCanon !== false,
        wikiUrl: String(m?.wikiUrl || ''),
        sortOrder: Number.isFinite(Number(m?.sortOrder)) ? Number(m.sortOrder) : idx,
      }))
    : [];

  const lorebooks = Array.isArray(src.lorebooks)
    ? src.lorebooks.map((l, idx) => ({
        id: l?.id || makeId(`lore_${idx}`),
        storyId: l?.storyId || src.id || '',
        title: String(l?.title || ''),
        category: ['location', 'faction', 'rule', 'event', 'arc', 'item', 'lore'].includes(l?.category) ? l.category : 'location',
        keywords: Array.isArray(l?.keywords) ? l.keywords.map(String) : [],
        content: String(l?.content || '').slice(0, 800),
        priority: Math.min(10, Math.max(1, Number(l?.priority) || 5)),
        cooldownTurns: Math.max(0, Number(l?.cooldownTurns ?? 2)),
        arcScope: String(l?.arcScope || ''),
      }))
    : [];

  const canonOverrides = Array.isArray(src.canonOverrides)
    ? src.canonOverrides.map((ov, idx) => ({
        id: ov?.id || makeId(`ov_${idx}`),
        type: ['delete_event', 'alter_event', 'add_fact', 'alter_relationship'].includes(ov?.type) ? ov.type : 'add_fact',
        target: String(ov?.target || ''),
        replacement: String(ov?.replacement || ''),
        note: String(ov?.note || ''),
      }))
    : [];

  const eventDeck = Array.isArray(src.eventDeck)
    ? src.eventDeck.map((ev, idx) => ({
        id: ev?.id || makeId(`evt_${idx}`),
        title: String(ev?.title || ''),
        description: String(ev?.description || ''),
        triggerHint: String(ev?.triggerHint || ''),
        weight: Math.max(1, Number(ev?.weight) || 1),
      }))
    : [];

  const startingHooks = Array.isArray(src.startingHooks) && src.startingHooks.length
    ? src.startingHooks.map((h, idx) => ({
        id: h?.id || makeId(`hook_${idx}`),
        title: String(h?.title || `Opening Hook ${idx + 1}`),
        summary: String(h?.summary || ''),
        openingScene: String(h?.openingScene || ''),
        activeCastNames: Array.isArray(h?.activeCastNames) ? h.activeCastNames.map(String) : [],
      }))
    : (originType === 'original'
      ? [{ id: makeId('hook'), title: 'Opening Scene', summary: '', openingScene: '', activeCastNames: [] }]
      : []);

  return {
    id: src.id || null,
    originType,
    title: String(src.title || ''),
    tagline: String(src.tagline || ''),
    coverImage: String(src.coverImage || ''),
    wikiSourceUrl: String(src.wikiSourceUrl || ''),
    genreTags: Array.isArray(src.genreTags) ? src.genreTags.map(String) : [],
    worldPremise: String(src.worldPremise || ''),
    worldRules: String(src.worldRules || ''),
    toneStyle: String(src.toneStyle || 'Cinematic ensemble drama'),
    arcs,
    eventDeck,
    canonOverrides,
    startingHooks,
    visibility: src.visibility === 'draft' ? 'draft' : 'public',
    creator: String(src.creator || creatorFallback),
    cast,
    lorebooks,
  };
}

function defaultCounterFact(milestoneText) {
  const clean = String(milestoneText || '').trim();
  if (!clean) return 'This canon event never occurred.';
  return `Erased from canon: "${clean}" never happened.`;
}

class StoryStudioApp {
  constructor() {
    this.loadStatus = document.getElementById('studio-load-status');
    this.root = document.getElementById('story-studio-root');
    this.headingEl = document.getElementById('story-studio-heading');
    this.subtitleEl = document.getElementById('story-studio-subtitle');
    this.btnSwitchOrigin = document.getElementById('btnSwitchStoryOrigin');
    this.btnReset = document.getElementById('btnResetStoryStudio');

    this.importModal = document.getElementById('storyImportModal');
    this.importModalBody = document.getElementById('storyImportModalBody');
    this.importSearchInput = document.getElementById('importCharSearch');
    this.btnToggleImportScope = document.getElementById('btnToggleImportScope');
    this.importCounter = document.getElementById('importSelectedCounter');
    this.btnCloseImport = document.getElementById('btnCloseImportModal');
    this.btnCancelImport = document.getElementById('btnCancelImportModal');
    this.btnConfirmImport = document.getElementById('btnConfirmImportChars');

    this.currentUser = null;
    this.editStoryId = null;
    this.stage = 'landing'; // 'landing' | 'wiki-discover' | 'wiki-compile' | 'wiki-alter' | 'original-wizard'
    this.originalStep = 0; // 0..3
    this.maxUnlockedStep = 0;

    this.wikiUrl = '';
    this.discoverError = '';
    this.isDiscovering = false;
    this.discovery = null;
    this.selectedCastTitles = new Set();
    this.selectedArcTitles = new Set();
    this.selectedLoreTitles = new Set();

    this.compileProgress = { step: 'starting', completed: 0, total: 1, logs: [], error: '' };
    this.compileAbortController = null;
    this.isRippleSyncing = false;
    this.isSaving = false;
    this.assistingStep = null;

    this.draft = createEmptyDraft('wiki');

    this.importCharacters = [];
    this.importScope = 'mine';
    this.importSelectedIds = new Set();
    this.importReturnFocus = null;
  }

  revealStudio() {
    if (this.loadStatus) this.loadStatus.hidden = true;
    if (this.root) this.root.hidden = false;
  }

  setHeader(title, subtitle, showSwitch = false) {
    if (this.headingEl) this.headingEl.textContent = title;
    if (this.subtitleEl) this.subtitleEl.textContent = subtitle;
    if (this.btnSwitchOrigin) this.btnSwitchOrigin.hidden = !showSwitch || Boolean(this.editStoryId);
  }

  getMilestoneOverrideIndex(milestoneText) {
    const target = String(milestoneText || '').trim();
    return this.draft.canonOverrides.findIndex(
      ov => (ov.type === 'delete_event' || ov.type === 'alter_event') && ov.target.trim() === target
    );
  }

  getMilestoneState(milestoneText) {
    const idx = this.getMilestoneOverrideIndex(milestoneText);
    if (idx === -1) return { state: 'keep', override: null, index: -1 };
    const ov = this.draft.canonOverrides[idx];
    return {
      state: ov.type === 'delete_event' ? 'delete' : 'alter',
      override: ov,
      index: idx,
    };
  }

  setMilestoneState(milestoneText, action, arcTitle = '') {
    const target = String(milestoneText || '').trim();
    const existingIdx = this.getMilestoneOverrideIndex(target);
    if (action === 'keep') {
      if (existingIdx !== -1) this.draft.canonOverrides.splice(existingIdx, 1);
      return;
    }
    const nextType = action === 'delete' ? 'delete_event' : 'alter_event';
    const nextReplacement = action === 'delete'
      ? defaultCounterFact(target)
      : target;
    if (existingIdx !== -1) {
      this.draft.canonOverrides[existingIdx].type = nextType;
      if (!this.draft.canonOverrides[existingIdx].replacement) {
        this.draft.canonOverrides[existingIdx].replacement = nextReplacement;
      }
      if (!this.draft.canonOverrides[existingIdx].note && arcTitle) {
        this.draft.canonOverrides[existingIdx].note = arcTitle;
      }
    } else {
      this.draft.canonOverrides.push({
        id: makeId('ov'),
        type: nextType,
        target,
        replacement: nextReplacement,
        note: arcTitle,
      });
    }
  }

  getCustomTruthOverrides() {
    const milestoneTargets = new Set();
    for (const arc of this.draft.arcs) {
      for (const m of arc.canonMilestones || []) {
        milestoneTargets.add(String(m || '').trim());
      }
    }
    return this.draft.canonOverrides
      .map((ov, idx) => ({ ov, idx }))
      .filter(({ ov }) => {
        if (ov.type === 'add_fact' || ov.type === 'alter_relationship') return true;
        return !milestoneTargets.has(String(ov.target || '').trim());
      });
  }

  render() {
    if (!this.root) return;
    if (this.stage === 'landing') {
      this.setHeader(
        'Story Studio',
        'Choose how to build your universe: import & rewrite any Fandom/Wikipedia canon, or author an original world from scratch.',
        false
      );
      this.root.innerHTML = this.renderLandingHtml();
      this.bindLandingEvents();
    } else if (this.stage === 'wiki-discover') {
      this.setHeader(
        'Import Wiki Universe',
        'Paste any Fandom, Wikipedia, wiki.gg, or Miraheze page to discover cast, story arcs, and world lore.',
        true
      );
      this.root.innerHTML = this.renderWikiDiscoverHtml();
      this.bindWikiDiscoverEvents();
    } else if (this.stage === 'wiki-compile') {
      this.setHeader(
        'Compiling Wiki Universe',
        'Synthesizing cast dossiers, story arcs, and lorebooks from your curated selection...',
        false
      );
      this.root.innerHTML = this.renderWikiCompileHtml();
      this.bindWikiCompileEvents();
    } else if (this.stage === 'wiki-alter') {
      this.setHeader(
        this.editStoryId ? `Edit Wiki Universe · ${this.draft.title || 'Story'}` : 'Alter Universe Studio',
        'Erase deaths, rewrite canon events, redefine character relationships, and propagate ripple effects across your world.',
        !this.editStoryId
      );
      this.root.innerHTML = this.renderWikiAlterHtml();
      this.bindWikiAlterEvents();
    } else if (this.stage === 'original-wizard') {
      this.setHeader(
        this.editStoryId ? `Edit Original Story · ${this.draft.title || 'Story'}` : 'Original Story Architect',
        'Build an original multi-character universe across 4 guided steps with optional AI Co-Author assistance.',
        !this.editStoryId
      );
      this.root.innerHTML = this.renderOriginalWizardHtml();
      this.bindOriginalWizardEvents();
    }

    bindSpotlightHover(this.root);
    initCustomSelects(this.root);
  }

  renderLandingHtml() {
    return `
      <div class="story-origin-grid">
        <button type="button" class="story-origin-card" id="btnChooseWikiPath">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
              <span class="story-origin-eyebrow"><i class="ph-light ph-globe-hemisphere-west"></i> Path 1</span>
              <span class="story-origin-badge is-wiki">Wiki Universe</span>
            </div>
            <h2>Import &amp; Alter a Wiki Universe</h2>
            <p>Paste a Fandom or Wikipedia URL (like Oshi no Ko, Jujutsu Kaisen, or Attack on Titan). Pick up to 15 characters and arcs, then freely erase, rewrite, or twist any canon event.</p>
            <ul class="story-origin-points">
              <li><i class="ph-light ph-check-circle"></i> Discover cast portraits, story arcs &amp; lorebook entries</li>
              <li><i class="ph-light ph-git-diff"></i> Keep, rewrite, or erase canon milestones &amp; relationships</li>
              <li><i class="ph-light ph-sparkle"></i> 1-click AI Ripple Sync updates cast &amp; timelines to match</li>
            </ul>
          </div>
          <div class="story-origin-footer">
            <span>Start from Wiki URL</span>
            <i class="ph-light ph-arrow-right"></i>
          </div>
        </button>

        <button type="button" class="story-origin-card" id="btnChooseOriginalPath">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
              <span class="story-origin-eyebrow"><i class="ph-light ph-pen-nib"></i> Path 2</span>
              <span class="story-origin-badge is-original">Original Story</span>
            </div>
            <h2>Create an Original Story World</h2>
            <p>Craft your own universe in 4 structured steps: define world rules, assemble a cast (or import your saved characters), build locations &amp; an event deck, and write opening hooks.</p>
            <ul class="story-origin-points">
              <li><i class="ph-light ph-users-three"></i> Import from My Characters or synthesize with AI Co-Author</li>
              <li><i class="ph-light ph-map-trifold"></i> Locations, factions, lorebooks &amp; dynamic event deck</li>
              <li><i class="ph-light ph-book-open-text"></i> Author up to 3 playable opening scenario hooks</li>
            </ul>
          </div>
          <div class="story-origin-footer">
            <span>Open 4-Step Architect</span>
            <i class="ph-light ph-arrow-right"></i>
          </div>
        </button>
      </div>
    `;
  }

  bindLandingEvents() {
    document.getElementById('btnChooseWikiPath')?.addEventListener('click', () => {
      this.draft = createEmptyDraft('wiki', `@${this.currentUser?.username || 'you'}`);
      this.stage = 'wiki-discover';
      this.render();
    });
    document.getElementById('btnChooseOriginalPath')?.addEventListener('click', () => {
      this.draft = createEmptyDraft('original', `@${this.currentUser?.username || 'you'}`);
      this.originalStep = 0;
      this.maxUnlockedStep = 0;
      this.stage = 'original-wizard';
      this.render();
    });
  }

  renderWikiDiscoverHtml() {
    const disc = this.discovery;
    const castCands = Array.isArray(disc?.castCandidates) ? disc.castCandidates : [];
    const arcCands = Array.isArray(disc?.arcCandidates) ? disc.arcCandidates : [];
    const loreCands = Array.isArray(disc?.loreCandidates) ? disc.loreCandidates : [];
    const castCount = this.selectedCastTitles.size;
    const atMaxCast = castCount >= MAX_WIKI_CAST;

    return `
      <div class="studio-left-col" style="max-width: 1060px;">
        <div class="double-bezel-shell">
          <div class="double-bezel-core studio-card">
            <div class="card-header-row">
              <h2 class="card-heading">1. Paste Universe Wiki URL</h2>
              <span class="story-origin-badge is-wiki">Fandom · Wikipedia · wiki.gg · Miraheze</span>
            </div>
            <p class="card-hint">Enter the main page or character/story overview URL for any franchise. We will scan linked characters, arcs, and world lore before compiling.</p>

            <div class="form-group" style="margin-bottom: 0;">
              <label for="wikiUniverseUrl">Universe Source URL</label>
              <div class="inline-input-group">
                <input type="url" class="form-input" id="wikiUniverseUrl" value="${escapeHtml(this.wikiUrl)}" placeholder="https://oshinoko.fandom.com/wiki/Oshi_no_Ko" ${this.isDiscovering ? 'disabled' : ''} />
                <button type="button" class="btn-island" id="btnDiscoverWiki" ${this.isDiscovering ? 'disabled' : ''}>
                  <span>${this.isDiscovering ? 'Scanning Wiki...' : 'Discover Universe'}</span>
                  <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ${this.isDiscovering ? 'ph-spinner-gap' : 'ph-magnifying-glass'}"></i></span>
                </button>
              </div>
              <div class="story-example-chips" aria-label="Example Universe URLs">
                ${WIKI_EXAMPLES.map(ex => `
                  <button type="button" class="story-example-chip" data-wiki-example="${escapeHtml(ex.url)}">
                    <i class="ph-light ph-sparkle"></i>
                    <span>${escapeHtml(ex.label)}</span>
                  </button>
                `).join('')}
              </div>
            </div>

            ${this.discoverError ? `
              <div class="story-inline-alert" role="alert">
                <span>${escapeHtml(this.discoverError)}</span>
                <button type="button" class="btn-secondary btn-sm" id="btnRetryDiscover">Retry</button>
              </div>
            ` : ''}
          </div>
        </div>

        ${disc ? `
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card wiki-discover-section">
              <div class="wiki-discover-header">
                <div>
                  <h2 class="card-heading" style="margin-bottom:4px;">2. Curate Discovered Elements — ${escapeHtml(disc.title || 'Wiki Universe')}</h2>
                  <p class="card-hint" style="margin:0;">${escapeHtml(disc.tagline || 'Select the characters, canon arcs, and lore entries you want to compile into your playable world.')}</p>
                </div>
                <span class="wiki-selection-counter ${atMaxCast ? 'is-full' : ''}" id="wikiCastCounter" role="status" aria-live="polite">
                  ${castCount} / ${MAX_WIKI_CAST} Cast selected
                </span>
              </div>

              ${disc.fallbackSinglePage ? `
                <div class="story-inline-alert story-inline-alert-info" role="status">
                  <span>Single-page synthesis mode active — limited subpage links were found, so compilation will extract cast and arcs directly from this page.</span>
                </div>
              ` : ''}

              <div class="wiki-discover-header">
                <h3 style="margin:0;font-size:.96rem;color:var(--text-primary);">Cast Candidates (${castCands.length})</h3>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="btn-secondary btn-sm" id="btnSelectRecommendedCast">Select Recommended</button>
                  <button type="button" class="btn-ghost btn-sm" id="btnClearCast">Clear Cast</button>
                </div>
              </div>

              <div class="wiki-discover-grid" id="wikiCastGrid">
                ${castCands.length === 0 ? '<p class="hint">No separate cast pages detected; compilation will extract characters from the main page.</p>' : castCands.map((cand, idx) => {
                  const checked = this.selectedCastTitles.has(cand.title);
                  const disabled = !checked && atMaxCast;
                  const imgSrc = isSafeImageSrc(cand.image) ? cand.image : `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(cand.title)}`;
                  return `
                    <label class="wiki-candidate-card ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}" for="wiki-cast-${idx}">
                      <input type="checkbox" class="wiki-candidate-checkbox" id="wiki-cast-${idx}" data-cand-kind="cast" data-cand-title="${escapeHtml(cand.title)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
                      <img class="wiki-candidate-portrait" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(cand.title)}" loading="lazy" onerror="this.onerror=null;this.src='/favicon.svg'" />
                      <div class="wiki-candidate-meta">
                        <div class="wiki-candidate-title">${escapeHtml(cand.title)}</div>
                        ${cand.roleHint ? `<div class="mono-tag" style="margin-bottom:3px;">${escapeHtml(cand.roleHint)}</div>` : ''}
                        <div class="wiki-candidate-blurb">${escapeHtml(cand.summary || '')}</div>
                      </div>
                    </label>
                  `;
                }).join('')}
              </div>

              <div class="atlas-section">
                <div class="wiki-discover-header" style="margin-bottom:10px;">
                  <h3 style="margin:0;font-size:.96rem;color:var(--text-primary);">Canon Story Arcs (${this.selectedArcTitles.size} / ${arcCands.length})</h3>
                  <div style="display:flex;gap:8px;">
                    <button type="button" class="btn-secondary btn-sm" id="btnSelectAllArcs">Select All</button>
                    <button type="button" class="btn-ghost btn-sm" id="btnClearArcs">Clear</button>
                  </div>
                </div>
                <div class="wiki-arc-grid">
                  ${arcCands.length === 0 ? '<p class="hint">No separate arc pages found; arcs will be synthesized from the universe timeline.</p>' : arcCands.map((cand, idx) => {
                    const checked = this.selectedArcTitles.has(cand.title);
                    return `
                      <label class="wiki-candidate-card ${checked ? 'is-selected' : ''}" for="wiki-arc-${idx}">
                        <input type="checkbox" class="wiki-candidate-checkbox" id="wiki-arc-${idx}" data-cand-kind="arc" data-cand-title="${escapeHtml(cand.title)}" ${checked ? 'checked' : ''} />
                        <div class="wiki-candidate-meta">
                          <div class="wiki-candidate-title">${escapeHtml(cand.title)}</div>
                          <div class="wiki-candidate-blurb">${escapeHtml(cand.summary || '')}</div>
                        </div>
                      </label>
                    `;
                  }).join('')}
                </div>
              </div>

              <div class="atlas-section">
                <div class="wiki-discover-header" style="margin-bottom:10px;">
                  <h3 style="margin:0;font-size:.96rem;color:var(--text-primary);">World &amp; Lore Entries (${this.selectedLoreTitles.size} / ${loreCands.length})</h3>
                  <div style="display:flex;gap:8px;">
                    <button type="button" class="btn-secondary btn-sm" id="btnSelectAllLore">Select All</button>
                    <button type="button" class="btn-ghost btn-sm" id="btnClearLore">Clear</button>
                  </div>
                </div>
                <div class="wiki-lore-grid">
                  ${loreCands.length === 0 ? '<p class="hint">Core world rules will be compiled from the primary page.</p>' : loreCands.map((cand, idx) => {
                    const checked = this.selectedLoreTitles.has(cand.title);
                    return `
                      <label class="wiki-candidate-card ${checked ? 'is-selected' : ''}" for="wiki-lore-${idx}">
                        <input type="checkbox" class="wiki-candidate-checkbox" id="wiki-lore-${idx}" data-cand-kind="lore" data-cand-title="${escapeHtml(cand.title)}" ${checked ? 'checked' : ''} />
                        <div class="wiki-candidate-meta">
                          <div class="wiki-candidate-title">${escapeHtml(cand.title)}</div>
                          <div class="wiki-candidate-blurb">${escapeHtml(cand.summary || '')}</div>
                        </div>
                      </label>
                    `;
                  }).join('')}
                </div>
              </div>

              <div class="story-step-footer">
                <span class="hint" style="margin:0;">Next: Live compile extracts character dossiers, relationships, and alterable canon milestones.</span>
                <button type="button" class="btn-island" id="btnCompileWiki">
                  <span>Compile Universe (${castCount} Cast)</span>
                  <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-sparkle"></i></span>
                </button>
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  bindWikiDiscoverEvents() {
    const urlInput = document.getElementById('wikiUniverseUrl');
    urlInput?.addEventListener('input', () => {
      this.wikiUrl = urlInput.value;
    });
    urlInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.runWikiDiscover();
      }
    });

    document.querySelectorAll('[data-wiki-example]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.wikiUrl = btn.dataset.wikiExample || '';
        if (urlInput) urlInput.value = this.wikiUrl;
        this.runWikiDiscover();
      });
    });

    document.getElementById('btnDiscoverWiki')?.addEventListener('click', () => this.runWikiDiscover());
    document.getElementById('btnRetryDiscover')?.addEventListener('click', () => this.runWikiDiscover());

    document.querySelectorAll('[data-cand-kind]').forEach(cb => {
      cb.addEventListener('change', () => {
        const kind = cb.dataset.candKind;
        const title = cb.dataset.candTitle;
        if (!title) return;
        if (kind === 'cast') {
          if (cb.checked) {
            if (this.selectedCastTitles.size >= MAX_WIKI_CAST) {
              cb.checked = false;
              showToast(`Maximum ${MAX_WIKI_CAST} cast members allowed per universe.`);
              return;
            }
            this.selectedCastTitles.add(title);
          } else {
            this.selectedCastTitles.delete(title);
          }
          this.render();
        } else if (kind === 'arc') {
          if (cb.checked) this.selectedArcTitles.add(title);
          else this.selectedArcTitles.delete(title);
          this.render();
        } else if (kind === 'lore') {
          if (cb.checked) this.selectedLoreTitles.add(title);
          else this.selectedLoreTitles.delete(title);
          this.render();
        }
      });
    });

    document.getElementById('btnSelectRecommendedCast')?.addEventListener('click', () => {
      this.selectedCastTitles.clear();
      const cands = this.discovery?.castCandidates || [];
      for (const c of cands.slice(0, MAX_WIKI_CAST)) {
        if (c?.title) this.selectedCastTitles.add(c.title);
      }
      this.render();
    });
    document.getElementById('btnClearCast')?.addEventListener('click', () => {
      this.selectedCastTitles.clear();
      this.render();
    });
    document.getElementById('btnSelectAllArcs')?.addEventListener('click', () => {
      this.selectedArcTitles = new Set((this.discovery?.arcCandidates || []).map(a => a.title).filter(Boolean));
      this.render();
    });
    document.getElementById('btnClearArcs')?.addEventListener('click', () => {
      this.selectedArcTitles.clear();
      this.render();
    });
    document.getElementById('btnSelectAllLore')?.addEventListener('click', () => {
      this.selectedLoreTitles = new Set((this.discovery?.loreCandidates || []).map(l => l.title).filter(Boolean));
      this.render();
    });
    document.getElementById('btnClearLore')?.addEventListener('click', () => {
      this.selectedLoreTitles.clear();
      this.render();
    });

    document.getElementById('btnCompileWiki')?.addEventListener('click', () => this.runWikiCompile());
  }

  async runWikiDiscover() {
    const rawUrl = (document.getElementById('wikiUniverseUrl')?.value ?? this.wikiUrl).trim();
    this.wikiUrl = rawUrl;
    if (!rawUrl) {
      this.discoverError = 'Please paste a Fandom, Wikipedia, wiki.gg, or Miraheze URL.';
      this.render();
      return;
    }
    this.isDiscovering = true;
    this.discoverError = '';
    this.render();

    try {
      const res = await api.discoverWikiUniverse(rawUrl);
      this.discovery = res;
      this.selectedCastTitles = new Set();
      this.selectedArcTitles = new Set();
      this.selectedLoreTitles = new Set();

      const castCands = Array.isArray(res?.castCandidates) ? res.castCandidates : [];
      for (const c of castCands) {
        if ((c.selected !== false) && this.selectedCastTitles.size < MAX_WIKI_CAST && c.title) {
          this.selectedCastTitles.add(c.title);
        }
      }
      if (this.selectedCastTitles.size === 0) {
        for (const c of castCands.slice(0, Math.min(8, MAX_WIKI_CAST))) {
          if (c.title) this.selectedCastTitles.add(c.title);
        }
      }
      for (const a of (res?.arcCandidates || [])) {
        if (a.selected !== false && a.title) this.selectedArcTitles.add(a.title);
      }
      for (const l of (res?.loreCandidates || [])) {
        if (l.selected !== false && l.title) this.selectedLoreTitles.add(l.title);
      }
      showToast(`Discovered ${castCands.length} cast candidates for ${res?.title || 'universe'}.`);
    } catch (err) {
      this.discoverError = err?.message || 'Failed to discover wiki universe. Check the URL and try again.';
    } finally {
      this.isDiscovering = false;
      this.render();
    }
  }

  renderWikiCompileHtml() {
    const total = Math.max(1, Number(this.compileProgress.total) || 1);
    const completed = Math.min(total, Math.max(0, Number(this.compileProgress.completed) || 0));
    const pct = Math.round((completed / total) * 100);
    return `
      <div class="double-bezel-shell" style="max-width: 820px;">
        <div class="double-bezel-core studio-card story-compile-rail">
          <div class="story-compile-header">
            <div>
              <h2 class="card-heading" style="margin-bottom:4px;">Synthesizing ${escapeHtml(this.discovery?.title || 'Wiki Universe')}</h2>
              <p class="hint" style="margin:0;">Step: <strong id="wikiCompileStepLabel">${escapeHtml(this.compileProgress.step || 'preparing')}</strong></p>
            </div>
            <span class="story-compile-counter" id="wikiCompileCounter" role="status" aria-live="polite">${completed} / ${total} (${pct}%)</span>
          </div>

          <div class="story-compile-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
            <div class="story-compile-fill" id="wikiCompileFill" style="width: ${pct}%;"></div>
          </div>

          <div class="story-compile-log" id="wikiCompileLog" aria-live="polite">
            ${this.compileProgress.logs.map(line => `<div>${escapeHtml(line)}</div>`).join('')}
          </div>

          ${this.compileProgress.error ? `
            <div class="story-inline-alert" role="alert">
              <span>${escapeHtml(this.compileProgress.error)}</span>
              <div style="display:flex;gap:8px;">
                <button type="button" class="btn-ghost btn-sm" id="btnBackToDiscover">Back to Selection</button>
                <button type="button" class="btn-secondary btn-sm" id="btnRetryCompile">Retry Compile</button>
              </div>
            </div>
          ` : `
            <div style="display:flex;justify-content:flex-end;">
              <button type="button" class="btn-ghost btn-sm" id="btnCancelCompile">Cancel &amp; Back</button>
            </div>
          `}
        </div>
      </div>
    `;
  }

  bindWikiCompileEvents() {
    document.getElementById('btnBackToDiscover')?.addEventListener('click', () => {
      this.stage = 'wiki-discover';
      this.render();
    });
    document.getElementById('btnRetryCompile')?.addEventListener('click', () => {
      this.runWikiCompile();
    });
    document.getElementById('btnCancelCompile')?.addEventListener('click', () => {
      this.compileAbortController?.abort();
      this.stage = 'wiki-discover';
      this.render();
    });
  }

  async runWikiCompile() {
    if (!this.discovery) return;
    const payload = {
      sourceUrl: this.discovery.sourceUrl || this.wikiUrl,
      siteOrigin: this.discovery.siteOrigin || '',
      title: this.discovery.title || '',
      fallbackSinglePage: Boolean(this.discovery.fallbackSinglePage),
      selectedCastTitles: Array.from(this.selectedCastTitles).slice(0, MAX_WIKI_CAST),
      selectedArcTitles: Array.from(this.selectedArcTitles),
      selectedLoreTitles: Array.from(this.selectedLoreTitles),
    };

    this.compileProgress = {
      step: 'connecting',
      completed: 0,
      total: Math.max(1, payload.selectedCastTitles.length + payload.selectedArcTitles.length + 2),
      logs: [`[init] Connecting to compile stream for ${payload.title || payload.sourceUrl}...`],
      error: '',
    };
    this.stage = 'wiki-compile';
    this.render();

    this.compileAbortController?.abort();
    this.compileAbortController = new AbortController();

    try {
      await api.compileWikiUniverseStream(
        payload,
        (evt) => {
          const step = evt?.step || 'compiling';
          const completed = Number(evt?.completed ?? this.compileProgress.completed);
          const total = Math.max(1, Number(evt?.total ?? this.compileProgress.total));
          const msg = evt?.message ? `[${step}] ${evt.message}` : `[${step}] ${completed}/${total}`;
          this.compileProgress.step = step;
          this.compileProgress.completed = completed;
          this.compileProgress.total = total;
          this.compileProgress.logs.push(msg);

          const stepEl = document.getElementById('wikiCompileStepLabel');
          const countEl = document.getElementById('wikiCompileCounter');
          const fillEl = document.getElementById('wikiCompileFill');
          const logEl = document.getElementById('wikiCompileLog');
          const pct = Math.min(100, Math.round((completed / total) * 100));
          if (stepEl) stepEl.textContent = step;
          if (countEl) countEl.textContent = `${completed} / ${total} (${pct}%)`;
          if (fillEl) fillEl.style.width = `${pct}%`;
          if (logEl) {
            const row = document.createElement('div');
            row.textContent = msg;
            logEl.appendChild(row);
            logEl.scrollTop = logEl.scrollHeight;
          }
        },
        (doneEvt) => {
          const rawDraft = doneEvt?.draft || doneEvt;
          this.draft = normalizeDraft(rawDraft, 'wiki', `@${this.currentUser?.username || 'you'}`);
          if (!this.editStoryId) this.draft.visibility = 'public';
          if (!this.draft.wikiSourceUrl) this.draft.wikiSourceUrl = payload.sourceUrl;
          if (!this.draft.coverImage && this.discovery?.coverImage) this.draft.coverImage = this.discovery.coverImage;
          this.stage = 'wiki-alter';
          showToast('Universe compiled! Customize canon events and relationships below.');
          this.render();
        },
        { abortController: this.compileAbortController }
      );
    } catch (err) {
      if (err?.name === 'AbortError') return;
      this.compileProgress.error = err?.message || 'Compilation failed before completion.';
      this.render();
    }
  }

  renderWikiAlterHtml() {
    const d = this.draft;
    const customOverrides = this.getCustomTruthOverrides();
    const safeCover = isSafeImageSrc(d.coverImage) ? d.coverImage : '/favicon.svg';
    const overrideCount = d.canonOverrides.length;

    return `
      <div class="studio-grid canon-studio-shell">
        <div class="studio-left-col" id="studio-fields">
          <!-- 1. World & Cover Identity -->
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">1. Universe Identity &amp; Rules</h2>
                <span class="story-origin-badge is-wiki">Wiki Universe</span>
              </div>
              <div class="form-row-2col">
                <div class="form-group">
                  <label for="storyTitleInput">Universe Title *</label>
                  <input type="text" class="form-input" id="storyTitleInput" value="${escapeHtml(d.title)}" placeholder="Oshi no Ko" required />
                </div>
                <div class="form-group">
                  <label for="storyGenreInput">Genre Tags (comma-separated)</label>
                  <input type="text" class="form-input" id="storyGenreInput" value="${escapeHtml(d.genreTags.join(', '))}" placeholder="Drama, Mystery, Showbiz" />
                </div>
              </div>
              <div class="form-row-2col">
                <div class="form-group">
                  <label for="storyTaglineInput">Headline / Tagline</label>
                  <input type="text" class="form-input" id="storyTaglineInput" value="${escapeHtml(d.tagline)}" placeholder="Lies are weapons in the entertainment industry..." />
                </div>
                <div class="form-group">
                  <label for="storyToneInput">Tone &amp; Narrative Style</label>
                  <input type="text" class="form-input" id="storyToneInput" value="${escapeHtml(d.toneStyle)}" placeholder="Cinematic ensemble drama" />
                </div>
              </div>
              <div class="form-group">
                <label for="storyCoverInput">Cover Image URL</label>
                <div class="inline-input-group">
                  <input type="text" class="form-input" id="storyCoverInput" value="${escapeHtml(d.coverImage)}" placeholder="https://..." />
                  <button type="button" class="btn-secondary" id="btnCropStoryCover">
                    <i class="ph-light ph-crop"></i>
                    <span>Upload &amp; Crop</span>
                  </button>
                </div>
              </div>
              <div class="form-row-2col">
                <div class="form-group" style="margin-bottom:0;">
                  <label for="storyPremiseInput">World Premise</label>
                  <textarea class="form-textarea" id="storyPremiseInput" rows="3">${escapeHtml(d.worldPremise)}</textarea>
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label for="storyRulesInput">World Rules &amp; Laws</label>
                  <textarea class="form-textarea" id="storyRulesInput" rows="3">${escapeHtml(d.worldRules)}</textarea>
                </div>
              </div>
            </div>
          </div>

          <!-- 2. Alter Universe / Canon Overrides Studio -->
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">2. Alter Universe &amp; Canon Timeline</h2>
                <span class="mono-tag">${overrideCount} Active ${overrideCount === 1 ? 'Override' : 'Overrides'}</span>
              </div>
              <p class="card-hint">Freely manipulate this universe: erase canon deaths, rewrite major decisions, or establish brand-new relationships and world truths before anyone plays.</p>

              <div class="canon-ripple-bar">
                <div class="canon-ripple-info">
                  <div class="canon-ripple-title">
                    <i class="ph-light ph-git-branch" style="color:var(--accent);"></i>
                    <span>AI Ripple-Effect Propagator</span>
                  </div>
                  <div class="canon-ripple-sub">Automatically update character motivations, arc summaries, and lore entries to reflect your ${overrideCount} canon edits.</div>
                </div>
                <button type="button" class="btn-island" id="btnPropagateRipple" ${this.isRippleSyncing || overrideCount === 0 ? 'disabled' : ''}>
                  <span>${this.isRippleSyncing ? 'Propagating...' : 'Propagate Ripple Effects (AI)'}</span>
                  <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-sparkle"></i></span>
                </button>
              </div>

              <div class="canon-timeline-list" id="canonTimelineList">
                ${d.arcs.length === 0 ? '<p class="hint">No arcs compiled yet. Add custom arcs or world truths below.</p>' : d.arcs.map((arc, arcIdx) => `
                  <div class="canon-arc-group" data-arc-idx="${arcIdx}">
                    <div class="canon-arc-head">
                      <div>
                        <div class="canon-arc-title">${escapeHtml(arc.title)}</div>
                        <div class="hint" style="font-size:.8rem;margin:2px 0 0;">${escapeHtml(arc.summary)}</div>
                      </div>
                    </div>
                    ${(arc.canonMilestones || []).map((milestone, mIdx) => {
                      const st = this.getMilestoneState(milestone);
                      const badgeText = st.state === 'delete'
                        ? 'Erased from Timeline'
                        : (st.state === 'alter' ? 'Rewritten' : 'Canon Kept');
                      return `
                        <div class="canon-milestone-card" data-override-state="${st.state}">
                          <div class="canon-milestone-top">
                            <div class="canon-milestone-text">${escapeHtml(milestone)}</div>
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                              <span class="canon-state-badge is-${st.state}">${badgeText}</span>
                              <div class="canon-seg-actions" role="group" aria-label="Canon action for milestone">
                                <button type="button" class="canon-seg-btn" data-milestone-action="keep" data-arc-idx="${arcIdx}" data-m-idx="${mIdx}" data-action="keep" aria-pressed="${st.state === 'keep'}">Keep</button>
                                <button type="button" class="canon-seg-btn" data-milestone-action="alter" data-arc-idx="${arcIdx}" data-m-idx="${mIdx}" data-action="alter" aria-pressed="${st.state === 'alter'}">Rewrite</button>
                                <button type="button" class="canon-seg-btn" data-milestone-action="delete" data-arc-idx="${arcIdx}" data-m-idx="${mIdx}" data-action="delete" aria-pressed="${st.state === 'delete'}">Delete</button>
                              </div>
                            </div>
                          </div>
                          ${st.state !== 'keep' ? `
                            <div class="form-group" style="margin:0;">
                              <label style="font-size:.76rem;">${st.state === 'delete' ? 'Counter-Fact Truth (What happened instead / current reality)' : 'Rewritten Canon Event'}</label>
                              <textarea class="form-textarea" rows="2" data-milestone-replacement="${st.index}" placeholder="${st.state === 'delete' ? 'e.g., Ai Hoshino was never murdered and is alive' : 'e.g., Instead of Kana becoming an idol, she refused and stayed strictly an actress'}">${escapeHtml(st.override?.replacement || '')}</textarea>
                            </div>
                          ` : ''}
                        </div>
                      `;
                    }).join('')}
                    <div class="canon-add-milestone-row">
                      <input type="text" class="form-input" data-new-milestone-input="${arcIdx}" placeholder="Add custom canon or divergent event to ${escapeHtml(arc.title)}..." />
                      <button type="button" class="btn-secondary btn-sm" data-add-arc-milestone="${arcIdx}">
                        <i class="ph-light ph-plus"></i>
                        <span>Add Custom Event</span>
                      </button>
                    </div>
                  </div>
                `).join('')}
              </div>

              <div class="atlas-section">
                <div class="card-header-row" style="margin-bottom:10px;">
                  <h3 style="margin:0;font-size:.98rem;color:var(--text-primary);">Relationships &amp; World Truths</h3>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="btn-secondary btn-sm" id="btnPresetSpouse">+ User is Character's Spouse</button>
                    <button type="button" class="btn-secondary btn-sm" id="btnPresetRefused">+ Character Refused Path</button>
                    <button type="button" class="btn-secondary btn-sm" id="btnAddTruthRule">+ Add World Fact</button>
                  </div>
                </div>
                <div class="canon-override-grid" id="canonCustomOverridesList">
                  ${customOverrides.length === 0 ? '<p class="hint" style="margin:0;">No custom relationship or world truth rules yet. Click a preset above to add one (e.g., "User is Kana Arima\'s husband").</p>' : customOverrides.map(({ ov, idx }) => `
                    <div class="canon-truth-card" data-custom-ov-idx="${idx}">
                      <div class="story-editor-item-head">
                        <span class="mono-tag">${escapeHtml(ov.type)}</span>
                        <button type="button" class="btn-ghost btn-sm" data-remove-ov="${idx}">Remove</button>
                      </div>
                      <div class="form-row-2col">
                        <div class="form-group" style="margin:0;">
                          <label>Rule Type</label>
                          <div class="select-wrap">
                            <select class="select-control" data-ov-field="type" data-ov-idx="${idx}">
                              <option value="alter_relationship" ${ov.type === 'alter_relationship' ? 'selected' : ''}>Alter Relationship</option>
                              <option value="add_fact" ${ov.type === 'add_fact' ? 'selected' : ''}>Add World Fact</option>
                              <option value="alter_event" ${ov.type === 'alter_event' ? 'selected' : ''}>Rewrite Canon Event</option>
                              <option value="delete_event" ${ov.type === 'delete_event' ? 'selected' : ''}>Erase Canon Event</option>
                            </select>
                          </div>
                        </div>
                        <div class="form-group" style="margin:0;">
                          <label>Target (Character / Event)</label>
                          <input type="text" class="form-input" data-ov-field="target" data-ov-idx="${idx}" value="${escapeHtml(ov.target)}" placeholder="e.g., Kana Arima" />
                        </div>
                      </div>
                      <div class="form-group" style="margin:0;">
                        <label>Absolute World Truth / Replacement</label>
                        <input type="text" class="form-input" data-ov-field="replacement" data-ov-idx="${idx}" value="${escapeHtml(ov.replacement)}" placeholder="e.g., User is Kana Arima's husband and trusted partner" />
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            </div>
          </div>

          <!-- 3. Compiled Cast Editor -->
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">3. Cast Roster (${d.cast.length})</h2>
                <button type="button" class="btn-secondary btn-sm" id="btnAddWikiCastMember">
                  <i class="ph-light ph-plus"></i>
                  <span>Add Cast Member</span>
                </button>
              </div>
              <div class="story-cast-editor-list" id="storyCastEditorList">
                ${this.renderCastEditorItemsHtml()}
              </div>
            </div>
          </div>

          <!-- 4. Compiled Lorebook Editor -->
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">4. Lorebook &amp; Locations (${d.lorebooks.length})</h2>
                <button type="button" class="btn-secondary btn-sm" id="btnAddWikiLoreEntry">
                  <i class="ph-light ph-plus"></i>
                  <span>Add Lore Entry</span>
                </button>
              </div>
              <div class="story-lore-editor-list" id="storyLoreEditorList">
                ${this.renderLoreEditorItemsHtml()}
              </div>
            </div>
          </div>
        </div>

        <!-- Sticky Right Summary & Publish Column -->
        <div class="studio-right-col" id="studio-preview">
          <div class="double-bezel-shell sticky-preview-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">Publish Universe</h2>
                <span class="story-origin-badge is-wiki">Wiki Mode</span>
              </div>
              <div class="preview-avatar-frame">
                <img id="previewStoryCover" src="${escapeHtml(safeCover)}" alt="${escapeHtml(d.title || 'Story cover')}" onerror="this.onerror=null;this.src='/favicon.svg'" />
              </div>
              <div>
                <div class="preview-dossier-name" id="previewStoryTitle">${escapeHtml(d.title || 'Untitled Universe')}</div>
                <div class="preview-dossier-tagline" id="previewStoryTagline">${escapeHtml(d.tagline || 'Ready to enter and diverge from canon.')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                  <span class="mono-tag">${d.cast.length} Cast</span>
                  <span class="mono-tag">${d.arcs.length} Arcs</span>
                  <span class="mono-tag">${d.lorebooks.length} Lore</span>
                  <span class="mono-tag">${overrideCount} Overrides</span>
                </div>
              </div>

              ${overrideCount > 0 ? `
                <div class="atlas-section" style="padding-top:12px;">
                  <div class="mono-tag" style="margin-bottom:6px;">ACTIVE CANON OVERRIDES</div>
                  <ul style="margin:0;padding-left:18px;display:grid;gap:4px;font-size:.78rem;color:var(--text-secondary);">
                    ${d.canonOverrides.slice(0, 5).map(ov => `<li><strong>${escapeHtml(ov.type)}:</strong> ${escapeHtml(ov.replacement || ov.target)}</li>`).join('')}
                    ${overrideCount > 5 ? `<li>+${overrideCount - 5} more overrides</li>` : ''}
                  </ul>
                </div>
              ` : ''}

              <div class="form-group" style="margin-bottom:0;">
                <label for="storyVisibilitySelect">Visibility</label>
                <div class="select-wrap">
                  <select class="select-control" id="storyVisibilitySelect">
                    <option value="public" ${d.visibility === 'public' ? 'selected' : ''}>Public — Listed in Stories Discover</option>
                    <option value="draft" ${d.visibility === 'draft' ? 'selected' : ''}>Draft — Private to you</option>
                  </select>
                </div>
              </div>

              <div style="display:grid;gap:8px;">
                <button type="button" class="btn-island" id="btnPublishStory" style="width:100%;justify-content:center;" ${this.isSaving ? 'disabled' : ''}>
                  <span>${this.isSaving ? 'Saving...' : (this.editStoryId ? 'Save Universe Changes' : 'Publish Universe')}</span>
                  <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-check"></i></span>
                </button>
                <button type="button" class="btn-secondary" id="btnSaveDraftStory" style="width:100%;justify-content:center;" ${this.isSaving ? 'disabled' : ''}>
                  <span>Save as Draft</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  renderCastEditorItemsHtml() {
    if (this.draft.cast.length === 0) {
      return '<p class="hint" style="margin:0;">No cast members yet. Add a character to populate scenes.</p>';
    }
    return this.draft.cast.map((m, idx) => {
      const avatarSrc = isSafeImageSrc(m.avatar)
        ? m.avatar
        : `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(m.name || `cast_${idx}`)}`;
      return `
        <div class="story-editor-item" data-cast-idx="${idx}">
          <div class="story-editor-item-head">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <img class="story-cast-avatar-preview" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(m.name || 'Cast')}" onerror="this.onerror=null;this.src='/favicon.svg'" />
              <div>
                <strong style="color:var(--text-primary);">${escapeHtml(m.name || `Character ${idx + 1}`)}</strong>
                <div class="mono-tag">${escapeHtml(m.roleTier)}</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="btn-secondary btn-sm" data-crop-cast="${idx}">Crop Avatar</button>
              <button type="button" class="btn-ghost btn-sm" data-remove-cast="${idx}">Remove</button>
            </div>
          </div>
          <div class="form-row-2col">
            <div class="form-group" style="margin:0;">
              <label>Name *</label>
              <input type="text" class="form-input" data-cast-field="name" data-cast-idx="${idx}" value="${escapeHtml(m.name)}" />
            </div>
            <div class="form-group" style="margin:0;">
              <label>Role Tier</label>
              <div class="select-wrap">
                <select class="select-control" data-cast-field="roleTier" data-cast-idx="${idx}">
                  <option value="lead" ${m.roleTier === 'lead' ? 'selected' : ''}>Lead</option>
                  <option value="supporting" ${m.roleTier === 'supporting' ? 'selected' : ''}>Supporting</option>
                  <option value="antagonist" ${m.roleTier === 'antagonist' ? 'selected' : ''}>Antagonist</option>
                  <option value="minor" ${m.roleTier === 'minor' ? 'selected' : ''}>Minor</option>
                </select>
              </div>
            </div>
          </div>
          <div class="form-row-2col">
            <div class="form-group" style="margin:0;">
              <label>Avatar URL</label>
              <input type="text" class="form-input" data-cast-field="avatar" data-cast-idx="${idx}" value="${escapeHtml(m.avatar)}" />
            </div>
            <div class="form-group" style="margin:0;">
              <label>Speech Style / Voice</label>
              <input type="text" class="form-input" data-cast-field="speechStyle" data-cast-idx="${idx}" value="${escapeHtml(m.speechStyle)}" />
            </div>
          </div>
          <div class="form-row-2col">
            <div class="form-group" style="margin:0;">
              <label>Personality &amp; Motivation</label>
              <textarea class="form-textarea" rows="2" data-cast-field="motivation" data-cast-idx="${idx}">${escapeHtml(m.motivation || m.personality)}</textarea>
            </div>
            <div class="form-group" style="margin:0;">
              <label>Friction Trigger &amp; Canon Intro</label>
              <textarea class="form-textarea" rows="2" data-cast-field="frictionTrigger" data-cast-idx="${idx}">${escapeHtml(m.frictionTrigger || m.canonArcIntro)}</textarea>
            </div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:.82rem;color:var(--text-secondary);cursor:pointer;">
            <input type="checkbox" data-cast-playable="${idx}" ${m.isPlayableCanon !== false ? 'checked' : ''} />
            <span>Playable Canon Character in Pre-Play Lobby</span>
          </label>
        </div>
      `;
    }).join('');
  }

  renderLoreEditorItemsHtml() {
    if (this.draft.lorebooks.length === 0) {
      return '<p class="hint" style="margin:0;">No lorebook entries yet. Add locations, factions, or rules that trigger dynamically when mentioned.</p>';
    }
    return this.draft.lorebooks.map((l, idx) => `
      <div class="story-editor-item" data-lore-idx="${idx}">
        <div class="story-editor-item-head">
          <strong style="color:var(--text-primary);">${escapeHtml(l.title || `Lore Entry ${idx + 1}`)}</strong>
          <button type="button" class="btn-ghost btn-sm" data-remove-lore="${idx}">Remove</button>
        </div>
        <div class="form-row-2col">
          <div class="form-group" style="margin:0;">
            <label>Title *</label>
            <input type="text" class="form-input" data-lore-field="title" data-lore-idx="${idx}" value="${escapeHtml(l.title)}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label>Category</label>
            <div class="select-wrap">
              <select class="select-control" data-lore-field="category" data-lore-idx="${idx}">
                <option value="location" ${l.category === 'location' ? 'selected' : ''}>Location</option>
                <option value="faction" ${l.category === 'faction' ? 'selected' : ''}>Faction</option>
                <option value="rule" ${l.category === 'rule' ? 'selected' : ''}>Rule</option>
                <option value="event" ${l.category === 'event' ? 'selected' : ''}>Event</option>
                <option value="arc" ${l.category === 'arc' ? 'selected' : ''}>Arc</option>
                <option value="item" ${l.category === 'item' ? 'selected' : ''}>Item</option>
                <option value="lore" ${l.category === 'lore' ? 'selected' : ''}>General Lore</option>
              </select>
            </div>
          </div>
        </div>
        <div class="form-row-2col">
          <div class="form-group" style="margin:0;">
            <label>Trigger Keywords (comma-separated)</label>
            <input type="text" class="form-input" data-lore-field="keywords" data-lore-idx="${idx}" value="${escapeHtml((l.keywords || []).join(', '))}" />
          </div>
          <div class="form-group" style="margin:0;">
            <label>Priority (1–10)</label>
            <input type="number" min="1" max="10" class="form-input" data-lore-field="priority" data-lore-idx="${idx}" value="${Number(l.priority) || 5}" />
          </div>
        </div>
        <div class="form-group" style="margin:0;">
          <label>Lore Content (max 800 chars)</label>
          <textarea class="form-textarea" rows="2" maxlength="800" data-lore-field="content" data-lore-idx="${idx}">${escapeHtml(l.content)}</textarea>
        </div>
      </div>
    `).join('');
  }

  bindWorldIdentityInputs() {
    document.getElementById('storyTitleInput')?.addEventListener('input', (e) => {
      this.draft.title = e.target.value;
      const previewTitle = document.getElementById('previewStoryTitle');
      if (previewTitle) previewTitle.textContent = this.draft.title || (this.draft.originType === 'original' ? 'Untitled Original Story' : 'Untitled Universe');
    });
    document.getElementById('storyGenreInput')?.addEventListener('input', (e) => {
      this.draft.genreTags = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
    });
    document.getElementById('storyTaglineInput')?.addEventListener('input', (e) => {
      this.draft.tagline = e.target.value;
      const previewTagline = document.getElementById('previewStoryTagline');
      if (previewTagline) previewTagline.textContent = this.draft.tagline || this.draft.worldPremise.slice(0, 120) || 'Ready to enter.';
    });
    document.getElementById('storyToneInput')?.addEventListener('input', (e) => {
      this.draft.toneStyle = e.target.value;
    });
    document.getElementById('storyCoverInput')?.addEventListener('input', (e) => {
      this.draft.coverImage = e.target.value.trim();
      const previewCover = document.getElementById('previewStoryCover');
      if (previewCover) {
        previewCover.src = isSafeImageSrc(this.draft.coverImage) ? this.draft.coverImage : '/favicon.svg';
      }
    });
    document.getElementById('storyPremiseInput')?.addEventListener('input', (e) => {
      this.draft.worldPremise = e.target.value;
    });
    document.getElementById('storyRulesInput')?.addEventListener('input', (e) => {
      this.draft.worldRules = e.target.value;
    });
    document.getElementById('storyVisibilitySelect')?.addEventListener('change', (e) => {
      this.draft.visibility = e.target.value === 'draft' ? 'draft' : 'public';
    });
    document.getElementById('btnCropStoryCover')?.addEventListener('click', () => {
      openImageCropper({
        title: 'Crop Story Cover Image',
        shape: 'rect',
        initialImage: this.draft.coverImage || null,
        onCrop: ({ url }) => {
          this.draft.coverImage = url;
          this.render();
          showToast('Cover image updated.');
        },
      });
    });
  }

  bindCastAndLoreEditorEvents() {
    document.querySelectorAll('[data-cast-field]').forEach(el => {
      const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evtName, () => {
        const idx = Number(el.dataset.castIdx);
        const field = el.dataset.castField;
        const member = this.draft.cast[idx];
        if (!member || !field) return;
        member[field] = el.value;
        if (field === 'motivation' && !member.personality) member.personality = el.value;
      });
    });
    document.querySelectorAll('[data-cast-playable]').forEach(cb => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.dataset.castPlayable);
        if (this.draft.cast[idx]) this.draft.cast[idx].isPlayableCanon = cb.checked;
      });
    });
    document.querySelectorAll('[data-remove-cast]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeCast);
        this.draft.cast.splice(idx, 1);
        this.render();
      });
    });
    document.querySelectorAll('[data-crop-cast]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cropCast);
        const member = this.draft.cast[idx];
        if (!member) return;
        openImageCropper({
          title: `Portrait — ${member.name || 'Cast Member'}`,
          shape: 'circle',
          initialImage: member.avatar || null,
          onCrop: ({ url }) => {
            member.avatar = url;
            this.render();
          },
        });
      });
    });

    document.querySelectorAll('[data-lore-field]').forEach(el => {
      const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evtName, () => {
        const idx = Number(el.dataset.loreIdx);
        const field = el.dataset.loreField;
        const entry = this.draft.lorebooks[idx];
        if (!entry || !field) return;
        if (field === 'keywords') {
          entry.keywords = el.value.split(',').map(s => s.trim()).filter(Boolean);
        } else if (field === 'priority') {
          entry.priority = Math.min(10, Math.max(1, Number(el.value) || 5));
        } else if (field === 'content') {
          entry.content = el.value.slice(0, 800);
        } else {
          entry[field] = el.value;
        }
      });
    });
    document.querySelectorAll('[data-remove-lore]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeLore);
        this.draft.lorebooks.splice(idx, 1);
        this.render();
      });
    });
  }

  bindWikiAlterEvents() {
    this.bindWorldIdentityInputs();
    this.bindCastAndLoreEditorEvents();

    document.querySelectorAll('[data-milestone-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const arcIdx = Number(btn.dataset.arcIdx);
        const mIdx = Number(btn.dataset.mIdx);
        const action = btn.dataset.milestoneAction;
        const arc = this.draft.arcs[arcIdx];
        const milestone = arc?.canonMilestones?.[mIdx];
        if (!milestone) return;
        this.setMilestoneState(milestone, action, arc.title);
        this.render();
      });
    });

    document.querySelectorAll('[data-milestone-replacement]').forEach(ta => {
      ta.addEventListener('input', () => {
        const idx = Number(ta.dataset.milestoneReplacement);
        if (this.draft.canonOverrides[idx]) {
          this.draft.canonOverrides[idx].replacement = ta.value;
        }
      });
    });

    document.querySelectorAll('[data-add-arc-milestone]').forEach(btn => {
      btn.addEventListener('click', () => {
        const arcIdx = Number(btn.dataset.addArcMilestone);
        const arc = this.draft.arcs[arcIdx];
        if (!arc) return;
        const input = document.querySelector(`[data-new-milestone-input="${arcIdx}"]`);
        const label = (input?.value || '').trim();
        if (!label) {
          showToast('Enter an event description first.');
          input?.focus();
          return;
        }
        arc.canonMilestones.push(label);
        this.draft.canonOverrides.push({
          id: makeId('ov'),
          type: 'add_fact',
          target: arc.title,
          replacement: label,
          note: arc.title,
        });
        this.render();
      });
    });

    document.querySelectorAll('[data-new-milestone-input]').forEach(input => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const arcIdx = input.dataset.newMilestoneInput;
          document.querySelector(`[data-add-arc-milestone="${arcIdx}"]`)?.click();
        }
      });
    });

    document.getElementById('btnPresetSpouse')?.addEventListener('click', () => {
      const firstCast = this.draft.cast[0]?.name || 'Kana Arima';
      this.draft.canonOverrides.push({
        id: makeId('ov'),
        type: 'alter_relationship',
        target: firstCast,
        replacement: `User is ${firstCast}'s spouse and closest confidant`,
        note: 'Custom relationship',
      });
      this.render();
    });

    document.getElementById('btnPresetRefused')?.addEventListener('click', () => {
      const firstCast = this.draft.cast[0]?.name || 'Kana Arima';
      this.draft.canonOverrides.push({
        id: makeId('ov'),
        type: 'alter_event',
        target: `${firstCast} canon career choice`,
        replacement: `Instead of ${firstCast} following their original canon path, they refused and chose a different future`,
        note: 'Divergent path',
      });
      this.render();
    });

    document.getElementById('btnAddTruthRule')?.addEventListener('click', () => {
      this.draft.canonOverrides.push({
        id: makeId('ov'),
        type: 'add_fact',
        target: 'World Truth',
        replacement: '',
        note: '',
      });
      this.render();
    });

    document.querySelectorAll('[data-ov-field]').forEach(el => {
      const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evtName, () => {
        const idx = Number(el.dataset.ovIdx);
        const field = el.dataset.ovField;
        if (this.draft.canonOverrides[idx] && field) {
          this.draft.canonOverrides[idx][field] = el.value;
        }
      });
    });

    document.querySelectorAll('[data-remove-ov]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeOv);
        this.draft.canonOverrides.splice(idx, 1);
        this.render();
      });
    });

    document.getElementById('btnAddWikiCastMember')?.addEventListener('click', () => {
      this.draft.cast.push({
        id: makeId('cast'),
        storyId: this.draft.id || '',
        sourceCharacterId: null,
        name: 'New Character',
        roleTier: 'supporting',
        avatar: '',
        appearance: '',
        personality: '',
        motivation: '',
        frictionTrigger: '',
        speechStyle: '',
        canonArcIntro: '',
        keywords: [],
        isPlayableCanon: true,
        wikiUrl: '',
        sortOrder: this.draft.cast.length,
      });
      this.render();
    });

    document.getElementById('btnAddWikiLoreEntry')?.addEventListener('click', () => {
      this.draft.lorebooks.push({
        id: makeId('lore'),
        storyId: this.draft.id || '',
        title: 'New Lore Entry',
        category: 'location',
        keywords: [],
        content: '',
        priority: 5,
        cooldownTurns: 2,
        arcScope: '',
      });
      this.render();
    });

    document.getElementById('btnPropagateRipple')?.addEventListener('click', () => this.runRippleSync());
    document.getElementById('btnPublishStory')?.addEventListener('click', () => this.saveStory(this.draft.visibility || 'public'));
    document.getElementById('btnSaveDraftStory')?.addEventListener('click', () => this.saveStory('draft'));
  }

  async runRippleSync() {
    if (this.isRippleSyncing) return;
    this.isRippleSyncing = true;
    this.render();
    try {
      const res = await api.applyWikiCanonOverrides({
        draft: this.draft,
        canonOverrides: this.draft.canonOverrides,
      });
      if (res?.draft) {
        const preservedId = this.draft.id;
        this.draft = normalizeDraft(res.draft, 'wiki', this.draft.creator);
        if (preservedId) this.draft.id = preservedId;
      }
      showToast(res?.summary || 'Ripple effects propagated across cast, arcs, and lorebooks.');
    } catch (err) {
      showToast(err?.message || 'Failed to propagate ripple effects.');
    } finally {
      this.isRippleSyncing = false;
      this.render();
    }
  }

  renderOriginalWizardHtml() {
    const steps = [
      { idx: 0, label: 'Premise & Rules' },
      { idx: 1, label: 'Cast Roster' },
      { idx: 2, label: 'Lore & Event Deck' },
      { idx: 3, label: 'Opening Hooks' },
    ];
    const d = this.draft;
    const safeCover = isSafeImageSrc(d.coverImage) ? d.coverImage : '/favicon.svg';

    let bodyHtml = '';
    if (this.originalStep === 0) {
      bodyHtml = `
        <div class="double-bezel-shell">
          <div class="double-bezel-core studio-card">
            <div class="card-header-row">
              <h2 class="card-heading">Step 1 — World Premise &amp; Rules</h2>
              <button type="button" class="btn-secondary btn-sm story-coauthor-btn" id="btnAssistPremise" ${this.assistingStep === 'premise' ? 'disabled' : ''}>
                <i class="ph-light ph-magic-wand"></i>
                <span>${this.assistingStep === 'premise' ? 'Thinking...' : 'AI Co-Author'}</span>
              </button>
            </div>
            <div class="form-row-2col">
              <div class="form-group">
                <label for="storyTitleInput">Story Title *</label>
                <input type="text" class="form-input" id="storyTitleInput" value="${escapeHtml(d.title)}" placeholder="The Clockwork Conservatory" required />
              </div>
              <div class="form-group">
                <label for="storyGenreInput">Genre Tags (comma-separated)</label>
                <input type="text" class="form-input" id="storyGenreInput" value="${escapeHtml(d.genreTags.join(', '))}" placeholder="Fantasy, Mystery, Ensemble" />
              </div>
            </div>
            <div class="form-row-2col">
              <div class="form-group">
                <label for="storyTaglineInput">Tagline</label>
                <input type="text" class="form-input" id="storyTaglineInput" value="${escapeHtml(d.tagline)}" placeholder="Where every chime rewrites a forgotten oath." />
              </div>
              <div class="form-group">
                <label for="storyToneInput">Tone &amp; Narrative Voice</label>
                <input type="text" class="form-input" id="storyToneInput" value="${escapeHtml(d.toneStyle)}" placeholder="Atmospheric, high-stakes ensemble" />
              </div>
            </div>
            <div class="form-group">
              <label for="storyCoverInput">Cover Image URL</label>
              <div class="inline-input-group">
                <input type="text" class="form-input" id="storyCoverInput" value="${escapeHtml(d.coverImage)}" placeholder="https://..." />
                <button type="button" class="btn-secondary" id="btnCropStoryCover">
                  <i class="ph-light ph-crop"></i>
                  <span>Upload &amp; Crop</span>
                </button>
              </div>
            </div>
            <div class="form-group">
              <label for="storyPremiseInput">World Premise *</label>
              <textarea class="form-textarea" id="storyPremiseInput" rows="4" placeholder="Describe the core conflict, setting, and central mystery or stakes...">${escapeHtml(d.worldPremise)}</textarea>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label for="storyRulesInput">World Rules &amp; Mechanics</label>
              <textarea class="form-textarea" id="storyRulesInput" rows="3" placeholder="Magic rules, social taboos, technology limits, or survival constraints...">${escapeHtml(d.worldRules)}</textarea>
            </div>
            <div class="story-step-footer">
              <span></span>
              <button type="button" class="btn-island" id="btnNextStep1">
                <span>Next: Cast Roster</span>
                <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-arrow-right"></i></span>
              </button>
            </div>
          </div>
        </div>
      `;
    } else if (this.originalStep === 1) {
      bodyHtml = `
        <div class="double-bezel-shell">
          <div class="double-bezel-core studio-card">
            <div class="card-header-row" style="flex-wrap:wrap;">
              <h2 class="card-heading">Step 2 — Cast Roster (${d.cast.length})</h2>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn-secondary btn-sm" id="btnOpenImportModal">
                  <i class="ph-light ph-users"></i>
                  <span>Import from My Characters</span>
                </button>
                <button type="button" class="btn-secondary btn-sm story-coauthor-btn" id="btnAssistCast" ${this.assistingStep === 'cast' ? 'disabled' : ''}>
                  <i class="ph-light ph-magic-wand"></i>
                  <span>${this.assistingStep === 'cast' ? 'Suggesting...' : 'AI Suggest Cast'}</span>
                </button>
                <button type="button" class="btn-secondary btn-sm" id="btnAddOriginalCast">
                  <i class="ph-light ph-plus"></i>
                  <span>Add Custom Cast</span>
                </button>
              </div>
            </div>
            <p class="card-hint">Assemble the characters who drive this world. Import your existing characters or create ensemble members with conflicting motivations.</p>
            <div class="story-cast-editor-list">
              ${this.renderCastEditorItemsHtml()}
            </div>
            <div class="story-step-footer">
              <button type="button" class="btn-ghost" id="btnPrevStep">
                <i class="ph-light ph-arrow-left"></i>
                <span>Back</span>
              </button>
              <button type="button" class="btn-island" id="btnNextStep2">
                <span>Next: Lore &amp; Event Deck</span>
                <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-arrow-right"></i></span>
              </button>
            </div>
          </div>
        </div>
      `;
    } else if (this.originalStep === 2) {
      bodyHtml = `
        <div class="double-bezel-shell">
          <div class="double-bezel-core studio-card">
            <div class="card-header-row" style="flex-wrap:wrap;">
              <h2 class="card-heading">Step 3 — Locations, Factions &amp; Event Deck</h2>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn-secondary btn-sm story-coauthor-btn" id="btnAssistLore" ${this.assistingStep === 'lore' ? 'disabled' : ''}>
                  <i class="ph-light ph-magic-wand"></i>
                  <span>${this.assistingStep === 'lore' ? 'Generating...' : 'AI Suggest Lore & Events'}</span>
                </button>
                <button type="button" class="btn-secondary btn-sm" id="btnAddOriginalLore">
                  <i class="ph-light ph-plus"></i>
                  <span>Add Lore Entry</span>
                </button>
                <button type="button" class="btn-secondary btn-sm" id="btnAddEventSeed">
                  <i class="ph-light ph-lightning"></i>
                  <span>Add Event Seed</span>
                </button>
              </div>
            </div>

            <div class="story-lore-editor-list">
              ${this.renderLoreEditorItemsHtml()}
            </div>

            <div class="atlas-section">
              <h3 style="margin:0 0 10px;font-size:.98rem;color:var(--text-primary);">Dynamic Event Deck (${d.eventDeck.length})</h3>
              <div class="story-event-deck-list">
                ${d.eventDeck.length === 0 ? '<p class="hint" style="margin:0;">No random/tension event seeds yet. Add events the Story Director can trigger during quiet turns.</p>' : d.eventDeck.map((ev, idx) => `
                  <div class="story-editor-item">
                    <div class="story-editor-item-head">
                      <strong style="color:var(--text-primary);">${escapeHtml(ev.title || `Event ${idx + 1}`)}</strong>
                      <button type="button" class="btn-ghost btn-sm" data-remove-event="${idx}">Remove</button>
                    </div>
                    <div class="form-row-2col">
                      <div class="form-group" style="margin:0;">
                        <label>Event Title</label>
                        <input type="text" class="form-input" data-event-field="title" data-event-idx="${idx}" value="${escapeHtml(ev.title)}" />
                      </div>
                      <div class="form-group" style="margin:0;">
                        <label>Trigger Hint</label>
                        <input type="text" class="form-input" data-event-field="triggerHint" data-event-idx="${idx}" value="${escapeHtml(ev.triggerHint || '')}" placeholder="When tension rises or at midnight" />
                      </div>
                    </div>
                    <div class="form-group" style="margin:0;">
                      <label>Description</label>
                      <textarea class="form-textarea" rows="2" data-event-field="description" data-event-idx="${idx}">${escapeHtml(ev.description)}</textarea>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <div class="story-step-footer">
              <button type="button" class="btn-ghost" id="btnPrevStep">
                <i class="ph-light ph-arrow-left"></i>
                <span>Back</span>
              </button>
              <button type="button" class="btn-island" id="btnNextStep3">
                <span>Next: Opening Hooks</span>
                <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-arrow-right"></i></span>
              </button>
            </div>
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="double-bezel-shell">
          <div class="double-bezel-core studio-card">
            <div class="card-header-row" style="flex-wrap:wrap;">
              <h2 class="card-heading">Step 4 — Opening Scenario Hooks (${d.startingHooks.length}/3)</h2>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn-secondary btn-sm story-coauthor-btn" id="btnAssistOpening" ${this.assistingStep === 'opening' ? 'disabled' : ''}>
                  <i class="ph-light ph-magic-wand"></i>
                  <span>${this.assistingStep === 'opening' ? 'Drafting...' : 'AI Suggest Hooks'}</span>
                </button>
                ${d.startingHooks.length < 3 ? `
                  <button type="button" class="btn-secondary btn-sm" id="btnAddStartingHook">
                    <i class="ph-light ph-plus"></i>
                    <span>Add Hook</span>
                  </button>
                ` : ''}
              </div>
            </div>
            <p class="card-hint">Provide 1 to 3 starting scenarios players can choose from in the Pre-Play Lobby.</p>

            <div class="story-hooks-list">
              ${d.startingHooks.map((hook, idx) => `
                <div class="story-editor-item">
                  <div class="story-editor-item-head">
                    <strong style="color:var(--text-primary);">Hook ${idx + 1}</strong>
                    ${d.startingHooks.length > 1 ? `<button type="button" class="btn-ghost btn-sm" data-remove-hook="${idx}">Remove</button>` : ''}
                  </div>
                  <div class="form-row-2col">
                    <div class="form-group" style="margin:0;">
                      <label>Hook Title *</label>
                      <input type="text" class="form-input" data-hook-field="title" data-hook-idx="${idx}" value="${escapeHtml(hook.title)}" />
                    </div>
                    <div class="form-group" style="margin:0;">
                      <label>Active Cast Names (comma-separated)</label>
                      <input type="text" class="form-input" data-hook-field="activeCastNames" data-hook-idx="${idx}" value="${escapeHtml((hook.activeCastNames || []).join(', '))}" placeholder="${escapeHtml(d.cast.slice(0, 2).map(c => c.name).join(', '))}" />
                    </div>
                  </div>
                  <div class="form-group" style="margin:0;">
                    <label>Summary</label>
                    <input type="text" class="form-input" data-hook-field="summary" data-hook-idx="${idx}" value="${escapeHtml(hook.summary)}" />
                  </div>
                  <div class="form-group" style="margin:0;">
                    <label>Opening Scene Narrative</label>
                    <textarea class="form-textarea" rows="3" data-hook-field="openingScene" data-hook-idx="${idx}">${escapeHtml(hook.openingScene)}</textarea>
                  </div>
                </div>
              `).join('')}
            </div>

            <div class="story-step-footer">
              <button type="button" class="btn-ghost" id="btnPrevStep">
                <i class="ph-light ph-arrow-left"></i>
                <span>Back</span>
              </button>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn-secondary" id="btnSaveDraftStory" ${this.isSaving ? 'disabled' : ''}>Save as Draft</button>
                <button type="button" class="btn-island" id="btnPublishStory" ${this.isSaving ? 'disabled' : ''}>
                  <span>${this.isSaving ? 'Saving...' : (this.editStoryId ? 'Save Story Changes' : 'Publish Story')}</span>
                  <span class="btn-island-icon" aria-hidden="true"><i class="ph-light ph-check"></i></span>
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="story-stepper" role="tablist" aria-label="Original Story Architect Steps">
        ${steps.map(s => {
          const isActive = s.idx === this.originalStep;
          const isComplete = s.idx < this.originalStep;
          const disabled = s.idx > this.maxUnlockedStep && !this.editStoryId;
          return `
            <button type="button" class="story-step-pill ${isActive ? 'is-active' : ''} ${isComplete ? 'is-complete' : ''}" data-wizard-step="${s.idx}" ${disabled ? 'disabled' : ''} role="tab" aria-selected="${isActive}">
              <span class="story-step-num">${isComplete ? '✓' : (s.idx + 1)}</span>
              <span>${escapeHtml(s.label)}</span>
            </button>
          `;
        }).join('')}
      </div>

      <div class="studio-grid">
        <div class="studio-left-col" id="studio-fields">
          ${bodyHtml}
        </div>
        <div class="studio-right-col" id="studio-preview">
          <div class="double-bezel-shell sticky-preview-shell">
            <div class="double-bezel-core studio-card">
              <div class="card-header-row">
                <h2 class="card-heading">Story Summary</h2>
                <span class="story-origin-badge is-original">Original</span>
              </div>
              <div class="preview-avatar-frame">
                <img id="previewStoryCover" src="${escapeHtml(safeCover)}" alt="${escapeHtml(d.title || 'Story cover')}" onerror="this.onerror=null;this.src='/favicon.svg'" />
              </div>
              <div>
                <div class="preview-dossier-name" id="previewStoryTitle">${escapeHtml(d.title || 'Untitled Original Story')}</div>
                <div class="preview-dossier-tagline" id="previewStoryTagline">${escapeHtml(d.tagline || d.worldPremise.slice(0, 120) || 'Your original world awaits.')}</div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                  <span class="mono-tag">${d.cast.length} Cast</span>
                  <span class="mono-tag">${d.lorebooks.length} Lore</span>
                  <span class="mono-tag">${d.eventDeck.length} Events</span>
                  <span class="mono-tag">${d.startingHooks.length} Hooks</span>
                </div>
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label for="storyVisibilitySelect">Visibility</label>
                <div class="select-wrap">
                  <select class="select-control" id="storyVisibilitySelect">
                    <option value="public" ${d.visibility === 'public' ? 'selected' : ''}>Public — Listed in Stories Discover</option>
                    <option value="draft" ${d.visibility === 'draft' ? 'selected' : ''}>Draft — Private to you</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  bindOriginalWizardEvents() {
    document.querySelectorAll('[data-wizard-step]').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetStep = Number(btn.dataset.wizardStep);
        if (Number.isFinite(targetStep)) {
          this.originalStep = targetStep;
          this.render();
        }
      });
    });

    document.getElementById('storyVisibilitySelect')?.addEventListener('change', (e) => {
      this.draft.visibility = e.target.value === 'draft' ? 'draft' : 'public';
    });

    document.getElementById('btnPrevStep')?.addEventListener('click', () => {
      this.originalStep = Math.max(0, this.originalStep - 1);
      this.render();
    });

    if (this.originalStep === 0) {
      this.bindWorldIdentityInputs();
      document.getElementById('btnAssistPremise')?.addEventListener('click', () => this.runOriginalAssist('premise'));
      document.getElementById('btnNextStep1')?.addEventListener('click', () => {
        if (!this.draft.title.trim()) {
          showToast('Please enter a Story Title first.');
          document.getElementById('storyTitleInput')?.focus();
          return;
        }
        this.originalStep = 1;
        this.maxUnlockedStep = Math.max(this.maxUnlockedStep, 1);
        this.render();
      });
    } else if (this.originalStep === 1) {
      this.bindCastAndLoreEditorEvents();
      document.getElementById('btnOpenImportModal')?.addEventListener('click', (e) => this.openImportModal(e.currentTarget));
      document.getElementById('btnAssistCast')?.addEventListener('click', () => this.runOriginalAssist('cast'));
      document.getElementById('btnAddOriginalCast')?.addEventListener('click', () => {
        this.draft.cast.push({
          id: makeId('cast'),
          storyId: this.draft.id || '',
          sourceCharacterId: null,
          name: 'New Character',
          roleTier: this.draft.cast.length === 0 ? 'lead' : 'supporting',
          avatar: '',
          appearance: '',
          personality: '',
          motivation: '',
          frictionTrigger: '',
          speechStyle: '',
          canonArcIntro: '',
          keywords: [],
          isPlayableCanon: false,
          wikiUrl: '',
          sortOrder: this.draft.cast.length,
        });
        this.render();
      });
      document.getElementById('btnNextStep2')?.addEventListener('click', () => {
        this.originalStep = 2;
        this.maxUnlockedStep = Math.max(this.maxUnlockedStep, 2);
        this.render();
      });
    } else if (this.originalStep === 2) {
      this.bindCastAndLoreEditorEvents();
      document.getElementById('btnAssistLore')?.addEventListener('click', () => this.runOriginalAssist('lore'));
      document.getElementById('btnAddOriginalLore')?.addEventListener('click', () => {
        this.draft.lorebooks.push({
          id: makeId('lore'),
          storyId: this.draft.id || '',
          title: 'New Location or Faction',
          category: 'location',
          keywords: [],
          content: '',
          priority: 5,
          cooldownTurns: 2,
          arcScope: '',
        });
        this.render();
      });
      document.getElementById('btnAddEventSeed')?.addEventListener('click', () => {
        this.draft.eventDeck.push({
          id: makeId('evt'),
          title: 'Sudden Turning Point',
          description: '',
          triggerHint: '',
          weight: 1,
        });
        this.render();
      });
      document.querySelectorAll('[data-event-field]').forEach(el => {
        el.addEventListener('input', () => {
          const idx = Number(el.dataset.eventIdx);
          const field = el.dataset.eventField;
          if (this.draft.eventDeck[idx] && field) {
            this.draft.eventDeck[idx][field] = el.value;
          }
        });
      });
      document.querySelectorAll('[data-remove-event]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.draft.eventDeck.splice(Number(btn.dataset.removeEvent), 1);
          this.render();
        });
      });
      document.getElementById('btnNextStep3')?.addEventListener('click', () => {
        this.originalStep = 3;
        this.maxUnlockedStep = Math.max(this.maxUnlockedStep, 3);
        this.render();
      });
    } else {
      document.getElementById('btnAssistOpening')?.addEventListener('click', () => this.runOriginalAssist('opening'));
      document.getElementById('btnAddStartingHook')?.addEventListener('click', () => {
        if (this.draft.startingHooks.length >= 3) return;
        this.draft.startingHooks.push({
          id: makeId('hook'),
          title: `Opening Hook ${this.draft.startingHooks.length + 1}`,
          summary: '',
          openingScene: '',
          activeCastNames: [],
        });
        this.render();
      });
      document.querySelectorAll('[data-hook-field]').forEach(el => {
        el.addEventListener('input', () => {
          const idx = Number(el.dataset.hookIdx);
          const field = el.dataset.hookField;
          const hook = this.draft.startingHooks[idx];
          if (!hook || !field) return;
          if (field === 'activeCastNames') {
            hook.activeCastNames = el.value.split(',').map(s => s.trim()).filter(Boolean);
          } else {
            hook[field] = el.value;
          }
        });
      });
      document.querySelectorAll('[data-remove-hook]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (this.draft.startingHooks.length <= 1) return;
          this.draft.startingHooks.splice(Number(btn.dataset.removeHook), 1);
          this.render();
        });
      });
      document.getElementById('btnPublishStory')?.addEventListener('click', () => this.saveStory(this.draft.visibility || 'public'));
      document.getElementById('btnSaveDraftStory')?.addEventListener('click', () => this.saveStory('draft'));
    }
  }

  async runOriginalAssist(step) {
    if (this.assistingStep) return;
    this.assistingStep = step;
    this.render();
    try {
      const res = await api.assistOriginalStory({
        step,
        context: {
          title: this.draft.title,
          tagline: this.draft.tagline,
          genreTags: this.draft.genreTags,
          worldPremise: this.draft.worldPremise,
          worldRules: this.draft.worldRules,
          toneStyle: this.draft.toneStyle,
          cast: this.draft.cast,
          lorebooks: this.draft.lorebooks,
          eventDeck: this.draft.eventDeck,
        },
      });
      const sug = res?.suggestion || res || {};
      if (step === 'premise') {
        const p = sug.premise && typeof sug.premise === 'object' ? sug.premise : sug;
        if (p.title && !this.draft.title) this.draft.title = String(p.title);
        if (p.tagline) this.draft.tagline = String(p.tagline);
        if (p.worldPremise) this.draft.worldPremise = String(p.worldPremise);
        if (p.worldRules) this.draft.worldRules = String(p.worldRules);
        if (p.toneStyle) this.draft.toneStyle = String(p.toneStyle);
        if (Array.isArray(p.genreTags) && p.genreTags.length) this.draft.genreTags = p.genreTags.map(String);
      } else if (step === 'cast' && Array.isArray(sug.cast)) {
        const normalized = normalizeDraft({ cast: sug.cast }, 'original', this.draft.creator).cast;
        this.draft.cast.push(...normalized);
      } else if (step === 'lore') {
        if (Array.isArray(sug.lorebooks)) {
          const normalizedLore = normalizeDraft({ lorebooks: sug.lorebooks }, 'original', this.draft.creator).lorebooks;
          this.draft.lorebooks.push(...normalizedLore);
        }
        if (Array.isArray(sug.eventDeck)) {
          const normalizedEvents = normalizeDraft({ eventDeck: sug.eventDeck }, 'original', this.draft.creator).eventDeck;
          this.draft.eventDeck.push(...normalizedEvents);
        }
      } else if (step === 'opening' && Array.isArray(sug.startingHooks)) {
        const normalizedHooks = normalizeDraft({ startingHooks: sug.startingHooks }, 'original', this.draft.creator).startingHooks;
        this.draft.startingHooks = normalizedHooks.slice(0, 3);
      }
      showToast('AI Co-Author suggestions applied!');
    } catch (err) {
      showToast(err?.message || 'AI Co-Author could not generate suggestions right now.');
    } finally {
      this.assistingStep = null;
      this.render();
    }
  }

  async openImportModal(triggerEl = null) {
    if (!this.importModal) return;
    this.importReturnFocus = triggerEl || document.activeElement;
    this.importSelectedIds = new Set();
    if (this.importSearchInput) this.importSearchInput.value = '';
    this.importModal.hidden = false;
    await this.loadImportCharacters();
    this.importSearchInput?.focus();
  }

  closeImportModal() {
    if (!this.importModal || this.importModal.hidden) return;
    this.importModal.hidden = true;
    this.importReturnFocus?.focus?.({ preventScroll: true });
    this.importReturnFocus = null;
  }

  async loadImportCharacters() {
    if (!this.importModalBody) return;
    this.importModalBody.innerHTML = '<p class="hint">Loading characters...</p>';
    try {
      const chars = await api.getCharacters(this.importScope === 'mine' ? { mine: true } : {});
      this.importCharacters = Array.isArray(chars) ? chars : [];
      if (this.btnToggleImportScope) {
        this.btnToggleImportScope.textContent = this.importScope === 'mine' ? 'Showing: My Characters' : 'Showing: All Characters';
      }
      this.renderImportCharactersList();
    } catch (err) {
      this.importModalBody.innerHTML = `<p class="hint">Could not load characters: ${escapeHtml(err?.message || 'error')}</p>`;
    }
  }

  renderImportCharactersList() {
    if (!this.importModalBody) return;
    const q = (this.importSearchInput?.value || '').trim().toLowerCase();
    const filtered = q
      ? this.importCharacters.filter(c => String(c.name || '').toLowerCase().includes(q))
      : this.importCharacters;

    if (this.importCounter) {
      this.importCounter.textContent = `${this.importSelectedIds.size} selected`;
    }

    if (filtered.length === 0) {
      this.importModalBody.innerHTML = `<p class="hint" style="grid-column:1/-1;">No characters found. Try toggling "${this.importScope === 'mine' ? 'Showing: My Characters' : 'Showing: All Characters'}".</p>`;
      return;
    }

    this.importModalBody.innerHTML = filtered.map((c, idx) => {
      const checked = this.importSelectedIds.has(c.id);
      const avatarSrc = isSafeImageSrc(c.avatar)
        ? c.avatar
        : `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(c.name || 'char')}`;
      return `
        <label class="wiki-candidate-card ${checked ? 'is-selected' : ''}" for="import-char-${idx}">
          <input type="checkbox" class="wiki-candidate-checkbox" id="import-char-${idx}" data-import-char-id="${escapeHtml(c.id)}" ${checked ? 'checked' : ''} />
          <img class="wiki-candidate-portrait" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(c.name)}" onerror="this.onerror=null;this.src='/favicon.svg'" />
          <div class="wiki-candidate-meta">
            <div class="wiki-candidate-title">${escapeHtml(c.name)}</div>
            <div class="wiki-candidate-blurb">${escapeHtml(c.tagline || c.personality || '')}</div>
          </div>
        </label>
      `;
    }).join('');

    this.importModalBody.querySelectorAll('[data-import-char-id]').forEach(cb => {
      cb.addEventListener('change', () => {
        const cid = cb.dataset.importCharId;
        if (cb.checked) this.importSelectedIds.add(cid);
        else this.importSelectedIds.delete(cid);
        this.renderImportCharactersList();
      });
    });
  }

  confirmImportCharacters() {
    const selected = this.importCharacters.filter(c => this.importSelectedIds.has(c.id));
    for (const c of selected) {
      if (this.draft.cast.some(existing => existing.sourceCharacterId === c.id)) continue;
      this.draft.cast.push({
        id: makeId('cast'),
        storyId: this.draft.id || '',
        sourceCharacterId: c.id,
        name: String(c.name || 'Imported Character'),
        roleTier: this.draft.cast.length === 0 ? 'lead' : 'supporting',
        avatar: String(c.avatar || ''),
        appearance: String(c.appearance || ''),
        personality: String(c.personality || ''),
        motivation: String(c.abilities || c.personality || ''),
        frictionTrigger: String(c.relationshipDynamic || ''),
        speechStyle: String(c.speakingStyle || ''),
        canonArcIntro: String(c.greeting || ''),
        keywords: Array.isArray(c.categories) ? c.categories.map(String) : [],
        isPlayableCanon: false,
        wikiUrl: '',
        sortOrder: this.draft.cast.length,
      });
    }
    this.closeImportModal();
    showToast(`Imported ${selected.length} ${selected.length === 1 ? 'character' : 'characters'} into cast.`);
    this.render();
  }

  async saveStory(visibility = 'public') {
    if (this.isSaving) return;
    if (!this.draft.title.trim()) {
      showToast('Please provide a Story Title before saving.');
      return;
    }

    const cleanOverrides = (this.draft.canonOverrides || [])
      .map(ov => ({
        ...ov,
        target: String(ov.target || '').trim(),
        replacement: String(ov.replacement || '').trim(),
        note: String(ov.note || '').trim(),
      }))
      .filter(ov => ov.target || ov.replacement);

    const cleanCast = (this.draft.cast || []).map((m, idx) => ({
      ...m,
      name: String(m.name || '').trim(),
      sortOrder: idx,
    }));
    const unnamedCastIdx = cleanCast.findIndex(m => !m.name);
    if (unnamedCastIdx !== -1) {
      showToast(`Cast member #${unnamedCastIdx + 1} needs a name.`);
      return;
    }

    const cleanLore = (this.draft.lorebooks || []).map(l => ({
      ...l,
      title: String(l.title || '').trim(),
      content: String(l.content || '').slice(0, 800),
    }));
    const untitledLoreIdx = cleanLore.findIndex(l => !l.title);
    if (untitledLoreIdx !== -1) {
      showToast(`Lore entry #${untitledLoreIdx + 1} needs a title.`);
      return;
    }

    this.isSaving = true;
    this.draft.visibility = visibility === 'draft' ? 'draft' : 'public';
    this.render();

    const payload = {
      ...this.draft,
      canonOverrides: cleanOverrides,
      cast: cleanCast,
      lorebooks: cleanLore,
    };

    try {
      const res = this.editStoryId
        ? await api.updateStory(this.editStoryId, payload)
        : await api.createStory(payload);
      const saved = res?.story || res;
      showToast(this.editStoryId ? 'Story updated!' : 'Story created!');
      window.location.href = `/story?id=${encodeURIComponent(saved.id)}`;
    } catch (err) {
      showToast(err?.message || 'Failed to save story.');
      this.isSaving = false;
      this.render();
    }
  }

  async loadStoryForEdit(storyId) {
    try {
      const res = await api.getStory(storyId);
      const story = res?.story || res;
      if (!story || !story.id) throw new Error('Story not found.');
      this.editStoryId = story.id;
      this.draft = normalizeDraft(story, story.originType || 'wiki', `@${this.currentUser?.username || 'you'}`);
      if (this.draft.originType === 'wiki') {
        this.stage = 'wiki-alter';
      } else {
        this.stage = 'original-wizard';
        this.originalStep = 0;
        this.maxUnlockedStep = 3;
      }
      this.revealStudio();
      this.render();
    } catch (err) {
      if (this.loadStatus) {
        this.loadStatus.hidden = false;
        this.loadStatus.innerHTML = `
          <div class="story-inline-alert" role="alert">
            <span>Could not load story: ${escapeHtml(err?.message || 'Unavailable')}</span>
            <button type="button" class="btn-secondary btn-sm" id="btnRetryStoryEdit">Try Again</button>
          </div>
        `;
        this.loadStatus.querySelector('#btnRetryStoryEdit')?.addEventListener('click', () => this.loadStoryForEdit(storyId));
      }
    }
  }

  bindGlobalEvents() {
    this.btnSwitchOrigin?.addEventListener('click', () => {
      if (this.editStoryId) return;
      this.stage = 'landing';
      this.render();
    });

    this.btnReset?.addEventListener('click', () => {
      if (this.editStoryId) {
        this.loadStoryForEdit(this.editStoryId);
        return;
      }
      this.discovery = null;
      this.wikiUrl = '';
      this.discoverError = '';
      this.selectedCastTitles.clear();
      this.selectedArcTitles.clear();
      this.selectedLoreTitles.clear();
      this.draft = createEmptyDraft(this.draft.originType, `@${this.currentUser?.username || 'you'}`);
      this.originalStep = 0;
      this.maxUnlockedStep = 0;
      if (this.stage === 'wiki-alter' || this.stage === 'wiki-compile') this.stage = 'wiki-discover';
      this.render();
      showToast('Draft reset.');
    });

    this.btnCloseImport?.addEventListener('click', () => this.closeImportModal());
    this.btnCancelImport?.addEventListener('click', () => this.closeImportModal());
    this.btnConfirmImport?.addEventListener('click', () => this.confirmImportCharacters());
    this.importSearchInput?.addEventListener('input', () => this.renderImportCharactersList());
    this.btnToggleImportScope?.addEventListener('click', () => {
      this.importScope = this.importScope === 'mine' ? 'all' : 'mine';
      this.loadImportCharacters();
    });
    this.importModal?.addEventListener('click', (e) => {
      if (e.target === this.importModal) this.closeImportModal();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.importModal && !this.importModal.hidden) {
        this.closeImportModal();
      }
    });
  }

  async init() {
    const user = await api.getCurrentUser().catch(() => null);
    if (!user) {
      const ret = window.location.pathname + window.location.search;
      window.location.href = `/auth?mode=signin&return=${encodeURIComponent(ret || '/create-story')}`;
      return;
    }
    this.currentUser = user;
    const sidebarReady = initSidebar('stories');
    this.bindGlobalEvents();

    const params = new URLSearchParams(window.location.search);
    const editId = params.get('id');
    const mode = params.get('mode');

    if (editId) {
      await Promise.all([this.loadStoryForEdit(editId), sidebarReady]);
      return;
    }

    this.draft = createEmptyDraft(mode === 'original' ? 'original' : 'wiki', `@${user.username}`);
    if (mode === 'wiki') {
      this.stage = 'wiki-discover';
    } else if (mode === 'original') {
      this.stage = 'original-wizard';
    } else {
      this.stage = 'landing';
    }

    this.revealStudio();
    this.render();
    await sidebarReady;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new StoryStudioApp();
  app.init();
});
