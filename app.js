'use strict';

/**
 * TechTube Phase 2 — client-side video library.
 *
 * Pure vanilla JavaScript (no build step). Reads data/videos.json, renders
 * YouTube-style cards, and keeps Watch Later / Watched state in localStorage.
 */
(() => {
  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  const DATA_URL = 'data/videos.json';
  const SEARCH_PLACEHOLDER_WIDE = 'Search videos, channels, topics…';
  const SEARCH_PLACEHOLDER_COMPACT = 'Search videos…';
  const TIME_ZONE = 'Asia/Manila';
  const FALLBACK_CATEGORY = 'Coding Vlogs';
  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const SKELETON_COUNT = 8;

  const STORAGE_KEYS = Object.freeze({
    watchLater: 'techtube:watchLater',
    watched: 'techtube:watched',
  });

  // Order mirrors the chip bar in index.html.
  const CHIPS = Object.freeze([
    { id: 'all', label: 'All' },
    { id: 'Hackathons', label: 'Hackathons' },
    { id: 'CS / IT Student Life', label: 'CS / IT Student Life' },
    { id: 'Day in the Life', label: 'Day in the Life' },
    { id: 'Coding Vlogs', label: 'Coding Vlogs' },
    { id: 'Project Builds', label: 'Project Builds' },
    { id: 'watchLater', label: 'Watch Later' },
    { id: 'watched', label: 'Watched' },
  ]);

  const FILTER_LABELS = Object.freeze(
    Object.fromEntries(CHIPS.map((chip) => [chip.id, chip.label])),
  );

  const CHIP_ACTIVE_CLASSES = Object.freeze([
    'border-white',
    'bg-white',
    'font-semibold',
    'text-zinc-950',
    'shadow-sm',
    'shadow-black/30',
    'hover:border-zinc-200',
    'hover:bg-zinc-200',
  ]);

  const CHIP_INACTIVE_CLASSES = Object.freeze([
    'border-zinc-800',
    'bg-zinc-900',
    'font-medium',
    'text-zinc-300',
    'hover:bg-zinc-800',
    'hover:text-white',
  ]);

  const CATEGORY_STYLES = Object.freeze({
    Hackathons: {
      dot: 'bg-fuchsia-400',
      badge: 'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200',
    },
    'CS / IT Student Life': {
      dot: 'bg-sky-400',
      badge: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
    },
    'Day in the Life': {
      dot: 'bg-amber-400',
      badge: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
    },
    'Coding Vlogs': {
      dot: 'bg-rose-400',
      badge: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
    },
    'Project Builds': {
      dot: 'bg-emerald-400',
      badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
    },
  });

  const DEFAULT_CATEGORY_STYLE = Object.freeze({
    dot: 'bg-zinc-400',
    badge: 'border-zinc-600/60 bg-zinc-800/80 text-zinc-200',
  });

  const AVATAR_STYLES = Object.freeze([
    'bg-rose-500 text-white',
    'bg-orange-500 text-zinc-950',
    'bg-amber-400 text-zinc-950',
    'bg-emerald-500 text-zinc-950',
    'bg-teal-500 text-zinc-950',
    'bg-sky-500 text-white',
    'bg-indigo-500 text-white',
    'bg-violet-500 text-white',
    'bg-fuchsia-500 text-white',
  ]);

  const ACTION_BUTTON_BASE =
    'inline-flex h-10 items-center justify-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950';
  const ACTION_BUTTON_OFF =
    'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 hover:text-white';
  const ACTION_BUTTON_ON_EMERALD =
    'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 hover:text-emerald-100';
  const ACTION_BUTTON_ON_RED =
    'border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25 hover:text-red-100';

  const HTML_ESCAPES = Object.freeze({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  });

  // ---------------------------------------------------------------------------
  // State & DOM references
  // ---------------------------------------------------------------------------

  const state = {
    videos: [],
    status: 'loading', // 'loading' | 'ready' | 'error'
    errorMessage: '',
    filter: 'all',
    query: '',
    watchLater: new Set(),
    watched: new Set(),
    activeVideo: null,
    lastFocused: null,
    loadingTimer: null,
    pointerDownOnBackdrop: false,
  };

  const els = {};

  const manilaDateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const manilaDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
  }

  function isHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Show or hide an element that should become visible with a specific display
   * utility (e.g. 'flex' or 'inline-flex'), without relying on CSS ordering
   * between competing display classes.
   */
  function setVisible(element, visible, displayClass = 'inline-flex') {
    if (!element) return;
    element.classList.toggle('hidden', !visible);
    element.classList.toggle(displayClass, visible);
  }

  function formatCount(count) {
    return `${count} ${count === 1 ? 'video' : 'videos'}`;
  }

  function formatManilaDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : manilaDateFormatter.format(date);
  }

  function formatManilaDateTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : manilaDateTimeFormatter.format(date);
  }

  function hashString(value) {
    let hash = 2166136261;
    const text = String(value ?? '');
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function getInitial(name) {
    const letters = Array.from(String(name ?? '').trim());
    return letters.length > 0 ? letters[0].toUpperCase() : '?';
  }

  function getAvatarClasses(channel) {
    return AVATAR_STYLES[hashString(channel.toLowerCase()) % AVATAR_STYLES.length];
  }

  function getCategoryStyle(category) {
    return CATEGORY_STYLES[category] || DEFAULT_CATEGORY_STYLE;
  }

  function defaultThumbnail(videoId) {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
  }

  function defaultWatchUrl(videoId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  function getThumbnailFallback(thumbnail, videoId) {
    const id = encodeURIComponent(videoId);
    return thumbnail.includes('hqdefault')
      ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
      : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }

  function getWatchUrl(video) {
    return isHttpUrl(video.url) ? video.url : defaultWatchUrl(video.videoId);
  }

  function getEmbedUrl(video) {
    // Privacy-enhanced YouTube embed with autoplay.
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.videoId)}?autoplay=1&rel=0`;
  }

  function refreshIcons() {
    if (!window.lucide || typeof window.lucide.createIcons !== 'function') return;
    try {
      window.lucide.createIcons();
    } catch (error) {
      console.warn('TechTube: Lucide icons could not be rendered.', error);
    }
  }

  // ---------------------------------------------------------------------------
  // localStorage helpers
  // ---------------------------------------------------------------------------

  function parseStoredIds(raw) {
    if (!raw) return new Set();
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(
        parsed.filter((id) => typeof id === 'string' && VIDEO_ID_PATTERN.test(id)),
      );
    } catch {
      return new Set();
    }
  }

  function readStoredIds(key) {
    try {
      return parseStoredIds(window.localStorage.getItem(key));
    } catch {
      return new Set();
    }
  }

  function writeStoredIds(key, ids) {
    try {
      window.localStorage.setItem(key, JSON.stringify([...ids]));
    } catch {
      // Storage may be unavailable (private mode / quota); state stays in memory.
    }
  }

  // ---------------------------------------------------------------------------
  // Data loading & normalization
  // ---------------------------------------------------------------------------

  function normalizeVideos(payload) {
    if (!Array.isArray(payload)) {
      throw new Error('Video data is not a list');
    }

    const seen = new Set();
    const videos = [];

    for (const entry of payload) {
      if (!entry || typeof entry !== 'object') continue;

      const videoId = typeof entry.videoId === 'string' ? entry.videoId.trim() : '';
      if (!VIDEO_ID_PATTERN.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);

      const title = typeof entry.title === 'string' && entry.title.trim()
        ? entry.title.trim()
        : 'Untitled video';
      const channel = typeof entry.channel === 'string' && entry.channel.trim()
        ? entry.channel.trim()
        : 'YouTube';
      const summary = typeof entry.summary === 'string' && entry.summary.trim()
        ? entry.summary.trim()
        : 'No description provided.';
      const category = typeof entry.category === 'string' && entry.category.trim()
        ? entry.category.trim()
        : FALLBACK_CATEGORY;

      videos.push({
        videoId,
        title,
        channel,
        summary,
        category,
        publishedAt: typeof entry.publishedAt === 'string' ? entry.publishedAt : '',
        addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : '',
        thumbnail: isHttpUrl(entry.thumbnail) ? entry.thumbnail : defaultThumbnail(videoId),
        url: isHttpUrl(entry.url) ? entry.url : defaultWatchUrl(videoId),
      });
    }

    return videos;
  }

  async function loadVideos() {
    state.status = 'loading';
    state.errorMessage = '';
    render();
    updateLiveStatus(0);

    try {
      const response = await fetch(DATA_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Request failed with HTTP ${response.status}`);
      }
      const payload = await response.json();
      state.videos = normalizeVideos(payload);
      state.status = 'ready';
      updateSyncIndicator();
    } catch (error) {
      state.videos = [];
      state.status = 'error';
      state.errorMessage = error instanceof Error ? error.message : 'Unknown error';
    }

    render();
    updateLiveStatus(state.status === 'ready' ? getVisibleVideos().length : 0);
  }

  function updateSyncIndicator() {
    if (!els.syncIndicator) return;
    const timestamps = state.videos
      .map((video) => Date.parse(video.addedAt || video.publishedAt))
      .filter((time) => Number.isFinite(time));

    if (timestamps.length === 0) {
      els.syncIndicator.title = 'Videos auto-sync via GitHub Actions';
      return;
    }

    const latest = new Date(Math.max(...timestamps));
    els.syncIndicator.title = `Auto-synced via GitHub Actions · Latest addition: ${formatManilaDateTime(latest)} (${TIME_ZONE})`;
  }

  // ---------------------------------------------------------------------------
  // Filtering
  // ---------------------------------------------------------------------------

  function matchesFilter(video) {
    switch (state.filter) {
      case 'all':
        return true;
      case 'watchLater':
        return state.watchLater.has(video.videoId);
      case 'watched':
        return state.watched.has(video.videoId);
      default:
        return video.category === state.filter;
    }
  }

  function getVisibleVideos() {
    const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    return state.videos.filter((video) => {
      if (!matchesFilter(video)) return false;
      if (tokens.length === 0) return true;
      const haystack = `${video.title}\n${video.channel}\n${video.summary}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }

  // ---------------------------------------------------------------------------
  // Rendering: cards, skeletons, and empty / error states
  // ---------------------------------------------------------------------------

  function renderSkeletons() {
    const skeleton = `
      <div class="animate-pulse" aria-hidden="true">
        <div class="aspect-video w-full rounded-xl bg-zinc-900"></div>
        <div class="mt-3 flex gap-3">
          <div class="h-9 w-9 shrink-0 rounded-full bg-zinc-900"></div>
          <div class="min-w-0 flex-1 space-y-2 pt-0.5">
            <div class="h-3.5 w-11/12 rounded-md bg-zinc-900"></div>
            <div class="h-3.5 w-3/5 rounded-md bg-zinc-900"></div>
            <div class="h-3 w-2/5 rounded-md bg-zinc-900"></div>
          </div>
        </div>
      </div>
    `;
    return skeleton.repeat(SKELETON_COUNT);
  }

  function emptyStateHtml({ icon, title, message, actionLabel = '', action = '' }) {
    return `
      <div class="col-span-full flex min-h-[48vh] w-full flex-col items-center justify-center px-4 py-10 text-center">
        <div class="flex h-16 w-16 items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/80 text-zinc-400 shadow-inner shadow-black/40">
          <i data-lucide="${icon}" class="h-7 w-7" aria-hidden="true"></i>
        </div>
        <h2 class="mt-5 text-lg font-bold tracking-tight text-white sm:text-xl">${escapeHtml(title)}</h2>
        <p class="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">${message}</p>
        ${actionLabel ? `
          <button type="button" data-action="${action}" class="mt-6 inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
            ${escapeHtml(actionLabel)}
          </button>
        ` : ''}
      </div>
    `;
  }

  function renderErrorState() {
    const isFileProtocol = window.location.protocol === 'file:';
    const code = 'rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300';
    const detail = isFileProtocol
      ? `This page was opened directly from disk. Serve the folder over HTTP (for example with <code class="${code}">npx serve .</code>) so the browser can read <code class="${code}">data/videos.json</code>.`
      : `The video list could not be loaded from <code class="${code}">data/videos.json</code>. Check your connection and try again.`;
    const technical = state.errorMessage
      ? `<span class="mt-3 block font-mono text-[11px] text-zinc-600">${escapeHtml(state.errorMessage)}</span>`
      : '';

    return emptyStateHtml({
      icon: 'wifi-off',
      title: "Couldn't load the video library",
      message: `${detail}${technical}`,
      actionLabel: 'Try again',
      action: 'retry',
    });
  }

  function renderEmptyState() {
    if (state.videos.length === 0) {
      return emptyStateHtml({
        icon: 'inbox',
        title: 'No videos curated yet',
        message: 'TechTube syncs fresh videos automatically throughout the day. Check back soon, or trigger the sync workflow to pull the latest uploads.',
      });
    }

    const query = state.query.trim();
    const filterLabel = FILTER_LABELS[state.filter] || state.filter;

    if (query) {
      const scope = state.filter === 'all'
        ? ''
        : ` in <span class="font-semibold text-zinc-200">${escapeHtml(filterLabel)}</span>`;
      return emptyStateHtml({
        icon: 'search-x',
        title: 'No videos found',
        message: `Nothing matched <span class="font-semibold text-zinc-200">“${escapeHtml(query)}”</span>${scope}. Try a different title, channel, or keyword.`,
        actionLabel: 'Clear filters',
        action: 'reset-filters',
      });
    }

    if (state.filter === 'watchLater') {
      return emptyStateHtml({
        icon: 'bookmark',
        title: 'Your Watch Later list is empty',
        message: 'Tap the <span class="font-semibold text-zinc-200">+</span> button on any video card to save it here for later.',
        actionLabel: 'Browse all videos',
        action: 'reset-filters',
      });
    }

    if (state.filter === 'watched') {
      return emptyStateHtml({
        icon: 'eye',
        title: 'No watched videos yet',
        message: 'Mark videos as watched from a card or from the theater player to keep track of what you have finished.',
        actionLabel: 'Browse all videos',
        action: 'reset-filters',
      });
    }

    return emptyStateHtml({
      icon: 'film',
      title: `No videos in ${filterLabel} yet`,
      message: 'New videos are auto-synced every three hours. Try another category in the meantime.',
      actionLabel: 'Browse all videos',
      action: 'reset-filters',
    });
  }

  function renderCard(video, index, animate) {
    const watched = state.watched.has(video.videoId);
    const saved = state.watchLater.has(video.videoId);
    const categoryStyle = getCategoryStyle(video.category);
    const dateLabel = formatManilaDate(video.publishedAt);
    const dateTime = escapeHtml(video.publishedAt);
    const title = escapeHtml(video.title);
    const channel = escapeHtml(video.channel);
    const category = escapeHtml(video.category);
    const saveLabel = saved
      ? `Remove “${video.title}” from Watch Later`
      : `Save “${video.title}” to Watch Later`;
    const fallback = getThumbnailFallback(video.thumbnail, video.videoId);
    const animationClass = animate ? ' video-card' : '';
    const animationStyle = animate ? ` style="animation-delay: ${Math.min(index, 9) * 30}ms"` : '';

    return `
      <article
        class="group relative flex cursor-pointer flex-col rounded-xl outline-none${animationClass}"
        ${animationStyle}
        tabindex="0"
        role="button"
        data-video-id="${escapeHtml(video.videoId)}"
        aria-label="Play video: ${title} — ${channel}"
      >
        <div class="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-inset ring-white/5 transition duration-300 group-hover:shadow-xl group-hover:shadow-black/40 group-hover:ring-white/15 group-focus-visible:ring-2 group-focus-visible:ring-red-500">
          <img
            src="${escapeHtml(video.thumbnail)}"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            data-fallback="${escapeHtml(fallback)}"
            class="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06]"
          />
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-80 transition-opacity duration-300 group-hover:opacity-100" aria-hidden="true"></div>
          <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">
            <span class="flex h-14 w-14 scale-90 items-center justify-center rounded-full bg-red-600/95 text-white shadow-xl shadow-black/50 ring-1 ring-white/20 backdrop-blur-sm transition-transform duration-200 group-hover:scale-100">
              <i data-lucide="play" class="ml-0.5 h-6 w-6 fill-current"></i>
            </span>
          </div>
          ${watched ? `
          <span class="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/30 bg-emerald-500/90 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-950 shadow-lg shadow-black/30 backdrop-blur-sm">
            <i data-lucide="check" class="h-3 w-3" aria-hidden="true"></i>
            Watched
          </span>` : ''}
        </div>

        <div class="mt-3 flex gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-extrabold shadow-inner shadow-black/20 ${getAvatarClasses(video.channel)}" aria-hidden="true">${escapeHtml(getInitial(video.channel))}</div>

          <div class="min-w-0 flex-1">
            <div class="flex items-start gap-1.5">
              <h3 class="line-clamp-2 flex-1 text-[15px] font-bold leading-snug tracking-[-0.01em] text-zinc-100 transition-colors duration-200 group-hover:text-white">${title}</h3>
              <button
                type="button"
                data-action="watch-later"
                aria-pressed="${saved}"
                aria-label="${escapeHtml(saveLabel)}"
                title="${escapeHtml(saveLabel)}"
                class="-mr-1.5 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/70 ${saved ? 'bg-red-500/15 text-red-300 hover:bg-red-500/25 hover:text-red-200' : 'text-zinc-500 hover:bg-zinc-800 hover:text-white'}"
              >
                <i data-lucide="${saved ? 'check' : 'plus'}" class="h-4 w-4" aria-hidden="true"></i>
              </button>
            </div>

            <p class="mt-1 truncate text-[13px] text-zinc-400">${channel}</p>

            <div class="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500">
              <span class="inline-flex items-center gap-1.5 text-zinc-400">
                <span class="h-1.5 w-1.5 rounded-full ${categoryStyle.dot}" aria-hidden="true"></span>${category}
              </span>
              ${dateLabel ? `
              <span class="text-zinc-600" aria-hidden="true">•</span>
              <time class="font-mono text-[11px] text-zinc-500" datetime="${dateTime}">${escapeHtml(dateLabel)}</time>` : ''}
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function renderGrid({ animate = true } = {}) {
    const grid = els.videoGrid;
    if (!grid) return;

    if (state.status === 'loading') {
      grid.setAttribute('aria-busy', 'true');
      grid.innerHTML = renderSkeletons();
      return;
    }

    grid.setAttribute('aria-busy', 'false');

    if (state.status === 'error') {
      grid.innerHTML = renderErrorState();
      return;
    }

    const visible = getVisibleVideos();
    if (visible.length === 0) {
      grid.innerHTML = renderEmptyState();
      return;
    }

    grid.innerHTML = visible
      .map((video, index) => renderCard(video, index, animate))
      .join('');
  }

  // ---------------------------------------------------------------------------
  // Rendering: header, chips, results summary
  // ---------------------------------------------------------------------------

  function renderHeader() {
    const count = state.watchLater.size;
    const isWatchLaterActive = state.filter === 'watchLater';

    els.watchLaterCount.textContent = String(count);
    els.watchLaterButton.classList.toggle('ring-2', isWatchLaterActive);
    els.watchLaterButton.classList.toggle('ring-red-500/70', isWatchLaterActive);
    els.watchLaterButton.setAttribute('aria-pressed', String(isWatchLaterActive));
    els.watchLaterButton.title = count > 0
      ? `Watch Later · ${formatCount(count)} saved`
      : 'Watch Later · nothing saved yet';
    els.watchLaterCount.className = `inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold transition-colors duration-150 ${isWatchLaterActive ? 'bg-red-500 text-white' : 'bg-zinc-800 text-zinc-200 group-hover:bg-zinc-700'}`;

    if (state.status === 'loading') {
      els.totalCount.textContent = 'Loading…';
    } else if (state.status === 'error') {
      els.totalCount.textContent = 'Unavailable';
    } else {
      els.totalCount.textContent = formatCount(state.videos.length);
    }
  }

  function renderChips() {
    for (const chip of els.chips) {
      const isActive = chip.dataset.filter === state.filter;
      chip.setAttribute('aria-pressed', String(isActive));
      chip.classList.remove(...CHIP_ACTIVE_CLASSES, ...CHIP_INACTIVE_CLASSES);
      chip.classList.add(...(isActive ? CHIP_ACTIVE_CLASSES : CHIP_INACTIVE_CLASSES));
    }
  }

  function renderResults() {
    const query = state.query.trim();
    const hasActiveFilters = state.filter !== 'all' || query !== '';

    if (!hasActiveFilters) {
      setVisible(els.resultsSummary, false, 'flex');
      return;
    }

    const visibleCount = state.status === 'ready' ? getVisibleVideos().length : 0;
    const totalLabel = state.status === 'ready' ? formatCount(state.videos.length) : '…';
    const filterLabel = FILTER_LABELS[state.filter] || state.filter;

    let text = `<span class="font-semibold text-zinc-200">${visibleCount}</span> of ${totalLabel}`;
    if (state.filter !== 'all') {
      text += ` in <span class="font-semibold text-zinc-200">${escapeHtml(filterLabel)}</span>`;
    }
    if (query) {
      text += ` matching <span class="font-semibold text-zinc-200">“${escapeHtml(query)}”</span>`;
    }

    els.resultsText.innerHTML = text;
    setVisible(els.resultsSummary, true, 'flex');
  }

  function render(options = {}) {
    renderHeader();
    renderChips();
    renderResults();
    renderGrid(options);
    if (state.activeVideo) {
      updatePlayerControls(state.activeVideo);
    }
    refreshIcons();
  }

  function updateLiveStatus(visibleCount) {
    if (!els.liveStatus) return;
    if (state.status === 'loading') {
      els.liveStatus.textContent = 'Loading videos…';
    } else if (state.status === 'error') {
      els.liveStatus.textContent = 'Could not load videos.';
    } else {
      els.liveStatus.textContent = `Showing ${visibleCount} of ${formatCount(state.videos.length)}.`;
    }
  }

  function announce(message) {
    if (!els.liveStatus) return;
    els.liveStatus.textContent = '';
    window.requestAnimationFrame(() => {
      els.liveStatus.textContent = message;
    });
  }

  // ---------------------------------------------------------------------------
  // Watch Later / Watched toggles
  // ---------------------------------------------------------------------------

  function findVideo(videoId) {
    return state.videos.find((video) => video.videoId === videoId) || null;
  }

  function findCard(videoId) {
    if (!els.videoGrid) return null;
    return Array.from(els.videoGrid.querySelectorAll('[data-video-id]'))
      .find((card) => card.dataset.videoId === videoId) || null;
  }

  function toggleWatchLater(videoId) {
    const video = findVideo(videoId);
    if (!video) return;

    const saved = !state.watchLater.has(videoId);
    if (saved) state.watchLater.add(videoId);
    else state.watchLater.delete(videoId);
    writeStoredIds(STORAGE_KEYS.watchLater, state.watchLater);

    render();
    announce(saved ? `Saved “${video.title}” to Watch Later.` : `Removed “${video.title}” from Watch Later.`);
  }

  function toggleWatched(videoId) {
    const video = findVideo(videoId);
    if (!video) return;

    const watched = !state.watched.has(videoId);
    if (watched) state.watched.add(videoId);
    else state.watched.delete(videoId);
    writeStoredIds(STORAGE_KEYS.watched, state.watched);

    render();
    announce(watched ? `Marked “${video.title}” as watched.` : `Marked “${video.title}” as unwatched.`);
  }

  function focusCardAction(videoId, action) {
    const card = findCard(videoId);
    if (!card) {
      els.watchLaterButton.focus({ preventScroll: true });
      return;
    }
    const target = action ? card.querySelector(`[data-action="${action}"]`) : card;
    if (target instanceof HTMLElement) {
      target.focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------------
  // Search & filter controls
  // ---------------------------------------------------------------------------

  function syncSearchPlaceholder() {
    if (!els.searchInput) return;
    const isWide = typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true;
    els.searchInput.placeholder = isWide ? SEARCH_PLACEHOLDER_WIDE : SEARCH_PLACEHOLDER_COMPACT;
  }

  function syncSearchUi() {
    const input = els.searchInput;
    if (!input) return;
    const hasText = input.value.length > 0;
    setVisible(els.searchClear, hasText, 'inline-flex');
    const hideHint = hasText || document.activeElement === input;
    els.searchHint.classList.toggle('opacity-0', hideHint);
  }

  function clearSearch({ focus = true } = {}) {
    els.searchInput.value = '';
    state.query = '';
    syncSearchUi();
    render({ animate: false });
    updateLiveStatus(getVisibleVideos().length);
    if (focus) els.searchInput.focus();
  }

  function resetFilters() {
    state.filter = 'all';
    state.query = '';
    els.searchInput.value = '';
    syncSearchUi();
    render({ animate: false });
    updateLiveStatus(getVisibleVideos().length);
  }

  function scrollChipIntoView(filter) {
    const chip = els.chips.find((item) => item.dataset.filter === filter);
    const container = els.chipScroll;
    if (!chip || !container) return;

    const chipRect = chip.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    if (chipRect.left >= containerRect.left && chipRect.right <= containerRect.right) {
      return; // Already fully visible.
    }

    const chipLeft = chipRect.left - containerRect.left + container.scrollLeft;
    const targetLeft = chipLeft - (container.clientWidth - chip.offsetWidth) / 2;
    const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
    const left = Math.min(Math.max(0, targetLeft), maxScroll);

    container.scrollTo({
      left,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }

  function setFilter(filter, { scrollToTop = false } = {}) {
    const nextFilter = Object.prototype.hasOwnProperty.call(FILTER_LABELS, filter) ? filter : 'all';
    state.filter = nextFilter;
    render();
    updateLiveStatus(getVisibleVideos().length);
    scrollChipIntoView(nextFilter);

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }

  // ---------------------------------------------------------------------------
  // Theater player modal
  // ---------------------------------------------------------------------------

  function updateToggleButton(button, active, activeClasses, labels) {
    if (!button) return;
    button.className = `${ACTION_BUTTON_BASE} ${active ? activeClasses : ACTION_BUTTON_OFF}`;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', active ? labels.onAria : labels.offAria);
    button.title = active ? labels.onAria : labels.offAria;

    const offIcon = button.querySelector('[data-icon="off"]');
    const onIcon = button.querySelector('[data-icon="on"]');
    setVisible(offIcon, !active, 'inline-flex');
    setVisible(onIcon, active, 'inline-flex');

    const label = button.querySelector('[data-label]');
    if (label) {
      label.textContent = active ? labels.onLabel : labels.offLabel;
    }
  }

  function updatePlayerControls(video) {
    if (!video) return;

    const watched = state.watched.has(video.videoId);
    const saved = state.watchLater.has(video.videoId);

    updateToggleButton(els.playerWatched, watched, ACTION_BUTTON_ON_EMERALD, {
      onLabel: 'Watched',
      offLabel: 'Mark as Watched',
      onAria: 'Mark as unwatched',
      offAria: 'Mark as watched',
    });

    updateToggleButton(els.playerWatchLater, saved, ACTION_BUTTON_ON_RED, {
      onLabel: 'In Watch Later',
      offLabel: 'Watch Later',
      onAria: 'Remove from Watch Later',
      offAria: 'Save to Watch Later',
    });
  }

  function showPlayerLoading() {
    setVisible(els.playerLoading, true, 'flex');
    if (state.loadingTimer) window.clearTimeout(state.loadingTimer);
    state.loadingTimer = window.setTimeout(hidePlayerLoading, 8000);
  }

  function hidePlayerLoading() {
    if (state.loadingTimer) {
      window.clearTimeout(state.loadingTimer);
      state.loadingTimer = null;
    }
    setVisible(els.playerLoading, false, 'flex');
  }

  function mountPlayer(video) {
    // Remove any previous frame before creating the new one.
    els.playerFrame.replaceChildren();

    const iframe = document.createElement('iframe');
    iframe.src = getEmbedUrl(video);
    iframe.title = video.title;
    iframe.className = 'absolute inset-0 h-full w-full border-0';
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');

    showPlayerLoading();
    iframe.addEventListener('load', hidePlayerLoading, { once: true });
    els.playerFrame.appendChild(iframe);
  }

  function populatePlayer(video) {
    const categoryStyle = getCategoryStyle(video.category);
    const dateLabel = formatManilaDate(video.publishedAt);

    els.playerTitle.textContent = video.title;
    els.playerCategoryLabel.textContent = video.category;
    els.playerCategory.className = `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] ${categoryStyle.badge}`;
    els.playerVideoId.textContent = `ID · ${video.videoId}`;

    els.playerChannel.textContent = video.channel;
    els.playerMeta.textContent = dateLabel
      ? `Published ${dateLabel} · ${TIME_ZONE}`
      : `Dates shown in ${TIME_ZONE}`;
    els.playerAvatar.textContent = getInitial(video.channel);
    els.playerAvatar.className = `flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-extrabold ${getAvatarClasses(video.channel)}`;

    // Reset description to its collapsed state for every video.
    els.playerSummary.textContent = video.summary;
    els.playerSummary.classList.add('line-clamp-2');
    els.playerDescToggle.setAttribute('aria-expanded', 'false');
    els.playerDescLabel.textContent = 'Show more';
    els.playerDescIcon.classList.remove('rotate-180');
    setVisible(els.playerDescToggle, false, 'inline-flex');

    els.playerYoutubeLink.href = getWatchUrl(video);
    els.playerYoutubeLink.setAttribute('aria-label', `Open “${video.title}” on YouTube (opens in a new tab)`);

    updatePlayerControls(video);
    mountPlayer(video);
  }

  function openPlayer(videoId) {
    const video = findVideo(videoId);
    if (!video) return;

    state.activeVideo = video;
    const focused = document.activeElement;
    state.lastFocused = focused instanceof HTMLElement
      && focused !== document.body
      && focused !== document.documentElement
      ? focused
      : null;

    populatePlayer(video);

    els.playerModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    els.playerShell.scrollTop = 0;

    // Now that the panel is visible, measure whether the description is clamped.
    const isClamped = els.playerSummary.scrollHeight > els.playerSummary.clientHeight + 2;
    setVisible(els.playerDescToggle, isClamped, 'inline-flex');

    els.playerClose.focus({ preventScroll: true });
  }

  function closePlayer({ restoreFocus = true } = {}) {
    if (!state.activeVideo) return;

    const { videoId } = state.activeVideo;

    // Stop playback immediately: clear each iframe src, then detach it.
    els.playerFrame.querySelectorAll('iframe').forEach((iframe) => {
      iframe.src = 'about:blank';
      iframe.remove();
    });
    els.playerFrame.replaceChildren();
    hidePlayerLoading();

    els.playerModal.classList.add('hidden');
    document.body.classList.remove('modal-open');
    document.body.style.paddingRight = '';

    state.activeVideo = null;
    state.pointerDownOnBackdrop = false;

    if (restoreFocus) {
      const previous = state.lastFocused;
      const stillConnected = previous
        && previous.isConnected
        && previous !== document.body
        && previous !== document.documentElement;
      const target = stillConnected ? previous : findCard(videoId);
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      } else {
        // The card is no longer rendered (for example, it was removed from
        // the Watch Later list from inside the modal). Fall back to the
        // header shortcut instead of dropping focus on <body>.
        els.watchLaterButton.focus({ preventScroll: true });
      }
    }
    state.lastFocused = null;
  }

  function getFocusableElements(container) {
    const selector = 'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter((element) => {
      if (element.closest('.hidden')) return false;
      return element.getClientRects().length > 0;
    });
  }

  function trapFocus(event) {
    const focusable = getFocusableElements(els.playerPanel);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || !els.playerPanel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !els.playerPanel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  }

  function bindEvents() {
    // Shorter placeholder on narrow screens so it is never cut off.
    syncSearchPlaceholder();
    if (typeof window.matchMedia === 'function') {
      const placeholderQuery = window.matchMedia('(min-width: 768px)');
      const onPlaceholderBreakpoint = () => syncSearchPlaceholder();
      if (typeof placeholderQuery.addEventListener === 'function') {
        placeholderQuery.addEventListener('change', onPlaceholderBreakpoint);
      } else if (typeof placeholderQuery.addListener === 'function') {
        placeholderQuery.addListener(onPlaceholderBreakpoint);
      }
    }

    // Search: typing, submit, clear, keyboard hint.
    els.searchInput.addEventListener('input', () => {
      state.query = els.searchInput.value;
      syncSearchUi();
      render({ animate: false });
      updateLiveStatus(getVisibleVideos().length);
    });

    els.searchInput.addEventListener('focus', syncSearchUi);
    els.searchInput.addEventListener('blur', syncSearchUi);

    els.searchInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (els.searchInput.value) {
        event.preventDefault();
        clearSearch();
      } else {
        els.searchInput.blur();
      }
    });

    els.searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      els.searchInput.blur();
    });

    els.searchClear.addEventListener('click', () => clearSearch());

    // Header Watch Later shortcut.
    els.watchLaterButton.addEventListener('click', () => {
      setFilter('watchLater', { scrollToTop: true });
    });

    // Chip bar.
    els.filterBar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const chip = event.target.closest('[data-filter]');
      if (!chip) return;
      setFilter(chip.dataset.filter);
    });

    // Results summary "Clear filters" button.
    els.resultsSummary.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-action="reset-filters"]')) {
        resetFilters();
      }
    });

    // Grid interactions (event delegation).
    els.videoGrid.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const actionButton = event.target.closest('[data-action]');

      if (actionButton) {
        const { action } = actionButton.dataset;
        if (action === 'watch-later') {
          const card = actionButton.closest('[data-video-id]');
          if (card) {
            const { videoId } = card.dataset;
            toggleWatchLater(videoId);
            focusCardAction(videoId, 'watch-later');
          }
        } else if (action === 'retry') {
          loadVideos();
        } else if (action === 'reset-filters') {
          resetFilters();
        }
        return;
      }

      const card = event.target.closest('[data-video-id]');
      if (card) openPlayer(card.dataset.videoId);
    });

    els.videoGrid.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (!(event.target instanceof Element)) return;
      const card = event.target.closest('[data-video-id]');
      if (!card || event.target !== card) return;
      event.preventDefault();
      openPlayer(card.dataset.videoId);
    });

    // Thumbnail fallback chain (error events do not bubble, so capture them).
    els.videoGrid.addEventListener('error', (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) return;
      const fallback = image.dataset.fallback;
      if (fallback && image.dataset.fallbackApplied !== '1') {
        image.dataset.fallbackApplied = '1';
        image.src = fallback;
        return;
      }
      image.classList.add('hidden');
      if (image.parentElement) image.parentElement.classList.add('thumb-fallback');
    }, true);

    // Modal: close button, backdrop click, description toggle, action buttons.
    els.playerClose.addEventListener('click', () => closePlayer());

    els.playerModal.addEventListener('pointerdown', (event) => {
      state.pointerDownOnBackdrop = event.target === els.playerBackdrop
        || event.target === els.playerShell
        || event.target === els.playerModal;
    });

    els.playerModal.addEventListener('click', (event) => {
      const onBackdrop = event.target === els.playerBackdrop
        || event.target === els.playerShell
        || event.target === els.playerModal;
      if (onBackdrop && state.pointerDownOnBackdrop) {
        closePlayer();
      }
      state.pointerDownOnBackdrop = false;
    });

    els.playerDescToggle.addEventListener('click', () => {
      const collapsed = els.playerSummary.classList.toggle('line-clamp-2');
      const expanded = !collapsed;
      els.playerDescToggle.setAttribute('aria-expanded', String(expanded));
      els.playerDescLabel.textContent = expanded ? 'Show less' : 'Show more';
      els.playerDescIcon.classList.toggle('rotate-180', expanded);
    });

    els.playerWatched.addEventListener('click', () => {
      if (state.activeVideo) toggleWatched(state.activeVideo.videoId);
    });

    els.playerWatchLater.addEventListener('click', () => {
      if (state.activeVideo) toggleWatchLater(state.activeVideo.videoId);
    });

    // Keyboard shortcuts: "/" focuses search, Escape closes modal, Tab is trapped.
    document.addEventListener('keydown', (event) => {
      if (state.activeVideo) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closePlayer();
        } else if (event.key === 'Tab') {
          trapFocus(event);
        }
        return;
      }

      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    });

    // Keep multiple open tabs in sync.
    window.addEventListener('storage', (event) => {
      if (event.storageArea && event.storageArea !== window.localStorage) return;

      if (event.key === null) {
        state.watchLater = new Set();
        state.watched = new Set();
      } else if (event.key === STORAGE_KEYS.watchLater) {
        state.watchLater = parseStoredIds(event.newValue);
      } else if (event.key === STORAGE_KEYS.watched) {
        state.watched = parseStoredIds(event.newValue);
      } else {
        return;
      }

      render({ animate: false });
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function cacheElements() {
    const elementIds = {
      searchForm: 'search-form',
      searchInput: 'search-input',
      searchClear: 'search-clear',
      searchHint: 'search-hint',
      watchLaterButton: 'watch-later-button',
      watchLaterCount: 'watch-later-count',
      totalCount: 'total-count',
      syncIndicator: 'sync-indicator',
      filterBar: 'filter-bar',
      chipScroll: 'chip-scroll',
      resultsSummary: 'results-summary',
      resultsText: 'results-text',
      videoGrid: 'video-grid',
      liveStatus: 'live-status',
      playerModal: 'player-modal',
      playerBackdrop: 'player-backdrop',
      playerShell: 'player-shell',
      playerPanel: 'player-panel',
      playerFrame: 'player-frame',
      playerLoading: 'player-loading',
      playerClose: 'player-close',
      playerCategory: 'player-category',
      playerCategoryLabel: 'player-category-label',
      playerVideoId: 'player-video-id',
      playerTitle: 'player-title',
      playerAvatar: 'player-avatar',
      playerChannel: 'player-channel',
      playerMeta: 'player-meta',
      playerWatched: 'player-watched',
      playerWatchLater: 'player-watch-later',
      playerSummary: 'player-summary',
      playerDescToggle: 'player-desc-toggle',
      playerDescLabel: 'player-desc-label',
      playerDescIcon: 'player-desc-icon',
      playerYoutubeLink: 'player-youtube-link',
    };

    for (const [key, id] of Object.entries(elementIds)) {
      els[key] = document.getElementById(id);
    }
    els.chips = Array.from(document.querySelectorAll('[data-filter]'));
  }

  function init() {
    cacheElements();
    state.watchLater = readStoredIds(STORAGE_KEYS.watchLater);
    state.watched = readStoredIds(STORAGE_KEYS.watched);
    bindEvents();
    syncSearchUi();
    loadVideos();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
