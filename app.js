'use strict';

/**
 * TechTube Phase 2 — YouTube-style client for the curated video library.
 *
 * Pure vanilla JavaScript, zero build step. Reads data/videos.json and keeps
 * Watch Later, Liked, History, Subscriptions, chips and player preferences in
 * localStorage. Routing is hash based (#watch?v=VIDEO_ID).
 */
(() => {
  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  const DATA_URL = 'data/videos.json';
  const TIME_ZONE = 'Asia/Manila';
  const FALLBACK_CATEGORY = 'Coding Vlogs';
  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const SKELETON_COUNT = 8;
  const SECTIONS = ['home', 'history', 'watchLater', 'liked'];

  const STORAGE_KEYS = Object.freeze({
    watchLater: 'techtube:watchLater',
    watched: 'techtube:watched',
    liked: 'techtube:liked',
    history: 'techtube:history',
    subscribed: 'techtube:subscribed',
    section: 'techtube:section',
    collapsed: 'techtube:sidebarCollapsed',
    autoplay: 'techtube:autoplay',
  });

  const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'Hackathons', label: 'Hackathons' },
    { id: 'CS / IT Student Life', label: 'CS / IT Student Life' },
    { id: 'Day in the Life', label: 'Day in the Life' },
    { id: 'Coding Vlogs', label: 'Coding Vlogs' },
    { id: 'Project Builds', label: 'Project Builds' },
    { id: 'unwatched', label: 'Unwatched' },
  ];
  const FILTER_LABELS = Object.fromEntries(FILTERS.map((item) => [item.id, item.label]));

  const CHIP_ACTIVE = ['bg-white', 'text-black', 'font-medium', 'hover:bg-zinc-200'];
  const CHIP_INACTIVE = ['bg-zinc-800/90', 'hover:bg-zinc-700', 'text-zinc-100', 'font-medium'];

  const CATEGORY_DOTS = Object.freeze({
    Hackathons: 'bg-fuchsia-400',
    'CS / IT Student Life': 'bg-sky-400',
    'Day in the Life': 'bg-amber-400',
    'Coding Vlogs': 'bg-rose-400',
    'Project Builds': 'bg-emerald-400',
  });

  const AVATAR_STYLES = [
    'bg-rose-500 text-white',
    'bg-orange-500 text-zinc-950',
    'bg-amber-400 text-zinc-950',
    'bg-emerald-500 text-zinc-950',
    'bg-teal-500 text-zinc-950',
    'bg-sky-500 text-white',
    'bg-indigo-500 text-white',
    'bg-violet-500 text-white',
    'bg-fuchsia-500 text-white',
  ];

  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  const PILL_BASE =
    'inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';
  const PILL_ON = 'bg-white text-zinc-950 hover:bg-zinc-200';
  const PILL_OFF = 'bg-zinc-800/80 text-zinc-100 hover:bg-zinc-700';

  // ---------------------------------------------------------------------------
  // State & DOM references
  // ---------------------------------------------------------------------------

  const state = {
    videos: [],
    status: 'loading', // 'loading' | 'ready' | 'error'
    errorMessage: '',
    view: 'home', // 'home' | 'watch'
    section: 'home', // 'home' | 'history' | 'watchLater' | 'liked'
    filter: 'all',
    channel: null,
    query: '',
    watchLater: new Set(),
    watched: new Set(),
    liked: new Set(),
    history: [],
    subscribed: new Set(),
    activeVideoId: null,
    theater: false,
    autoplay: true,
    sidebarCollapsed: false,
    drawerOpen: false,
    loadingTimer: null,
    toastTimer: null,
  };

  const els = {};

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

  function isDesktop() {
    return typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : window.innerWidth >= 1024;
  }

  /** Show/hide an element that becomes visible with a given display utility. */
  function setVisible(element, visible, displayClass = 'inline-flex') {
    if (!element) return;
    element.classList.toggle('hidden', !visible);
    element.classList.toggle(displayClass, visible);
  }

  function formatCount(count) {
    return `${count} ${count === 1 ? 'video' : 'videos'}`;
  }

  const manilaDateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  function formatManilaDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : manilaDateFormatter.format(date);
  }

  /** Relative publish date (elapsed time is identical in every time zone). */
  function formatRelativeDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 60000) return 'just now';
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
    const weeks = Math.floor(days / 7);
    if (weeks < 5) return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
    const years = Math.floor(days / 365);
    return `${years} year${years === 1 ? '' : 's'} ago`;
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
    return AVATAR_STYLES[hashString(String(channel).toLowerCase()) % AVATAR_STYLES.length];
  }

  function getCategoryDot(category) {
    return CATEGORY_DOTS[category] || 'bg-zinc-300';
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
    // Privacy-enhanced YouTube embed; `autoplay=1` unless Autoplay is switched off.
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.videoId)}?autoplay=${state.autoplay ? '1' : '0'}`;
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

  function readStoredIds(key) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((id) => typeof id === 'string' && VIDEO_ID_PATTERN.test(id)));
    } catch {
      return new Set();
    }
  }

  function readStoredOrderedIds(key) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      return parsed.filter((id) => {
        if (typeof id !== 'string' || !VIDEO_ID_PATTERN.test(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    } catch {
      return [];
    }
  }

  function readStoredStrings(key) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()) : [];
    } catch {
      return [];
    }
  }

  function readStoredFlag(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      return raw === '1' || raw === 'true';
    } catch {
      return fallback;
    }
  }

  function readStoredSection() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEYS.section);
      return SECTIONS.includes(raw) ? raw : 'home';
    } catch {
      return 'home';
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Storage may be unavailable (private mode / quota); state stays in memory.
    }
  }

  function persistIds(key, set) {
    writeStorage(key, JSON.stringify([...set]));
  }

  function persistSection() {
    writeStorage(STORAGE_KEYS.section, state.section);
  }

  function loadLocalState() {
    state.watchLater = readStoredIds(STORAGE_KEYS.watchLater);
    state.watched = readStoredIds(STORAGE_KEYS.watched);
    state.liked = readStoredIds(STORAGE_KEYS.liked);
    state.history = readStoredOrderedIds(STORAGE_KEYS.history);
    state.subscribed = new Set(readStoredStrings(STORAGE_KEYS.subscribed));
    state.section = readStoredSection();
    state.sidebarCollapsed = readStoredFlag(STORAGE_KEYS.collapsed, false);
    state.autoplay = readStoredFlag(STORAGE_KEYS.autoplay, true);
  }

  // ---------------------------------------------------------------------------
  // Data loading & normalization
  // ---------------------------------------------------------------------------

  function normalizeVideos(payload) {
    if (!Array.isArray(payload)) throw new Error('Video data is not a list');

    const seen = new Set();
    const videos = [];

    for (const entry of payload) {
      if (!entry || typeof entry !== 'object') continue;
      const videoId = typeof entry.videoId === 'string' ? entry.videoId.trim() : '';
      if (!VIDEO_ID_PATTERN.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);

      videos.push({
        videoId,
        title: typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : 'Untitled video',
        channel: typeof entry.channel === 'string' && entry.channel.trim() ? entry.channel.trim() : 'YouTube',
        summary: typeof entry.summary === 'string' && entry.summary.trim() ? entry.summary.trim() : 'No description provided.',
        category: typeof entry.category === 'string' && entry.category.trim() ? entry.category.trim() : FALLBACK_CATEGORY,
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
    state.videos = [];
    if (state.view !== 'watch') renderHome({ animate: false });

    try {
      const response = await fetch(DATA_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
      const payload = await response.json();
      state.videos = normalizeVideos(payload);
      state.status = 'ready';
    } catch (error) {
      state.status = 'error';
      state.errorMessage = error instanceof Error ? error.message : 'Unknown error';
      state.videos = [];
    }

    renderSidebar();
    handleRoute();
  }

  function findVideo(videoId) {
    return state.videos.find((video) => video.videoId === videoId) || null;
  }

  function getChannels() {
    const seen = new Set();
    const channels = [];
    for (const video of state.videos) {
      if (!seen.has(video.channel)) {
        seen.add(video.channel);
        channels.push(video.channel);
      }
    }
    return channels;
  }

  // ---------------------------------------------------------------------------
  // Derived video lists
  // ---------------------------------------------------------------------------

  function getVisibleVideos() {
    const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    // A search query searches the whole library, YouTube-style.
    if (tokens.length > 0) {
      return state.videos.filter((video) => {
        const haystack = `${video.title}\n${video.channel}\n${video.category}\n${video.summary}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      });
    }

    if (state.section === 'history') {
      return state.history.map(findVideo).filter(Boolean);
    }
    if (state.section === 'watchLater') {
      return state.videos.filter((video) => state.watchLater.has(video.videoId));
    }
    if (state.section === 'liked') {
      return state.videos.filter((video) => state.liked.has(video.videoId));
    }
    if (state.channel) {
      return state.videos.filter((video) => video.channel === state.channel);
    }

    return state.videos.filter((video) => {
      if (state.filter === 'all') return true;
      if (state.filter === 'unwatched') return !state.watched.has(video.videoId);
      return video.category === state.filter;
    });
  }

  // ---------------------------------------------------------------------------
  // Rendering: header counts, sidebar, chips, feed header
  // ---------------------------------------------------------------------------

  function renderHeaderCounts() {
    const count = state.watchLater.size;
    els.watchLaterCount.textContent = String(count);
    setVisible(els.watchLaterCount, count > 0, 'flex');
    els.watchLaterButton.title = count > 0 ? `Watch Later · ${formatCount(count)} saved` : 'Watch Later';
    els.watchLaterButton.setAttribute('aria-label', count > 0 ? `Watch Later, ${count} saved` : 'Watch Later');

    const atFeed = state.view === 'home' && !state.query.trim();
    els.watchLaterButton.classList.toggle('bg-zinc-800', atFeed && state.section === 'watchLater');
    els.historyButton.classList.toggle('bg-zinc-800', atFeed && state.section === 'history');
  }

  function renderSidebar() {
    const channels = getChannels();
    const searching = state.query.trim().length > 0;

    if (channels.length === 0) {
      const message = state.status === 'loading' ? 'Loading subscriptions…' : 'No channels yet';
      els.subscriptionsList.innerHTML = `<li class="px-3 py-2 text-sm text-zinc-400">${message}</li>`;
    } else {
      els.subscriptionsList.innerHTML = channels.map((channel) => {
        const active = state.channel === channel && state.view === 'home' && !searching;
        return `
          <li>
            <button type="button" data-channel="${escapeHtml(channel)}" title="${escapeHtml(channel)}" class="flex h-10 w-full items-center gap-5 rounded-lg px-3 text-left text-sm transition-colors ${active ? 'bg-zinc-800 font-medium text-white' : 'text-zinc-100 hover:bg-zinc-800/70'}">
              <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${getAvatarClasses(channel)}" aria-hidden="true">${escapeHtml(getInitial(channel))}</span>
              <span class="truncate">${escapeHtml(channel)}</span>
            </button>
          </li>`;
      }).join('');
    }

    // Active guide item: nothing is highlighted while watching a video.
    let activeNav = '';
    if (state.view === 'home') {
      if (searching) activeNav = '';
      else if (state.section !== 'home') activeNav = state.section;
      else if (!state.channel) activeNav = 'home';
    }

    document.querySelectorAll('[data-nav]').forEach((button) => {
      const on = button.dataset.nav === activeNav;
      button.classList.toggle('bg-zinc-800', on);
      button.classList.toggle('text-white', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });

    refreshIcons();
  }

  function renderChips() {
    document.querySelectorAll('.filter-chip').forEach((chip) => {
      const active = chip.dataset.filter === state.filter;
      chip.setAttribute('aria-pressed', String(active));
      chip.classList.remove(...CHIP_ACTIVE, ...CHIP_INACTIVE);
      chip.classList.add(...(active ? CHIP_ACTIVE : CHIP_INACTIVE));
    });
  }

  function renderFeedHeader() {
    const query = state.query.trim();
    const searching = query.length > 0;
    const showHeader = searching || state.section !== 'home' || Boolean(state.channel);

    els.filterBar.classList.toggle('hidden', searching || state.section !== 'home' || Boolean(state.channel));
    setVisible(els.feedHeader, showHeader, 'flex');
    if (!showHeader) return;

    let title = '';
    let subtitle = '';
    let actionLabel = '';
    let actionId = '';

    if (state.status === 'loading') {
      els.feedTitle.textContent = searching ? 'Search results' : 'Loading…';
      els.feedSubtitle.textContent = 'Fetching videos…';
      setVisible(els.feedClear, false, 'inline-flex');
      return;
    }

    const count = getVisibleVideos().length;
    const countLabel = formatCount(count);

    if (searching) {
      title = 'Search results';
      subtitle = `${countLabel} for “${query}”`;
      actionLabel = 'Clear search';
      actionId = 'clear-search';
    } else if (state.section === 'history') {
      title = 'History';
      subtitle = `${countLabel} · Most recent first`;
      actionLabel = 'Clear history';
      actionId = 'clear-history';
    } else if (state.section === 'watchLater') {
      title = 'Watch Later';
      subtitle = `${countLabel} saved for later`;
    } else if (state.section === 'liked') {
      title = 'Liked videos';
      subtitle = `${countLabel} you liked`;
    } else if (state.channel) {
      title = state.channel;
      subtitle = `${countLabel} from this channel`;
      actionLabel = 'Clear channel';
      actionId = 'clear-channel';
    }

    els.feedTitle.textContent = title;
    els.feedSubtitle.textContent = subtitle;
    const showClear = Boolean(actionLabel) && !(state.section === 'history' && count === 0);
    setVisible(els.feedClear, showClear, 'inline-flex');
    if (showClear) {
      els.feedClear.dataset.feedAction = actionId;
      els.feedClear.innerHTML = `<i data-lucide="x" class="h-4 w-4" aria-hidden="true"></i><span>${escapeHtml(actionLabel)}</span>`;
    } else {
      els.feedClear.dataset.feedAction = '';
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering: home grid, cards, skeletons, empty states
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
      </div>`;
    return skeleton.repeat(SKELETON_COUNT);
  }

  function emptyStateHtml({ icon, title, message, actionLabel = '', action = '' }) {
    return `
      <div class="col-span-full flex min-h-[46vh] w-full flex-col items-center justify-center px-4 py-10 text-center">
        <div class="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-900 text-zinc-400">
          <i data-lucide="${icon}" class="h-7 w-7" aria-hidden="true"></i>
        </div>
        <h2 class="mt-5 text-xl font-bold tracking-tight text-white">${escapeHtml(title)}</h2>
        <p class="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">${message}</p>
        ${actionLabel ? `
          <button type="button" data-feed-action="${action}" class="mt-6 inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
            ${escapeHtml(actionLabel)}
          </button>` : ''}
      </div>`;
  }

  function renderErrorState() {
    const isFileProtocol = window.location.protocol === 'file:';
    const code = 'rounded bg-zinc-800 px-1.5 py-0.5 text-[12px] text-zinc-200';
    const detail = isFileProtocol
      ? `This page was opened from disk. Serve the folder over HTTP (for example <code class="${code}">npx serve .</code>) so the browser can read <code class="${code}">data/videos.json</code>.`
      : `The video list could not be loaded from <code class="${code}">data/videos.json</code>. Check your connection and try again.`;
    const technical = state.errorMessage
      ? `<span class="mt-3 block text-xs text-zinc-600">${escapeHtml(state.errorMessage)}</span>`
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
        message: 'TechTube auto-syncs fresh videos throughout the day. Check back soon!',
      });
    }

    const query = state.query.trim();
    if (query) {
      return emptyStateHtml({
        icon: 'search-x',
        title: 'No videos found',
        message: `Nothing matched <span class="font-medium text-zinc-200">“${escapeHtml(query)}”</span>. Try a different title, channel, or keyword.`,
        actionLabel: 'Clear search',
        action: 'clear-search',
      });
    }

    if (state.section === 'history') {
      return emptyStateHtml({
        icon: 'history',
        title: 'Your watch history is empty',
        message: 'Videos you watch will show up here so you can easily find them again.',
        actionLabel: 'Browse videos',
        action: 'go-home',
      });
    }
    if (state.section === 'watchLater') {
      return emptyStateHtml({
        icon: 'clock',
        title: 'Your Watch Later list is empty',
        message: 'Use the <span class="font-medium text-zinc-200">Watch Later</span> button on any video card to save it here for later.',
        actionLabel: 'Browse videos',
        action: 'go-home',
      });
    }
    if (state.section === 'liked') {
      return emptyStateHtml({
        icon: 'thumbs-up',
        title: 'No liked videos yet',
        message: 'Tap the Like button on a video to add it to your Liked videos list.',
        actionLabel: 'Browse videos',
        action: 'go-home',
      });
    }
    if (state.channel) {
      return emptyStateHtml({
        icon: 'film',
        title: `No videos from ${state.channel}`,
        message: 'This creator has no videos in the current library yet.',
        actionLabel: 'Clear channel',
        action: 'clear-channel',
      });
    }

    const label = FILTER_LABELS[state.filter] || state.filter;
    if (state.filter === 'unwatched') {
      return emptyStateHtml({
        icon: 'eye-off',
        title: "You've watched everything!",
        message: 'No unwatched videos are left in the library. Switch to All to rewatch your favorites.',
        actionLabel: 'Show all videos',
        action: 'clear-filters',
      });
    }
    return emptyStateHtml({
      icon: 'film',
      title: `No videos in ${label} yet`,
      message: 'New videos are auto-synced every few hours. Try another category in the meantime.',
      actionLabel: 'Show all videos',
      action: 'clear-filters',
    });
  }

  function renderCard(video, index, animate) {
    const watched = state.watched.has(video.videoId);
    const saved = state.watchLater.has(video.videoId);
    const id = escapeHtml(video.videoId);
    const title = escapeHtml(video.title);
    const channel = escapeHtml(video.channel);
    const category = escapeHtml(video.category);
    const dateLabel = escapeHtml(formatRelativeDate(video.publishedAt));
    const meta = [category, dateLabel].filter(Boolean).join(' • ');
    const animationClass = animate ? ' video-card' : '';
    const animationStyle = animate ? ` style="animation-delay: ${Math.min(index, 9) * 30}ms"` : '';
    const saveLabel = saved ? `Remove “${video.title}” from Watch Later` : `Add “${video.title}” to Watch Later`;
    const quickButton = saved
      ? 'bg-white text-zinc-950 opacity-100 hover:bg-zinc-200'
      : 'bg-black/75 text-white opacity-0 hover:bg-black/90 group-hover/card:opacity-100 group-focus-within/card:opacity-100 focus-visible:opacity-100';

    return `
      <article
        class="group/card relative flex cursor-pointer flex-col outline-none${animationClass}"
        ${animationStyle}
        tabindex="0"
        role="link"
        data-video-id="${id}"
        aria-label="Play video: ${title} — ${channel}"
      >
        <div class="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-900">
          <img
            src="${escapeHtml(video.thumbnail)}"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            data-fallback="${escapeHtml(getThumbnailFallback(video.thumbnail, video.videoId))}"
            class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover/card:scale-105"
          />
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-70 transition-opacity duration-200 group-hover/card:opacity-100" aria-hidden="true"></div>

          <button
            type="button"
            data-action="watch-later"
            aria-pressed="${saved}"
            aria-label="${escapeHtml(saveLabel)}"
            title="${escapeHtml(saveLabel)}"
            class="absolute right-2 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-lg backdrop-blur-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${quickButton}"
          >
            <i data-lucide="${saved ? 'check' : 'clock'}" class="h-4 w-4" aria-hidden="true"></i>
          </button>

          <div class="pointer-events-none absolute bottom-2 right-2 z-[1] flex items-center gap-1.5">
            <span class="inline-flex items-center gap-1.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-white backdrop-blur-sm">
              <span class="h-1.5 w-1.5 rounded-full ${getCategoryDot(video.category)}" aria-hidden="true"></span>${category}
            </span>
            ${watched ? `
            <span class="inline-flex items-center gap-1 rounded-md bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-zinc-950">
              <i data-lucide="check" class="h-3 w-3" aria-hidden="true"></i>Watched
            </span>` : ''}
          </div>
        </div>

        <div class="mt-3 flex items-start gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${getAvatarClasses(video.channel)}" aria-hidden="true">${escapeHtml(getInitial(video.channel))}</div>

          <div class="min-w-0 flex-1">
            <h3 class="line-clamp-2 text-[15px] font-medium leading-snug text-zinc-50">${title}</h3>
            <p class="mt-1 truncate text-[13px] leading-4 text-zinc-400">${channel}</p>
            <p class="mt-0.5 truncate text-[13px] leading-4 text-zinc-400">${meta}</p>
          </div>

          <div class="relative -mr-2 -mt-1.5 shrink-0">
            <button
              type="button"
              data-action="menu-toggle"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-label="More actions for ${title}"
              title="More actions"
              class="inline-flex h-9 w-9 items-center justify-center rounded-full text-zinc-100 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <i data-lucide="more-vertical" class="h-5 w-5" aria-hidden="true"></i>
            </button>

            <div class="absolute right-0 top-9 z-30 hidden w-60 rounded-xl border border-zinc-800 bg-zinc-900 py-1.5 shadow-2xl shadow-black/70" role="menu" data-menu>
              <button type="button" role="menuitem" data-action="menu-watch-later" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 transition-colors hover:bg-zinc-800">
                <i data-lucide="${saved ? 'bookmark' : 'clock'}" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">${saved ? 'Remove from Watch Later' : 'Save to Watch Later'}</span>
              </button>
              <button type="button" role="menuitem" data-action="menu-watched" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 transition-colors hover:bg-zinc-800">
                <i data-lucide="${watched ? 'eye-off' : 'eye'}" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">${watched ? 'Mark as Unwatched' : 'Mark as Watched'}</span>
              </button>
              <div class="my-1 border-t border-zinc-800" role="separator"></div>
              <button type="button" role="menuitem" data-action="menu-copy" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 transition-colors hover:bg-zinc-800">
                <i data-lucide="link" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">Copy Link</span>
              </button>
            </div>
          </div>
        </div>
      </article>`;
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

  function renderHome({ animate = true } = {}) {
    renderHeaderCounts();
    renderSidebar();
    renderChips();
    renderFeedHeader();
    renderGrid({ animate });
    refreshIcons();
  }

  // ---------------------------------------------------------------------------
  // Rendering: watch page player, actions, up next, autoplay, theater
  // ---------------------------------------------------------------------------

  function showPlayerLoading() {
    setVisible(els.playerLoading, true, 'flex');
    if (state.loadingTimer) window.clearTimeout(state.loadingTimer);
    state.loadingTimer = window.setTimeout(hidePlayerLoading, 6000);
  }

  function hidePlayerLoading() {
    if (state.loadingTimer) {
      window.clearTimeout(state.loadingTimer);
      state.loadingTimer = null;
    }
    setVisible(els.playerLoading, false, 'flex');
  }

  function destroyPlayer() {
    hidePlayerLoading();
    els.playerFrame.querySelectorAll('iframe').forEach((iframe) => {
      iframe.src = 'about:blank';
      iframe.remove();
    });
    els.playerFrame.replaceChildren();
  }

  function mountPlayer(video) {
    destroyPlayer();

    const iframe = document.createElement('iframe');
    iframe.src = getEmbedUrl(video);
    iframe.title = video.title;
    iframe.className = 'absolute inset-0 h-full w-full border-0';
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.dataset.videoId = video.videoId;

    showPlayerLoading();
    iframe.addEventListener('load', () => {
      if (els.playerFrame.contains(iframe)) hidePlayerLoading();
    }, { once: true });
    els.playerFrame.appendChild(iframe);
  }

  function updateWatchActions(video) {
    const liked = state.liked.has(video.videoId);
    const saved = state.watchLater.has(video.videoId);
    const subscribed = state.subscribed.has(video.channel);

    // Like
    els.watchLike.className = `${PILL_BASE} ${liked ? PILL_ON : PILL_OFF}`;
    els.watchLike.setAttribute('aria-pressed', String(liked));
    els.watchLike.title = liked ? 'Remove from Liked videos' : 'Like';
    els.watchLike.innerHTML = `<i data-lucide="thumbs-up" class="h-4 w-4 ${liked ? 'fill-current' : ''}" aria-hidden="true"></i><span>${liked ? 'Liked' : 'Like'}</span>`;

    // Watch Later
    els.watchWatchLater.className = `${PILL_BASE} ${saved ? PILL_ON : PILL_OFF}`;
    els.watchWatchLater.setAttribute('aria-pressed', String(saved));
    els.watchWatchLater.title = saved ? 'Remove from Watch Later' : 'Save to Watch Later';
    els.watchWatchLater.innerHTML = `<i data-lucide="${saved ? 'check' : 'clock'}" class="h-4 w-4" aria-hidden="true"></i><span>${saved ? 'Saved' : 'Watch Later'}</span>`;

    // Share + Open on YouTube
    els.watchShare.className = `${PILL_BASE} ${PILL_OFF}`;
    els.watchShare.title = 'Copy link to this video';
    els.watchShare.innerHTML = '<i data-lucide="share-2" class="h-4 w-4" aria-hidden="true"></i><span>Share</span>';
    els.watchYoutubeLink.className = `${PILL_BASE} ${PILL_OFF}`;
    els.watchYoutubeLink.title = 'Open this video on YouTube';
    els.watchYoutubeLink.innerHTML = '<i data-lucide="youtube" class="h-4 w-4 text-red-500" aria-hidden="true"></i><span>Open on YouTube</span>';

    // Subscribe toggle
    els.subscribeButton.className = `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${subscribed ? 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700' : 'bg-white text-zinc-950 hover:bg-zinc-200'}`;
    els.subscribeButton.setAttribute('aria-pressed', String(subscribed));
    els.subscribeButton.title = subscribed ? `Unsubscribe from ${video.channel}` : `Subscribe to ${video.channel}`;
    els.subscribeButton.innerHTML = subscribed
      ? '<i data-lucide="bell" class="h-4 w-4" aria-hidden="true"></i><span>Subscribed</span>'
      : '<span>Subscribe</span>';
  }

  function renderUpNext(video) {
    const items = state.videos.filter((item) => item.videoId !== video.videoId);
    if (items.length === 0) {
      els.upNextList.innerHTML = '<p class="rounded-xl bg-zinc-900/70 px-4 py-6 text-sm text-zinc-400">No other videos to queue yet.</p>';
      return;
    }

    els.upNextList.innerHTML = items.map((item) => `
      <button type="button" data-upnext="${escapeHtml(item.videoId)}" class="group flex w-full items-start gap-2 rounded-xl p-1.5 text-left transition-colors hover:bg-zinc-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40" aria-label="Play ${escapeHtml(item.title)}">
        <div class="relative h-[94px] w-[168px] shrink-0 overflow-hidden rounded-lg bg-zinc-900">
          <img
            src="${escapeHtml(item.thumbnail)}"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            data-fallback="${escapeHtml(getThumbnailFallback(item.thumbnail, item.videoId))}"
            class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
          />
        </div>
        <div class="min-w-0 flex-1 py-0.5">
          <h3 class="line-clamp-2 text-sm font-medium leading-snug text-white">${escapeHtml(item.title)}</h3>
          <p class="mt-1 truncate text-xs text-zinc-400">${escapeHtml(item.channel)}</p>
          <p class="mt-0.5 truncate text-xs text-zinc-400">${escapeHtml(formatRelativeDate(item.publishedAt))}</p>
        </div>
      </button>`).join('');
    refreshIcons();
  }

  function renderAutoplayToggle() {
    const on = state.autoplay;
    els.autoplayToggle.setAttribute('aria-checked', String(on));
    els.autoplayToggle.setAttribute('title', on ? 'Autoplay is on' : 'Autoplay is off');
    els.autoplayToggle.className = `relative h-5 w-10 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0f0f0f] ${on ? 'bg-white' : 'bg-zinc-600'}`;
    const knob = els.autoplayToggle.querySelector('span');
    if (knob) {
      knob.className = `absolute left-0.5 top-0.5 h-4 w-4 rounded-full transition-transform ${on ? 'translate-x-5 bg-zinc-950' : 'translate-x-0 bg-zinc-200'}`;
    }
  }

  function applyTheaterState() {
    els.watchLayout.classList.toggle('theater', state.theater);
    els.theaterToggle.setAttribute('aria-pressed', String(state.theater));
    els.theaterToggle.title = state.theater ? 'Exit theater mode' : 'Theater mode';
    els.theaterToggle.innerHTML = `<i data-lucide="${state.theater ? 'minimize-2' : 'maximize-2'}" class="h-4 w-4" aria-hidden="true"></i><span id="theater-label" class="hidden sm:inline">${state.theater ? 'Default view' : 'Theater mode'}</span>`;
    refreshIcons();
  }

  function populateWatch(video) {
    els.watchTitle.textContent = video.title;
    els.watchChannel.textContent = video.channel;
    els.watchAvatar.textContent = getInitial(video.channel);
    els.watchAvatar.className = `flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${getAvatarClasses(video.channel)}`;

    const published = formatManilaDate(video.publishedAt);
    els.watchDate.textContent = published ? `Published ${published}` : 'Publish date unavailable';
    els.watchCategory.textContent = `#${video.category}`;

    // Every newly opened video starts with its description collapsed.
    els.watchSummary.textContent = video.summary;
    els.watchSummary.classList.add('line-clamp-2');
    els.watchDescToggle.setAttribute('aria-expanded', 'false');
    els.watchDescToggle.textContent = '...more';
    setVisible(els.watchDescToggle, Boolean(video.summary), 'inline-flex');

    els.watchYoutubeLink.href = getWatchUrl(video);
    els.watchYoutubeLink.setAttribute('aria-label', `Open “${video.title}” on YouTube (opens in a new tab)`);

    updateWatchActions(video);
    renderUpNext(video);
    refreshIcons();
  }

  // ---------------------------------------------------------------------------
  // Toast, clipboard & library actions
  // ---------------------------------------------------------------------------

  function showToast(message) {
    if (!els.toast || !els.toastMessage) return;
    els.toastMessage.textContent = message;
    setVisible(els.toast, true, 'flex');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => setVisible(els.toast, false, 'flex'), 2400);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the legacy path below.
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function getShareUrl(videoId) {
    const url = new URL(window.location.href);
    url.hash = `watch?v=${videoId}`;
    return url.toString();
  }

  async function copyVideoLink(videoId) {
    const ok = await copyText(getShareUrl(videoId));
    showToast(ok ? 'Link copied to clipboard' : 'Could not copy link');
  }

  function recordHistory(videoId) {
    if (!VIDEO_ID_PATTERN.test(videoId)) return;
    state.history = [videoId, ...state.history.filter((id) => id !== videoId)].slice(0, 100);
    writeStorage(STORAGE_KEYS.history, JSON.stringify(state.history));
  }

  function afterLibraryChange(message) {
    renderHeaderCounts();
    if (state.view === 'watch') {
      const video = findVideo(state.activeVideoId);
      if (video) updateWatchActions(video);
    } else {
      renderHome({ animate: false });
    }
    if (message) showToast(message);
  }

  function toggleWatchLater(videoId) {
    const video = findVideo(videoId);
    if (!video) return;
    const saved = !state.watchLater.has(videoId);
    if (saved) state.watchLater.add(videoId);
    else state.watchLater.delete(videoId);
    persistIds(STORAGE_KEYS.watchLater, state.watchLater);
    afterLibraryChange(saved ? 'Saved to Watch Later' : 'Removed from Watch Later');
  }

  function toggleWatched(videoId) {
    const video = findVideo(videoId);
    if (!video) return;
    const watched = !state.watched.has(videoId);
    if (watched) state.watched.add(videoId);
    else state.watched.delete(videoId);
    persistIds(STORAGE_KEYS.watched, state.watched);
    afterLibraryChange(watched ? 'Marked as watched' : 'Marked as unwatched');
  }

  function toggleLiked(videoId) {
    const video = findVideo(videoId);
    if (!video) return;
    const liked = !state.liked.has(videoId);
    if (liked) state.liked.add(videoId);
    else state.liked.delete(videoId);
    persistIds(STORAGE_KEYS.liked, state.liked);
    afterLibraryChange(liked ? 'Added to Liked videos' : 'Removed from Liked videos');
  }

  function toggleSubscribed(channel) {
    const subscribed = !state.subscribed.has(channel);
    if (subscribed) state.subscribed.add(channel);
    else state.subscribed.delete(channel);
    writeStorage(STORAGE_KEYS.subscribed, JSON.stringify([...state.subscribed]));
    afterLibraryChange(subscribed ? `Subscribed to ${channel}` : `Unsubscribed from ${channel}`);
  }

  // ---------------------------------------------------------------------------
  // Routing & navigation (#watch?v=VIDEO_ID <-> feed)
  // ---------------------------------------------------------------------------

  function parseRoute() {
    const hash = window.location.hash || '';
    const match = /^#watch\?(?:.*&)?v=([A-Za-z0-9_-]{11})(?:&.*)?$/.exec(hash);
    return match ? { view: 'watch', videoId: match[1] } : { view: 'home' };
  }

  function showWatch(video) {
    const alreadyPlaying = state.view === 'watch'
      && state.activeVideoId === video.videoId
      && Boolean(els.playerFrame.querySelector('iframe'));
    if (alreadyPlaying) return;

    state.view = 'watch';
    state.activeVideoId = video.videoId;
    closeAllMenus();
    if (state.drawerOpen) {
      state.drawerOpen = false;
      applySidebarState();
    }

    els.homeView.classList.add('hidden');
    els.watchView.classList.remove('hidden');
    document.title = `${video.title} - TechTube`;

    recordHistory(video.videoId);
    populateWatch(video);
    mountPlayer(video);
    applyTheaterState();
    renderSidebar();
    renderHeaderCounts();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showHome() {
    state.view = 'home';
    state.activeVideoId = null;
    state.drawerOpen = false;

    // Leaving the watch page stops playback immediately.
    destroyPlayer();
    closeAllMenus();

    els.watchView.classList.add('hidden');
    els.homeView.classList.remove('hidden');
    document.title = 'TechTube';

    applySidebarState();
    renderHome({ animate: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function navigateToWatch(videoId) {
    if (!findVideo(videoId)) return;
    const target = `#watch?v=${videoId}`;
    if (window.location.hash === target) {
      handleRoute();
      return;
    }
    window.location.hash = target;
  }

  function navigateHome() {
    if (window.location.hash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    showHome();
  }

  function handleRoute() {
    if (state.status === 'loading') return;
    const route = parseRoute();
    if (route.view === 'watch') {
      const video = findVideo(route.videoId);
      if (video) {
        showWatch(video);
        return;
      }
    }
    // Unknown, malformed, or legacy hash: fall back to the feed cleanly.
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    showHome();
  }

  function scrollToTopSmooth() {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  function goToHomeSection() {
    state.section = 'home';
    state.channel = null;
    state.filter = 'all';
    clearSearchInput();
    persistSection();
    if (state.view === 'watch') {
      navigateHome();
      return;
    }
    closeMobileDrawer();
    renderHome({ animate: false });
    scrollToTopSmooth();
  }

  function handleNav(section) {
    if (section === 'home') {
      goToHomeSection();
      return;
    }
    if (!SECTIONS.includes(section)) return;
    state.section = section;
    state.channel = null;
    state.filter = 'all';
    clearSearchInput();
    persistSection();
    if (state.view === 'watch') {
      navigateHome();
      return;
    }
    closeMobileDrawer();
    renderHome({ animate: true });
    scrollToTopSmooth();
  }

  function selectChannel(channel) {
    state.section = 'home';
    state.channel = channel;
    state.filter = 'all';
    clearSearchInput();
    persistSection();
    if (state.view === 'watch') {
      navigateHome();
      return;
    }
    closeMobileDrawer();
    renderHome({ animate: true });
    scrollToTopSmooth();
  }

  function handleFilter(filter) {
    if (!Object.prototype.hasOwnProperty.call(FILTER_LABELS, filter)) return;
    state.filter = filter;
    state.channel = null;
    if (state.section !== 'home') {
      state.section = 'home';
      persistSection();
    }
    state.query = '';
    els.searchInput.value = '';
    syncSearchUi();
    renderHome({ animate: true });
  }

  function handleFeedAction(action) {
    switch (action) {
      case 'retry':
        loadVideos();
        break;
      case 'go-home':
        goToHomeSection();
        break;
      case 'clear-search':
        clearSearchInput();
        if (state.view === 'watch') navigateHome();
        else renderHome({ animate: false });
        break;
      case 'clear-filters':
        state.filter = 'all';
        state.channel = null;
        state.section = 'home';
        persistSection();
        renderHome({ animate: false });
        break;
      case 'clear-channel':
        state.channel = null;
        renderHome({ animate: false });
        break;
      case 'clear-history':
        state.history = [];
        writeStorage(STORAGE_KEYS.history, '[]');
        renderHome({ animate: false });
        showToast('Watch history cleared');
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Sidebar (expanded / mini-rail / mobile drawer)
  // ---------------------------------------------------------------------------

  function applySidebarState() {
    const desktop = isDesktop();
    const mini = desktop && state.sidebarCollapsed;

    els.sidebar.classList.toggle('lg:w-[72px]', mini);
    els.sidebar.classList.toggle('-translate-x-full', !desktop && !state.drawerOpen);

    els.guideExpanded.classList.toggle('hidden', mini);
    els.guideMini.classList.toggle('hidden', !mini);
    els.guideMini.classList.toggle('flex', mini);

    els.drawerBackdrop.classList.toggle('hidden', desktop || !state.drawerOpen);
    document.body.classList.toggle('overflow-hidden', !desktop && state.drawerOpen);

    const expanded = desktop ? !state.sidebarCollapsed : state.drawerOpen;
    els.menuToggle.setAttribute('aria-expanded', String(expanded));
    els.menuToggle.title = expanded ? 'Collapse guide' : 'Expand guide';
  }

  function toggleSidebar() {
    if (isDesktop()) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      writeStorage(STORAGE_KEYS.collapsed, state.sidebarCollapsed ? '1' : '0');
      applySidebarState();
    } else {
      state.drawerOpen = !state.drawerOpen;
      applySidebarState();
    }
  }

  function closeMobileDrawer() {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    applySidebarState();
  }

  // ---------------------------------------------------------------------------
  // Card overflow menus & search box UI
  // ---------------------------------------------------------------------------

  function closeAllMenus() {
    document.querySelectorAll('[data-menu]:not(.hidden)').forEach((menu) => menu.classList.add('hidden'));
    document.querySelectorAll('[data-action="menu-toggle"][aria-expanded="true"]').forEach((button) => {
      button.setAttribute('aria-expanded', 'false');
    });
  }

  function toggleCardMenu(card, button) {
    const menu = card.querySelector('[data-menu]');
    if (!menu) return;
    const willOpen = menu.classList.contains('hidden');
    closeAllMenus();
    if (willOpen) {
      menu.classList.remove('hidden');
      button.setAttribute('aria-expanded', 'true');
      const firstItem = menu.querySelector('button');
      if (firstItem) firstItem.focus({ preventScroll: true });
    }
  }

  function syncSearchUi() {
    const hasText = els.searchInput.value.length > 0;
    setVisible(els.searchClear, hasText, 'inline-flex');
    els.searchKbd.classList.toggle('hidden', hasText);
    els.searchKbd.classList.toggle('sm:inline-flex', !hasText);
  }

  function clearSearchInput() {
    els.searchInput.value = '';
    state.query = '';
    syncSearchUi();
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  }

  function bindEvents() {
    // Header & shell.
    els.menuToggle.addEventListener('click', toggleSidebar);
    els.drawerBackdrop.addEventListener('click', closeMobileDrawer);
    els.brandLink.addEventListener('click', (event) => {
      event.preventDefault();
      goToHomeSection();
    });
    els.watchLaterButton.addEventListener('click', () => handleNav('watchLater'));
    els.historyButton.addEventListener('click', () => handleNav('history'));

    // Search: live filter, submit, clear, Escape.
    els.searchInput.addEventListener('input', () => {
      state.query = els.searchInput.value;
      syncSearchUi();
      if (state.view === 'watch') {
        if (!state.query.trim()) return;
        window.history.pushState(null, '', window.location.pathname + window.location.search);
        showHome();
        return;
      }
      renderHome({ animate: false });
    });

    els.searchInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (els.searchInput.value) {
        event.preventDefault();
        clearSearchInput();
        if (state.view === 'home') renderHome({ animate: false });
      } else {
        els.searchInput.blur();
      }
    });

    els.searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      state.query = els.searchInput.value;
      syncSearchUi();
      if (state.view === 'watch') navigateHome();
      else renderHome({ animate: false });
      els.searchInput.blur();
    });

    els.searchClear.addEventListener('click', () => {
      clearSearchInput();
      if (state.view === 'watch') {
        navigateHome();
      } else {
        renderHome({ animate: false });
        els.searchInput.focus();
      }
    });

    // Sidebar navigation + dynamic subscriptions.
    els.sidebar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const navButton = event.target.closest('[data-nav]');
      if (navButton) {
        handleNav(navButton.dataset.nav);
        return;
      }
      const channelButton = event.target.closest('[data-channel]');
      if (channelButton) selectChannel(channelButton.dataset.channel);
    });

    // Category chip bar.
    els.filterBar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const chip = event.target.closest('[data-filter]');
      if (chip) handleFilter(chip.dataset.filter);
    });

    // Feed header clear buttons (input events do not bubble, so these are
    // separate from the button clicks in the video grid).
    els.feedHeader.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const actionButton = event.target.closest('[data-feed-action]');
      if (actionButton && actionButton.dataset.feedAction) handleFeedAction(actionButton.dataset.feedAction);
    });

    // Feed grid: cards, quick actions, overflow menus, empty-state buttons.
    els.videoGrid.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const actionElement = event.target.closest('[data-action]');

      if (actionElement && els.videoGrid.contains(actionElement)) {
        const card = actionElement.closest('[data-video-id]');
        const { action } = actionElement.dataset;
        if (action === 'menu-toggle') {
          if (card) toggleCardMenu(card, actionElement);
          return;
        }
        if (!card) return;
        const { videoId } = card.dataset;
        if (action === 'watch-later') {
          toggleWatchLater(videoId);
        } else if (action === 'menu-watch-later') {
          closeAllMenus();
          toggleWatchLater(videoId);
        } else if (action === 'menu-watched') {
          closeAllMenus();
          toggleWatched(videoId);
        } else if (action === 'menu-copy') {
          closeAllMenus();
          copyVideoLink(videoId);
        }
        return;
      }

      const feedAction = event.target.closest('[data-feed-action]');
      if (feedAction) {
        handleFeedAction(feedAction.dataset.feedAction);
        return;
      }

      const card = event.target.closest('[data-video-id]');
      if (card) navigateToWatch(card.dataset.videoId);
    });

    els.videoGrid.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('button, a, [data-menu]')) return;
      const card = target.closest('[data-video-id]');
      if (!card || target !== card) return;
      event.preventDefault();
      navigateToWatch(card.dataset.videoId);
    });

    // Watch page controls.
    els.theaterToggle.addEventListener('click', () => {
      state.theater = !state.theater;
      applyTheaterState();
    });

    els.subscribeButton.addEventListener('click', () => {
      const video = state.view === 'watch' ? findVideo(state.activeVideoId) : null;
      if (video) toggleSubscribed(video.channel);
    });

    els.watchLike.addEventListener('click', () => {
      if (state.activeVideoId) toggleLiked(state.activeVideoId);
    });

    els.watchWatchLater.addEventListener('click', () => {
      if (state.activeVideoId) toggleWatchLater(state.activeVideoId);
    });

    els.watchShare.addEventListener('click', () => {
      if (state.activeVideoId) copyVideoLink(state.activeVideoId);
    });

    els.watchDescToggle.addEventListener('click', () => {
      const collapsed = els.watchSummary.classList.toggle('line-clamp-2');
      const expanded = !collapsed;
      els.watchDescToggle.setAttribute('aria-expanded', String(expanded));
      els.watchDescToggle.textContent = expanded ? 'Show less' : '...more';
    });

    els.autoplayToggle.addEventListener('click', () => {
      state.autoplay = !state.autoplay;
      writeStorage(STORAGE_KEYS.autoplay, state.autoplay ? '1' : '0');
      renderAutoplayToggle();
      showToast(`Autoplay ${state.autoplay ? 'on' : 'off'}`);
    });

    els.upNextList.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const item = event.target.closest('[data-upnext]');
      if (item) navigateToWatch(item.dataset.upnext);
    });

    // Global: close overflow menus when clicking elsewhere.
    document.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-menu]') || event.target.closest('[data-action="menu-toggle"]')) return;
      closeAllMenus();
    });

    // Global: thumbnail fallback chain (error events do not bubble, so capture).
    document.addEventListener('error', (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) return;
      const fallback = image.dataset.fallback;
      if (!fallback) return;
      if (image.dataset.fallbackApplied !== '1') {
        image.dataset.fallbackApplied = '1';
        image.src = fallback;
        return;
      }
      image.classList.add('hidden');
      if (image.parentElement) image.parentElement.classList.add('thumb-fallback');
    }, true);

    // Keyboard shortcuts: "/" focuses search, Escape closes menus / drawer.
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        const hadMenu = Boolean(document.querySelector('[data-menu]:not(.hidden)'));
        closeAllMenus();
        if (state.drawerOpen) {
          closeMobileDrawer();
          return;
        }
        if (hadMenu) return;
        return;
      }

      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      els.searchInput.focus();
      els.searchInput.select();
    });

    // Hash routing + browser back/forward.
    window.addEventListener('hashchange', handleRoute);
    window.addEventListener('popstate', handleRoute);

    // Responsive sidebar behavior across the desktop breakpoint.
    if (typeof window.matchMedia === 'function') {
      const desktopQuery = window.matchMedia('(min-width: 1024px)');
      const onBreakpoint = () => {
        state.drawerOpen = false;
        applySidebarState();
      };
      if (typeof desktopQuery.addEventListener === 'function') desktopQuery.addEventListener('change', onBreakpoint);
      else if (typeof desktopQuery.addListener === 'function') desktopQuery.addListener(onBreakpoint);
    }

    // Keep multiple open tabs in sync (library state only).
    window.addEventListener('storage', (event) => {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      const libraryKeys = [
        STORAGE_KEYS.watchLater,
        STORAGE_KEYS.watched,
        STORAGE_KEYS.liked,
        STORAGE_KEYS.history,
        STORAGE_KEYS.subscribed,
      ];
      if (event.key !== null && !libraryKeys.includes(event.key)) return;
      loadLocalState();
      applySidebarState();
      renderAutoplayToggle();
      if (state.view === 'watch') {
        const video = findVideo(state.activeVideoId);
        if (video) updateWatchActions(video);
        renderSidebar();
        renderHeaderCounts();
      } else {
        renderHome({ animate: false });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function cacheElements() {
    const ids = {
      menuToggle: 'menu-toggle',
      brandLink: 'brand-link',
      searchForm: 'search-form',
      searchInput: 'search-input',
      searchClear: 'search-clear',
      searchKbd: 'search-kbd',
      watchLaterButton: 'watch-later-button',
      watchLaterCount: 'watch-later-count',
      historyButton: 'history-button',
      sidebar: 'sidebar',
      drawerBackdrop: 'drawer-backdrop',
      guideExpanded: 'guide-expanded',
      guideMini: 'guide-mini',
      subscriptionsList: 'subscriptions-list',
      homeView: 'home-view',
      filterBar: 'filter-bar',
      feedHeader: 'feed-header',
      feedTitle: 'feed-title',
      feedSubtitle: 'feed-subtitle',
      feedClear: 'feed-clear',
      videoGrid: 'video-grid',
      watchView: 'watch-view',
      watchLayout: 'watch-layout',
      playerFrame: 'player-frame',
      playerLoading: 'player-loading',
      theaterToggle: 'theater-toggle',
      watchTitle: 'watch-title',
      watchAvatar: 'watch-avatar',
      watchChannel: 'watch-channel',
      subscribeButton: 'subscribe-button',
      watchLike: 'watch-like',
      watchWatchLater: 'watch-watch-later',
      watchShare: 'watch-share',
      watchYoutubeLink: 'watch-youtube-link',
      watchDate: 'watch-date',
      watchCategory: 'watch-category',
      watchSummary: 'watch-summary',
      watchDescToggle: 'watch-desc-toggle',
      upNextList: 'up-next-list',
      autoplayToggle: 'autoplay-toggle',
      toast: 'toast',
      toastMessage: 'toast-message',
    };
    for (const [key, id] of Object.entries(ids)) {
      els[key] = document.getElementById(id);
    }
  }

  function init() {
    cacheElements();
    loadLocalState();
    bindEvents();
    applySidebarState();
    syncSearchUi();
    renderAutoplayToggle();
    renderHeaderCounts();
    renderChips();
    renderSidebar();
    refreshIcons();
    loadVideos();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
