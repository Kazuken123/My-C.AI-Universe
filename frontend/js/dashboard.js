import { api } from './api.js';
import { sortStoryCatalog } from './shared/story-catalog.js';
import { initSidebar, showToast, escapeHtml, formatCount, bindSpotlightHover, deduplicateSessionsByCharacter, isSafeImageSrc } from './common.js';

class DashboardApp {
  constructor() {
    this.discoverGrid = document.getElementById('discover-grid');
    this.searchInput = document.getElementById('discoverSearch');
    this.sortSelect = document.getElementById('discoverSort');
    this.categoryBar = document.getElementById('category-pills');
    this.storyOriginBar = document.getElementById('story-origin-pills');
    this.featuredStory = document.getElementById('featured-story');
    this.modeToggle = document.getElementById('discover-mode-toggle');
    this.continueSection = document.getElementById('continue-chatting-section');
    this.continueRow = document.getElementById('continue-chatting-row');

    this.discoverMode = 'characters';
    this.activeCategory = 'All';
    this.activeStoryOrigin = 'all';
    this.characters = [];
    this.stories = [];
    this.currentUser = null;
    this.requestId = 0;
  }

  buildCardHtml(char) {
    const spanClass = 'bento-cell';
    const tags = Array.isArray(char.categories) ? char.categories : (char.categories || '').split(',').map(s => s.trim()).filter(Boolean);
    const rawAvatar = char.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(char.name)}`;
    const avatarUrl = rawAvatar.startsWith('/assets/avatars/') ? `${rawAvatar}?v=5` : rawAvatar;

    return `
      <div class="${spanClass}">
        <div class="double-bezel-shell card-shell" data-char-card="${escapeHtml(char.id)}" tabindex="0" role="group" aria-label="Character: ${escapeHtml(char.name)}. Press Enter to open chat." style="cursor: pointer;">
          <div class="double-bezel-core cai-card">
            <div class="cai-card-top">
              <div class="cai-avatar-wrap">
                <img class="cai-avatar" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(char.name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='https://api.dicebear.com/9.x/adventurer/svg?seed=Fallback'" />
              </div>
              <div class="cai-card-info">
                <div class="cai-card-name">${escapeHtml(char.name)}</div>
                <div class="cai-card-creator">Authored by ${escapeHtml((char.creator && char.creator !== '@you') ? char.creator : '@community')}</div>
                <div class="cai-card-tagline">${escapeHtml(char.tagline || '')}</div>
              </div>
            </div>

            <div class="cai-card-tags">
              ${tags.slice(0, 3).map(t => `<span class="tag-badge">${escapeHtml(t)}</span>`).join('')}
            </div>

            <div class="cai-card-footer">
              <div class="cai-card-stats">
                <button class="like-btn ${char.isLiked ? 'liked' : ''}" data-like-char="${escapeHtml(char.id)}" type="button" title="Like character" aria-label="${char.isLiked ? 'Unlike' : 'Like'} ${escapeHtml(char.name)}" aria-pressed="${Boolean(char.isLiked)}">
                  <i class="${char.isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart'}"></i>
                  <span>${formatCount(char.likes || 0)}</span>
                </button>
                <span class="mono-tag">${formatCount(char.interactions || 0)} chats</span>
              </div>
              <div class="cai-card-actions">
                <a href="/create?id=${encodeURIComponent(char.id)}" class="icon-btn" data-edit-char="${escapeHtml(char.id)}" title="Edit character" aria-label="Edit ${escapeHtml(char.name)}" onclick="event.stopPropagation();">
                  <i class="ph-light ph-pencil-simple"></i>
                </a>
                <a href="/chat?id=${encodeURIComponent(char.id)}" class="btn-secondary btn-sm" aria-label="Open chat with ${escapeHtml(char.name)}" title="Open chat with ${escapeHtml(char.name)}" data-enter-scene="${escapeHtml(char.id)}" onclick="event.stopPropagation();">
                  <i class="ph-light ph-chat-circle-dots"></i>
                  <span>Open chat</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  buildStoryCardHtml(story) {
    const isWiki = story.originType === 'wiki';
    const originLabel = isWiki ? 'Wiki Universe' : 'Original';
    const tags = Array.isArray(story.genreTags) ? story.genreTags : [];
    const safeCover = isSafeImageSrc(story.coverImage) ? story.coverImage : '/favicon.svg';
    const castList = Array.isArray(story.cast) ? story.cast : [];
    const castCount = Number.isFinite(Number(story.castCount)) ? Number(story.castCount) : castList.length;
    const arcOrHookCount = isWiki
      ? (Number.isFinite(Number(story.arcCount)) ? Number(story.arcCount) : (Array.isArray(story.arcs) ? story.arcs.length : 0))
      : (Number.isFinite(Number(story.hookCount)) ? Number(story.hookCount) : (Array.isArray(story.startingHooks) ? story.startingHooks.length : 0));
    const unitLabel = isWiki ? (arcOrHookCount === 1 ? 'arc' : 'arcs') : (arcOrHookCount === 1 ? 'hook' : 'hooks');
    const canModify = Boolean(
      this.currentUser &&
      ((story.ownerUserId && story.ownerUserId === this.currentUser.id) || this.currentUser.role === 'admin')
    );

    const visibleCast = castList.slice(0, 4);
    const overflowCount = Math.max(0, castCount - visibleCast.length);
    const castStackHtml = visibleCast.length > 0
      ? `
        <div class="story-card-cast-stack" aria-label="${castCount} cast members">
          ${visibleCast.map((member, idx) => {
            const name = member?.name || `Cast ${idx + 1}`;
            const rawSrc = member?.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(name)}`;
            const avatarSrc = isSafeImageSrc(rawSrc) ? rawSrc : `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(name)}`;
            return `<img class="story-card-cast-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(name)}" title="${escapeHtml(name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='/favicon.svg'" />`;
          }).join('')}
          ${overflowCount > 0 ? `<span class="story-card-cast-overflow">+${overflowCount}</span>` : ''}
        </div>
      `
      : `<span class="mono-tag">${castCount} cast</span>`;

    return `
      <div class="bento-cell">
        <div class="double-bezel-shell card-shell" data-story-card="${escapeHtml(story.id)}" tabindex="0" role="group" aria-label="Story: ${escapeHtml(story.title)}. Press Enter to open pre-play lobby." style="cursor: pointer;">
          <div class="double-bezel-core cai-card">
            <div class="cai-card-top">
              <div class="story-card-cover-wrap">
                <img class="story-card-cover" src="${escapeHtml(safeCover)}" alt="${escapeHtml(story.title)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='/favicon.svg'" />
              </div>
              <div class="cai-card-info">
                <div class="story-card-header-badges">
                  <span class="story-card-origin-pill ${isWiki ? 'is-wiki' : 'is-original'}">${escapeHtml(originLabel)}</span>
                  <span class="story-card-arc-badge">${arcOrHookCount} ${unitLabel} · ${castCount} cast</span>
                </div>
                <div class="cai-card-name">${escapeHtml(story.title || 'Untitled Story')}</div>
                <div class="cai-card-creator">By ${escapeHtml(story.creator || '@community')}${story.visibility === 'draft' ? ' · Draft' : ''}</div>
                <div class="cai-card-tagline">${escapeHtml(story.tagline || '')}</div>
              </div>
            </div>

            <div class="story-card-cast-row">
              ${castStackHtml}
              <div class="cai-card-tags">
                ${tags.slice(0, 3).map(t => `<span class="tag-badge">${escapeHtml(t)}</span>`).join('')}
              </div>
            </div>

            <div class="cai-card-footer">
              <div class="cai-card-stats">
                <button class="like-btn ${story.isLiked ? 'liked' : ''}" data-like-story="${escapeHtml(story.id)}" type="button" title="Like story" aria-label="${story.isLiked ? 'Unlike' : 'Like'} ${escapeHtml(story.title)}" aria-pressed="${Boolean(story.isLiked)}">
                  <i class="${story.isLiked ? 'ph-fill ph-heart' : 'ph-light ph-heart'}"></i>
                  <span>${formatCount(story.likes || 0)}</span>
                </button>
                <span class="mono-tag">${formatCount(story.interactions || 0)} plays</span>
              </div>
              <div class="cai-card-actions story-card-actions">
                ${canModify ? `
                  <a href="/create-story?id=${encodeURIComponent(story.id)}" class="icon-btn" data-edit-story="${escapeHtml(story.id)}" title="Edit story" aria-label="Edit ${escapeHtml(story.title)}" onclick="event.stopPropagation();">
                    <i class="ph-light ph-pencil-simple"></i>
                  </a>
                  <button type="button" class="icon-btn story-delete-btn" data-delete-story="${escapeHtml(story.id)}" title="Delete story" aria-label="Delete ${escapeHtml(story.title)}">
                    <i class="ph-light ph-trash"></i>
                  </button>
                ` : ''}
                <a href="/story?id=${encodeURIComponent(story.id)}" class="btn-secondary btn-sm" aria-label="Enter story ${escapeHtml(story.title)}" title="Enter story lobby" data-enter-story="${escapeHtml(story.id)}" onclick="event.stopPropagation();">
                  <i class="ph-light ph-book-open-text"></i>
                  <span>Enter Story</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  buildSkeletonCards(count = 6) {
    return Array.from({ length: count }, () => `
      <div class="bento-cell">
        <div class="double-bezel-shell card-shell skeleton-shell">
          <div class="double-bezel-core cai-card">
            <div class="cai-card-top">
              <div class="cai-avatar-wrap skeleton-box skeleton-avatar-box"></div>
              <div class="cai-card-info" style="flex: 1;">
                <div class="skeleton-line skeleton-title-line"></div>
                <div class="skeleton-line skeleton-meta-line"></div>
                <div class="skeleton-line skeleton-desc-line"></div>
              </div>
            </div>
            <div class="cai-card-tags" style="gap: 6px;">
              <span class="skeleton-pill"></span>
              <span class="skeleton-pill sm"></span>
            </div>
            <div class="cai-card-footer" style="padding-top: 10px;">
              <span class="skeleton-pill sm"></span>
              <div class="cai-card-actions">
                <span class="skeleton-btn-sm"></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `).join('');
  }

  preloadCharacterAvatars(chars) {
    if (!Array.isArray(chars) || !chars.length) return;
    const slice = chars.slice(0, 10);
    for (const char of slice) {
      const rawAvatar = char.avatar || `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(char.name)}`;
      const avatarUrl = rawAvatar.startsWith('/assets/avatars/') ? `${rawAvatar}?v=5` : rawAvatar;
      if (typeof Image !== 'undefined') {
        const img = new Image();
        img.src = avatarUrl;
        if (typeof img.decode === 'function') img.decode().catch(() => {});
      }
    }
  }

  setDiscoverMode(mode) {
    const nextMode = mode === 'stories' ? 'stories' : 'characters';
    this.discoverMode = nextMode;

    document.querySelector('.orbit-discover')?.setAttribute('data-discover-mode', nextMode);
    document.querySelector('.island-dock')?.toggleAttribute('hidden', nextMode === 'stories');

    if (nextMode === 'stories') {
      document.querySelectorAll('.orbit-hero, .orbit-strip').forEach(section => { section.hidden = true; });
    }

    const topbarIndex = document.querySelector('.discover-topbar .topbar-index');
    const topbarHeading = document.querySelector('.discover-topbar .topbar-heading');
    if (topbarIndex) topbarIndex.textContent = nextMode === 'stories' ? 'STORY WORLDS' : 'YOUR UNIVERSE';
    if (topbarHeading) topbarHeading.textContent = nextMode === 'stories' ? 'Stories' : 'Discover';

    if (this.modeToggle) {
      this.modeToggle.querySelectorAll('[data-discover-mode]').forEach(btn => {
        const active = btn.dataset.discoverMode === nextMode;
        btn.classList.toggle('active', active);
        if (active) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      });
    }

    if (this.categoryBar) this.categoryBar.hidden = nextMode === 'stories';
    if (this.storyOriginBar) this.storyOriginBar.hidden = nextMode !== 'stories';

    if (this.searchInput) {
      this.searchInput.placeholder = nextMode === 'stories'
        ? 'Search stories, universes, or genres...'
        : 'Search characters, worlds, stories...';
    }
    if (this.discoverGrid) {
      this.discoverGrid.setAttribute(
        'aria-label',
        nextMode === 'stories'
          ? 'Stories. Use left and right arrow keys to browse.'
          : 'Characters. Use left and right arrow keys to browse.'
      );
    }

    document.querySelectorAll('.sidebar-nav .nav-item').forEach(item => {
      const page = item.dataset.page || item.dataset.view;
      if (page === 'discover' || page === 'stories') {
        item.classList.toggle('active', page === (nextMode === 'stories' ? 'stories' : 'discover'));
      }
    });

    this.searchInput?.setAttribute('aria-label', nextMode === 'stories' ? 'Search stories' : 'Search characters');
    this.sortSelect?.setAttribute('aria-label', nextMode === 'stories' ? 'Sort stories' : 'Sort characters');
    this.clearFeaturedStory();

    this.discoverGrid?.scrollTo({ left: 0, behavior: 'instant' });
    if (nextMode === 'stories') {
      return this.loadStories();
    }
    return this.loadCharacters();
  }

  async loadCharacters() {
    const requestId = ++this.requestId;
    const status = document.getElementById('roster-status');
    this.discoverGrid?.setAttribute('aria-busy', 'true');
    if (status) status.textContent = 'Finding your next connection…';
    if (this.discoverGrid) {
      this.discoverGrid.innerHTML = this.buildSkeletonCards(6);
    }
    try {
      const search = this.searchInput?.value.trim() || '';
      const sort = this.sortSelect?.value || 'popular';
      const category = this.activeCategory !== 'All' ? this.activeCategory : '';
      const filtered = Boolean(search || category);
      document.querySelectorAll('.orbit-hero, .orbit-strip').forEach(section => { section.hidden = filtered; });
      const heading = document.getElementById('roster-heading');
      if (heading) heading.textContent = filtered ? 'Find your kind of story' : 'Discover your next connection';

      const characters = await api.getCharacters({ search, category, sort });
      if (requestId !== this.requestId || this.discoverMode !== 'characters') return;
      this.characters = Array.isArray(characters) ? characters : [];
      const render = () => { if (requestId === this.requestId) this.renderDiscoverGrid(this.characters); };
      if (window.orbitViewTransition) window.orbitViewTransition(render);
      else render();
      this.preloadCharacterAvatars(this.characters);
      if (status) status.textContent = `${this.characters.length} characters. Endless ways to begin.`;

    } catch (err) {
      if (requestId !== this.requestId) return;
      if (status) status.textContent = 'Your universe will be right back.';
      if (this.discoverGrid) {
        this.discoverGrid.innerHTML = '<div class="orbit-state" role="alert"><h3>A little pause in the story.</h3><p>We couldn’t load the characters. Please try again.</p><button class="btn-island" id="roster-retry" type="button">Try again ↗</button></div>';
        this.discoverGrid.querySelector('#roster-retry')?.addEventListener('click', () => this.loadCharacters());
      }
    } finally {
      if (requestId === this.requestId) this.discoverGrid?.setAttribute('aria-busy', 'false');
    }
  }

  clearFeaturedStory() {
    if (this.featuredStory) {
      this.featuredStory.hidden = true;
      this.featuredStory.replaceChildren();
    }
    this.discoverGrid?.closest('.character-rail')?.removeAttribute('hidden');
  }

  async loadStories() {
    this.clearFeaturedStory();
    const requestId = ++this.requestId;
    const status = document.getElementById('roster-status');
    this.discoverGrid?.setAttribute('aria-busy', 'true');
    if (status) status.textContent = 'Loading story universes…';
    if (this.discoverGrid) {
      this.discoverGrid.innerHTML = this.buildSkeletonCards(6);
    }
    try {
      const search = this.searchInput?.value.trim() || '';
      const sort = this.sortSelect?.value || 'popular';
      document.querySelectorAll('.orbit-hero, .orbit-strip').forEach(section => { section.hidden = true; });
      const heading = document.getElementById('roster-heading');
      if (heading) heading.textContent = 'Interactive story universes';

      if (this.activeStoryOrigin === 'mine' && !api.getToken()) {
        if (requestId !== this.requestId || this.discoverMode !== 'stories') return;
        this.stories = [];
        this.renderStoriesGrid([]);
        if (status) status.textContent = 'Sign in to view your created stories.';
        return;
      }

      const queryParams = { q: search || undefined };
      if (this.activeStoryOrigin === 'wiki' || this.activeStoryOrigin === 'original') {
        queryParams.origin = this.activeStoryOrigin;
      } else if (this.activeStoryOrigin === 'mine') {
        queryParams.mine = true;
      }

      const res = await api.getStories(queryParams);
      if (requestId !== this.requestId || this.discoverMode !== 'stories') return;
      const list = Array.isArray(res?.stories) ? res.stories : (Array.isArray(res) ? res : []);
      this.stories = sortStoryCatalog(list, sort);
      const render = () => { if (requestId === this.requestId) this.renderStoriesGrid(this.stories); };
      if (window.orbitViewTransition) window.orbitViewTransition(render);
      else render();
      if (status) status.textContent = `${this.stories.length} ${this.stories.length === 1 ? 'story universe' : 'story universes'} ready to enter.`;
    } catch (err) {
      if (requestId !== this.requestId) return;
      if (status) status.textContent = 'Could not load stories right now.';
      if (this.discoverGrid) {
        this.discoverGrid.innerHTML = '<div class="orbit-state" role="alert"><h3>Story archive paused.</h3><p>We couldn’t load the story universes. Please try again.</p><button class="btn-island" id="roster-retry" type="button">Try again ↗</button></div>';
        this.discoverGrid.querySelector('#roster-retry')?.addEventListener('click', () => this.loadStories());
      }
    } finally {
      if (requestId === this.requestId) this.discoverGrid?.setAttribute('aria-busy', 'false');
    }
  }

  renderStoriesGrid(stories) {
    if (!this.discoverGrid) return;
    if (!stories || stories.length === 0) {
      if (this.activeStoryOrigin === 'mine' && !api.getToken()) {
        this.discoverGrid.innerHTML = `
          <div class="orbit-state">
            <h3>Sign in to view your stories.</h3>
            <p>Your drafts and published universes are linked to your account.</p>
            <a class="btn-island" href="/auth?mode=signin&return=/stories">Sign in ↗</a>
          </div>
        `;
        return;
      }

      const hasFilters = Boolean(this.searchInput?.value.trim() || this.activeStoryOrigin !== 'all');
      if (hasFilters) {
        this.discoverGrid.innerHTML = '<div class="orbit-state"><h3>No story universes found.</h3><p>Try a different search or create a brand-new world.</p><button class="btn-island" type="button" id="clear-story-filters">Show all stories</button></div>';
        this.discoverGrid.querySelector('#clear-story-filters')?.addEventListener('click', () => {
          if (this.searchInput) this.searchInput.value = '';
          this.activeStoryOrigin = 'all';
          this.storyOriginBar?.querySelectorAll('.story-origin-chip').forEach(pill => {
            const active = pill.dataset.storyOrigin === 'all';
            pill.classList.toggle('active', active);
            pill.setAttribute('aria-pressed', String(active));
          });
          this.loadStories();
        });
        return;
      }

      this.discoverGrid.innerHTML = `
        <div class="bento-cell" style="grid-column: 1 / -1;">
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card" style="text-align: center; padding: 48px 24px;">
              <h3 class="card-heading">No story universes yet.</h3>
              <p class="hint" style="margin: 8px auto 20px; max-width: 48ch;">Import any Fandom or Wikipedia universe and rewrite its canon, or build an original world from scratch.</p>
              <a href="/create-story" class="btn-island">
                <span>Create Story</span>
                <span class="btn-island-icon"><i class="ph-light ph-plus"></i></span>
              </a>
            </div>
          </div>
        </div>
      `;
      return;
    }

    const showFeature = this.activeStoryOrigin === 'all' && !this.searchInput?.value.trim() && this.sortSelect?.value === 'popular';
    const featured = showFeature && stories.find(story => story.id === 'oshi-no-ko');
    if (featured && this.featuredStory) {
      this.featuredStory.innerHTML = `
        <a class="story-feature" href="/story?id=${encodeURIComponent(featured.id)}">
          <img class="story-feature-cover" src="${escapeHtml(isSafeImageSrc(featured.coverImage) ? featured.coverImage : '/favicon.svg')}" alt="" />
          <div class="story-feature-copy">
            <h2>${escapeHtml(featured.title)}</h2>
            <p>${escapeHtml(featured.tagline || '')}</p>
            <span class="story-feature-action">Enter story <span aria-hidden="true">↗</span></span>
          </div>
        </a>`;
      this.featuredStory.hidden = false;
    }
    this.discoverGrid.innerHTML = stories.map(s => this.buildStoryCardHtml(s)).join('');
    bindSpotlightHover(this.discoverGrid);

    this.discoverGrid.querySelectorAll('[data-story-card]').forEach(card => {
      card.addEventListener('keydown', (event) => {
        if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          card.click();
        }
      });
      card.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('a')) return;
        const storyId = card.dataset.storyCard;
        window.location.href = `/story?id=${encodeURIComponent(storyId)}`;
      });
    });

    this.discoverGrid.querySelectorAll('[data-like-story]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!api.getToken()) {
          window.location.href = `/auth?mode=signin&return=/stories`;
          return;
        }
        try {
          if (btn.disabled) return;
          btn.disabled = true;
          await api.toggleStoryLike(btn.dataset.likeStory);
          await this.loadStories();
        } catch (err) {
          showToast(err.message);
        } finally {
          btn.disabled = false;
        }
      });
    });

    this.discoverGrid.querySelectorAll('[data-delete-story]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const storyId = btn.dataset.deleteStory;
        if (!window.confirm('Delete this story universe and its cast/lorebook?')) return;
        try {
          btn.disabled = true;
          await api.deleteStory(storyId);
          showToast('Story deleted.');
          await this.loadStories();
        } catch (err) {
          showToast(err.message || 'Failed to delete story.');
          btn.disabled = false;
        }
      });
    });
  }

  renderDiscoverGrid(chars) {
    if (!this.discoverGrid) return;
    if (!chars || chars.length === 0) {
      const hasFilters = this.searchInput?.value.trim() || this.activeCategory !== 'All';
      if (hasFilters) {
        this.discoverGrid.innerHTML = '<div class="orbit-state"><h3>No characters found. Yet.</h3><p>Try a different name or explore another genre.</p><button class="btn-island" type="button" id="clear-roster-filters">Clear filters</button></div>';
        this.discoverGrid.querySelector('#clear-roster-filters')?.addEventListener('click', () => {
          this.searchInput.value = '';
          this.activeCategory = 'All';
          this.categoryBar?.querySelectorAll('.category-pill').forEach(pill => {
            const active = pill.dataset.category === 'All';
            pill.classList.toggle('active', active);
            pill.setAttribute('aria-pressed', String(active));
          });
          this.loadCharacters();
        });
        return;
      }
      this.discoverGrid.innerHTML = `
        <div class="bento-cell" style="grid-column: 1 / -1;">
          <div class="double-bezel-shell">
            <div class="double-bezel-core studio-card" style="text-align: center; padding: 48px 24px;">
              <h3 class="card-heading">Your universe starts here.</h3>
              <p class="hint" style="margin: 8px auto 20px; max-width: 44ch;">Create your first character and give a new story a beginning.</p>
              <a href="/create" class="btn-island">
                <span>Create Character</span>
                <span class="btn-island-icon"><i class="ph-light ph-plus"></i></span>
              </a>
            </div>
          </div>
        </div>
      `;

      const emptyCreateBtn = this.discoverGrid.querySelector('a[href="/create"]');
      if (emptyCreateBtn) {
        emptyCreateBtn.addEventListener('click', (e) => {
          if (!api.getToken()) {
            e.preventDefault();
            window.location.href = `/auth?mode=signin&return=/create`;
          }
        });
      }
      return;
    }

    this.discoverGrid.innerHTML = chars
      .map(c => this.buildCardHtml(c))
      .join('');

    bindSpotlightHover(this.discoverGrid);

    this.discoverGrid.querySelectorAll('[data-char-card]').forEach(card => {
      card.addEventListener('keydown', (event) => {
        if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          card.click();
        }
      });
      card.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('a')) return;
        const charId = card.dataset.charCard;
        if (!api.getToken()) {
          window.location.href = `/auth?mode=signin&return=${encodeURIComponent(`/chat?id=${charId}`)}`;
          return;
        }
        window.location.href = `/chat?id=${encodeURIComponent(charId)}`;
      });
    });

    this.discoverGrid.querySelectorAll('[data-enter-scene]').forEach(link => {
      link.addEventListener('click', (e) => {
        const charId = link.dataset.enterScene;
        if (!api.getToken()) {
          e.preventDefault();
          e.stopPropagation();
          window.location.href = `/auth?mode=signin&return=${encodeURIComponent(`/chat?id=${charId}`)}`;
        }
      });
    });

    this.discoverGrid.querySelectorAll('[data-edit-char]').forEach(link => {
      link.addEventListener('click', (e) => {
        const charId = link.dataset.editChar;
        if (!api.getToken()) {
          e.preventDefault();
          e.stopPropagation();
          window.location.href = `/auth?mode=signin&return=${encodeURIComponent(`/create?id=${charId}`)}`;
        }
      });
    });

    this.discoverGrid.querySelectorAll('[data-like-char]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!api.getToken()) {
          window.location.href = `/auth?mode=signin&return=/`;
          return;
        }
        try {
          if (btn.disabled) return;
          btn.disabled = true;
          await api.toggleLike(btn.dataset.likeChar);
          await this.loadCharacters();
        } catch (err) {
          showToast(err.message);
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  async loadActiveStorylines() {
    if (!this.continueSection || !this.continueRow) return;
    if (!api.getToken()) {
      this.continueSection.style.display = 'none';
      return;
    }
    try {
      const rawSessions = await api.getChatSessions();
      const sessions = deduplicateSessionsByCharacter(rawSessions);
      if (!sessions || sessions.length === 0) {
        this.continueSection.style.display = 'none';
        return;
      }

      this.continueSection.style.display = 'block';
      this.continueRow.innerHTML = sessions.slice(0, 3).map(s => {
        const isStory = s.mode === 'story' || (!s.characterId && Boolean(s.storyId));
        const href = isStory
          ? `/chat?story=${encodeURIComponent(s.storyId)}&session=${encodeURIComponent(s.id)}`
          : `/chat?id=${encodeURIComponent(s.characterId)}&session=${encodeURIComponent(s.id)}`;
        const displayName = isStory
          ? (s.storyTitle || s.title || 'Story')
          : (s.characterName || s.title || 'Character');
        const rawAvatar = isStory
          ? (s.storyCoverImage || '/favicon.svg')
          : (s.characterAvatar || '');
        const avatarSrc = isSafeImageSrc(rawAvatar)
          ? rawAvatar
          : (isStory ? '/favicon.svg' : 'https://api.dicebear.com/9.x/adventurer/svg?seed=Fallback');
        const fallbackSrc = isStory ? '/favicon.svg' : 'https://api.dicebear.com/9.x/adventurer/svg?seed=Fallback';
        return `
          <a href="${href}" class="double-bezel-shell card-shell continue-card-link" style="text-decoration: none; color: inherit;">
            <div class="double-bezel-core cai-card" style="padding: 14px 16px;">
              <div class="cai-card-top">
                <img class="cai-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" style="width: 36px; height: 36px;" onerror="this.onerror=null;this.src='${fallbackSrc}'" />
                <div class="cai-card-info">
                  <div class="recent-chat-name-row">
                    <div class="cai-card-name" style="font-size: 0.88rem;">${escapeHtml(displayName)}</div>
                    ${isStory ? '<span class="recent-chat-badge">Story</span>' : ''}
                  </div>
                  <div class="cai-card-tagline" style="font-size: 0.72rem;">${escapeHtml((s.lastMessage || '').replace(/\*/g, '').slice(0, 50))}</div>
                </div>
              </div>
            </div>
          </a>
        `;
      }).join('');

      bindSpotlightHover(this.continueRow);
    } catch {
      this.continueSection.style.display = 'none';
    }
  }

  async init() {
    const params = new URLSearchParams(window.location.search);
    const isStoriesRoute = window.location.pathname === '/stories' || params.get('tab') === 'stories' || params.get('mode') === 'stories';
    const initialMode = isStoriesRoute ? 'stories' : 'characters';

    const sidebarReady = initSidebar(isStoriesRoute ? 'stories' : 'discover');
    if (api.getToken()) {
      this.currentUser = await api.getCurrentUser().catch(() => null);
    }

    const btnCreateStory = document.getElementById('btnDiscoverCreateStory');
    if (btnCreateStory) {
      btnCreateStory.addEventListener('click', (e) => {
        if (!api.getToken()) {
          e.preventDefault();
          window.location.href = '/auth?mode=signin&return=/create-story';
        }
      });
    }

    if (this.categoryBar) {
      this.categoryBar.querySelectorAll('.category-pill').forEach(pill => {
        pill.setAttribute('aria-pressed', String(pill.classList.contains('active')));
        pill.addEventListener('click', () => {
          this.categoryBar.querySelectorAll('.category-pill').forEach(p => { p.classList.remove('active'); p.setAttribute('aria-pressed', 'false'); });
          pill.classList.add('active');
          pill.setAttribute('aria-pressed', 'true');
          this.discoverGrid?.scrollTo({ left: 0, behavior: 'instant' });
          this.activeCategory = pill.dataset.category || 'All';
          this.loadCharacters();
        });
      });
    }

    if (this.storyOriginBar) {
      this.storyOriginBar.querySelectorAll('.story-origin-chip').forEach(pill => {
        pill.setAttribute('aria-pressed', String(pill.classList.contains('active')));
        pill.addEventListener('click', () => {
          this.storyOriginBar.querySelectorAll('.story-origin-chip').forEach(p => { p.classList.remove('active'); p.setAttribute('aria-pressed', 'false'); });
          pill.classList.add('active');
          pill.setAttribute('aria-pressed', 'true');
          this.discoverGrid?.scrollTo({ left: 0, behavior: 'instant' });
          this.activeStoryOrigin = pill.dataset.storyOrigin || 'all';
          this.loadStories();
        });
      });
    }

    if (this.searchInput) {
      let timeout;
      this.searchInput.addEventListener('input', () => {
        this.discoverGrid?.scrollTo({ left: 0, behavior: 'instant' });
        this.requestId++;
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          if (this.discoverMode === 'stories') this.loadStories();
          else this.loadCharacters();
        }, 220);
      });
    }

    if (this.sortSelect) {
      this.sortSelect.addEventListener('change', () => {
        this.discoverGrid?.scrollTo({ left: 0, behavior: 'instant' });
        if (this.discoverMode === 'stories') this.loadStories();
        else this.loadCharacters();
      });
    }

    const railNextBtn = document.querySelector('[data-rail-next]');
    if (railNextBtn) {
      const preloadRemaining = () => {
        if (this.discoverMode === 'characters' && this.characters && this.characters.length > 4) {
          this.preloadCharacterAvatars(this.characters.slice(4));
        }
      };
      railNextBtn.addEventListener('pointerenter', preloadRemaining);
      railNextBtn.addEventListener('focus', preloadRemaining);
    }

    const heroCreateBtn = document.getElementById('hero-create-btn');
    if (heroCreateBtn) {
      heroCreateBtn.addEventListener('click', (e) => {
        if (!api.getToken()) {
          e.preventDefault();
          window.location.href = '/auth?mode=signin&return=/create';
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (document.activeElement?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === '/') {
        e.preventDefault();
        this.searchInput?.focus();
      }
    });

    await Promise.all([
      this.setDiscoverMode(initialMode),
      this.loadActiveStorylines(),
      sidebarReady
    ]);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new DashboardApp();
  app.init();
});
