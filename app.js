'use strict';

/**
 * TechTube Phase 2 + Phase C — YouTube-style client for the curated video
 * library and Community Posts.
 *
 * Pure vanilla JavaScript, zero build step. Reads data/videos.json and
 * ./data/posts.json and keeps Watch Later, Liked, History, topic chips,
 * post likes/bookmarks and player preferences in localStorage. Routing is
 * hash based (#watch?v=VIDEO_ID, #shorts?v=VIDEO_ID, #posts).
 */
(() => {
  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  const DATA_URL = 'data/videos.json';
  const POSTS_URL = './data/posts.json';
  const TIME_ZONE = 'Asia/Manila';
  const FALLBACK_CATEGORY = 'Coding Vlogs';
  const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
  const SKELETON_COUNT = 8;
  const POST_SKELETON_COUNT = 3;
  const POST_PREVIEW_LENGTH = 180;
  const SECTIONS = ['home', 'history', 'watchLater', 'liked'];

  const STORAGE_KEYS = Object.freeze({
    watchLater: 'techtube:watchLater',
    watched: 'techtube:watched',
    liked: 'techtube:liked',
    history: 'techtube:history',
    section: 'techtube:section',
    filter: 'techtube:filter',
    collapsed: 'techtube:sidebarCollapsed',
    autoplay: 'techtube:autoplay',
    postLikes: 'techtube:postLikes',
    postSaved: 'techtube:postSaved',
    postVotes: 'techtube:postVotes',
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
  const SHORTS_ACTION_CLASS =
    'group flex flex-col items-center gap-1.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-white/60';

  // ---------------------------------------------------------------------------
  // State & DOM references
  // ---------------------------------------------------------------------------

  const state = {
    videos: [],
    status: 'loading', // 'loading' | 'ready' | 'error'
    errorMessage: '',
    posts: [],
    postsStatus: 'loading', // 'loading' | 'ready' | 'error'
    postsError: '',
    postTopic: 'all',
    expandedPosts: new Set(),
    view: 'home', // 'home' | 'watch' | 'shorts' | 'posts'
    section: 'home', // 'home' | 'history' | 'watchLater' | 'liked'
    filter: 'all',
    channel: null,
    query: '',
    watchLater: new Set(),
    watched: new Set(),
    liked: new Set(),
    postLikes: new Set(),
    postSaved: new Set(),
    postVotes: {},
    history: [],
    activeVideoId: null,
    activeShortId: null,
    theater: false,
    autoplay: true,
    sidebarCollapsed: false,
    drawerOpen: false,
    loadingTimer: null,
    shortsLoadingTimer: null,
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

  function formatPostDate(value) {
    const relative = formatRelativeDate(value);
    if (relative) return relative;
    const raw = typeof value === 'string' ? value.trim() : '';
    return raw || formatManilaDate(value);
  }

  function getUrlHost(value) {
    try {
      return new URL(value).hostname.replace(/^www\./i, '');
    } catch {
      return '';
    }
  }

  function formatLikeCount(count) {
    return count.toLocaleString('en-US');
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

  function getShortsEmbedUrl(video) {
    // Privacy-enhanced vertical Shorts embed, looped over this single Short.
    const id = encodeURIComponent(video.videoId);
    return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&loop=1&playlist=${id}`;
  }

  function getShortYouTubeUrl(video) {
    return `https://www.youtube.com/shorts/${encodeURIComponent(video.videoId)}`;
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

  function readStoredPostIds(key) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((id) => typeof id === 'string' && id.trim().length > 0));
    } catch {
      return new Set();
    }
  }

  function readStoredPostVotes() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.postVotes) || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const votes = {};
      for (const [postId, optionIndex] of Object.entries(parsed)) {
        if (typeof postId !== 'string' || !postId.trim()) continue;
        if (Number.isInteger(optionIndex) && optionIndex >= 0) {
          votes[postId] = optionIndex;
        }
      }
      return votes;
    } catch {
      return {};
    }
  }

  function persistPostVotes() {
    writeStorage(STORAGE_KEYS.postVotes, JSON.stringify(state.postVotes));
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

  function readStoredFilter() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEYS.filter);
      return Object.prototype.hasOwnProperty.call(FILTER_LABELS, raw) ? raw : 'all';
    } catch {
      return 'all';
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

  function persistFilter() {
    writeStorage(STORAGE_KEYS.filter, state.filter);
  }

  function loadLocalState() {
    state.watchLater = readStoredIds(STORAGE_KEYS.watchLater);
    state.watched = readStoredIds(STORAGE_KEYS.watched);
    state.liked = readStoredIds(STORAGE_KEYS.liked);
    state.postLikes = readStoredPostIds(STORAGE_KEYS.postLikes);
    state.postSaved = readStoredPostIds(STORAGE_KEYS.postSaved);
    state.postVotes = readStoredPostVotes();
    state.history = readStoredOrderedIds(STORAGE_KEYS.history);
    state.section = readStoredSection();
    state.filter = readStoredFilter();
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
        type: entry.type === 'short' ? 'short' : 'video',
      });
    }

    return videos;
  }

  async function loadVideos() {
    state.status = 'loading';
    state.errorMessage = '';
    state.videos = [];
    if (state.view === 'home') renderHome({ animate: false });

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

  function normalizePosts(payload) {
    if (!Array.isArray(payload)) throw new Error('Post data is not a list');

    const seen = new Set();
    const posts = [];

    for (const entry of payload) {
      if (!entry || typeof entry !== 'object') continue;
      const rawId = typeof entry.id === 'number' || typeof entry.id === 'string'
        ? String(entry.id).trim()
        : '';
      if (!rawId || seen.has(rawId)) continue;
      seen.add(rawId);

      const rawLikes = Number(entry.initialLikes);
      const pollOptions = Array.isArray(entry.pollOptions)
        ? entry.pollOptions
          .filter((option) => typeof option === 'string' && option.trim())
          .map((option) => option.trim())
        : [];
      posts.push({
        id: rawId,
        author: typeof entry.author === 'string' && entry.author.trim() ? entry.author.trim() : 'TechTube Community',
        channelId: typeof entry.channelId === 'string' ? entry.channelId.trim() : '',
        avatar: isHttpUrl(entry.avatar) ? entry.avatar : '',
        date: typeof entry.date === 'string' ? entry.date.trim() : '',
        title: typeof entry.title === 'string' ? entry.title.trim() : '',
        content: typeof entry.content === 'string' ? entry.content.trim() : '',
        image: isHttpUrl(entry.image) ? entry.image : '',
        pollOptions,
        url: isHttpUrl(entry.url) ? entry.url : '',
        topic: typeof entry.topic === 'string' ? entry.topic.trim() : '',
        initialLikes: Number.isFinite(rawLikes) && rawLikes > 0 ? Math.floor(rawLikes) : 0,
      });
    }

    return posts;
  }

  async function loadPosts() {
    state.postsStatus = 'loading';
    state.postsError = '';
    if (state.view === 'posts') renderPosts({ animate: false });

    try {
      const response = await fetch(POSTS_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
      const payload = await response.json();
      state.posts = normalizePosts(payload);
      state.postsStatus = 'ready';
    } catch (error) {
      state.posts = [];
      state.postsStatus = 'error';
      state.postsError = error instanceof Error ? error.message : 'Unknown error';
    }

    if (state.view === 'posts') {
      renderPosts({ animate: false });
      renderSidebar();
    }
  }

  function findPost(postId) {
    return state.posts.find((post) => post.id === postId) || null;
  }

  // ---------------------------------------------------------------------------
  // Derived video lists
  // ---------------------------------------------------------------------------

  function getShorts() {
    return state.videos.filter((video) => video.type === 'short');
  }

  function getVisibleShorts() {
    return getShorts().filter((video) => {
      if (state.filter === 'all') return true;
      if (state.filter === 'unwatched') return !state.watched.has(video.videoId);
      return video.category === state.filter;
    });
  }

  function getVisibleVideos() {
    const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Main feed/grid only contains standard horizontal videos; Shorts live on
    // their own shelf and in the dedicated 9:16 player.
    const standardVideos = state.videos.filter((video) => video.type !== 'short');

    // A search query searches the whole standard library, YouTube-style.
    if (tokens.length > 0) {
      return standardVideos.filter((video) => {
        const haystack = `${video.title}\n${video.channel}\n${video.category}\n${video.summary}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      });
    }

    if (state.section === 'history') {
      return state.history.map(findVideo).filter((video) => video && video.type !== 'short');
    }
    if (state.section === 'watchLater') {
      return standardVideos.filter((video) => state.watchLater.has(video.videoId));
    }
    if (state.section === 'liked') {
      return standardVideos.filter((video) => state.liked.has(video.videoId));
    }
    if (state.channel) {
      return standardVideos.filter((video) => video.channel === state.channel);
    }

    return standardVideos.filter((video) => {
      if (state.filter === 'all') return true;
      if (state.filter === 'unwatched') return !state.watched.has(video.videoId);
      return video.category === state.filter;
    });
  }

  function getUniquePostTopics() {
    const seen = new Set();
    const topics = [];
    for (const post of state.posts) {
      if (!post.topic) continue;
      const key = post.topic.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      topics.push(post.topic);
    }
    return topics;
  }

  function getVisiblePosts() {
    const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const activeTopic = state.postTopic.toLowerCase();

    return state.posts.filter((post) => {
      if (activeTopic !== 'all' && post.topic.toLowerCase() !== activeTopic) return false;
      if (tokens.length === 0) return true;
      const haystack = `${post.title}\n${post.author}\n${post.topic}\n${post.content}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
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
    const searching = state.query.trim().length > 0;
    const atFeed = state.view === 'home' && !searching && !state.channel;

    // Active guide item: nothing is highlighted while watching a video.
    let activeNav = '';
    let activeTopic = '';
    if (state.view === 'posts') {
      activeNav = 'posts';
    } else if (state.view === 'shorts') {
      activeNav = 'shorts';
    } else if (atFeed) {
      if (state.section !== 'home') activeNav = state.section;
      else if (state.filter === 'all' || state.filter === 'unwatched') activeNav = 'home';
      else activeTopic = state.filter;
    }

    document.querySelectorAll('[data-nav]').forEach((button) => {
      const on = button.dataset.nav === activeNav;
      button.classList.toggle('bg-zinc-800', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });

    document.querySelectorAll('[data-topic]').forEach((button) => {
      const on = button.dataset.topic === activeTopic;
      button.classList.toggle('bg-zinc-800', on);
      button.classList.toggle('text-white', on);
      button.classList.toggle('font-medium', on);
      button.classList.toggle('text-zinc-200', !on);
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
      : 'bg-black/75 text-white opacity-100 hover:bg-black/90 lg:opacity-0 lg:group-hover/card:opacity-100 lg:group-focus-within/card:opacity-100';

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
            <h3 class="line-clamp-2 text-[15px] font-semibold leading-snug text-zinc-50">${title}</h3>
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
              <button type="button" role="menuitem" data-action="menu-watch-later" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 outline-none transition-colors hover:bg-zinc-800 focus:bg-zinc-800">
                <i data-lucide="${saved ? 'bookmark' : 'clock'}" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">${saved ? 'Remove from Watch Later' : 'Save to Watch Later'}</span>
              </button>
              <button type="button" role="menuitem" data-action="menu-watched" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 outline-none transition-colors hover:bg-zinc-800 focus:bg-zinc-800">
                <i data-lucide="${watched ? 'eye-off' : 'eye'}" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">${watched ? 'Mark as Unwatched' : 'Mark as Watched'}</span>
              </button>
              <div class="my-1 border-t border-zinc-800" role="separator"></div>
              <button type="button" role="menuitem" data-action="menu-copy" class="flex h-10 w-full items-center gap-4 px-4 text-left text-sm text-zinc-100 outline-none transition-colors hover:bg-zinc-800 focus:bg-zinc-800">
                <i data-lucide="link" class="h-[18px] w-[18px] shrink-0 text-zinc-300" aria-hidden="true"></i>
                <span class="truncate">Copy Link</span>
              </button>
            </div>
          </div>
        </div>
      </article>`;
  }

  function renderShortCard(short, index, animate) {
    const id = escapeHtml(short.videoId);
    const title = escapeHtml(short.title);
    const channel = escapeHtml(short.channel);
    const animationClass = animate ? ' video-card' : '';
    const animationStyle = animate ? ` style="animation-delay: ${Math.min(index, 9) * 30}ms"` : '';

    return `
      <article
        class="group/short relative aspect-[9/16] rounded-xl overflow-hidden bg-zinc-900 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/70${animationClass}"
        ${animationStyle}
        tabindex="0"
        role="link"
        data-short-id="${id}"
        aria-label="Play Short: ${title} — ${channel}"
      >
        <img
          src="${escapeHtml(short.thumbnail)}"
          alt=""
          loading="lazy"
          decoding="async"
          draggable="false"
          data-fallback="${escapeHtml(getThumbnailFallback(short.thumbnail, short.videoId))}"
          class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover/short:scale-105"
        />
        <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/30 to-transparent" aria-hidden="true"></div>
        <div class="pointer-events-none absolute inset-x-0 bottom-0 z-[1] p-3">
          <h3 class="line-clamp-2 text-sm font-bold leading-snug text-white drop-shadow">${title}</h3>
          <p class="mt-1 truncate text-xs font-medium text-zinc-300">${channel}</p>
        </div>
      </article>`;
  }

  function renderShortsShelf({ animate = true } = {}) {
    if (!els.shortsShelf || !els.shortsGrid) return;
    const searchActive = state.query.trim().length > 0;
    const shorts = getVisibleShorts();
    const show = state.view === 'home'
      && state.status === 'ready'
      && state.section === 'home'
      && !searchActive
      && !state.channel
      && shorts.length > 0;

    els.shortsShelf.classList.toggle('hidden', !show);
    if (!show) {
      els.shortsGrid.replaceChildren();
      return;
    }
    els.shortsGrid.innerHTML = shorts
      .map((short, index) => renderShortCard(short, index, animate))
      .join('');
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
    renderShortsShelf({ animate });
    renderGrid({ animate });
    refreshIcons();
  }

  // ---------------------------------------------------------------------------
  // Rendering: YouTube Community Posts view
  // ---------------------------------------------------------------------------

  function postsEmptyStateHtml({ icon, title, messageHtml, actionLabel = '', action = '' }) {
    return `
      <div class="flex min-h-[40vh] w-full flex-col items-center justify-center rounded-2xl border border-zinc-800/90 bg-[#161616] px-4 py-10 text-center">
        <div class="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-900 text-zinc-400">
          <i data-lucide="${icon}" class="h-7 w-7" aria-hidden="true"></i>
        </div>
        <h2 class="mt-5 text-xl font-bold tracking-tight text-white">${escapeHtml(title)}</h2>
        <p class="mt-2 max-w-md text-sm leading-relaxed text-zinc-400">${messageHtml}</p>
        ${actionLabel ? `
          <button type="button" data-post-action="${action}" class="mt-6 inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
            ${escapeHtml(actionLabel)}
          </button>` : ''}
      </div>`;
  }

  function renderPostTopics() {
    if (!els.postsTopicBar) return;
    const topics = getUniquePostTopics();
    if (state.postTopic !== 'all'
      && !topics.some((topic) => topic.toLowerCase() === state.postTopic.toLowerCase())) {
      state.postTopic = 'all';
    }

    const pills = [{ value: 'all', label: 'All' }].concat(
      topics.map((topic) => ({ value: topic, label: `#${topic}` })),
    );

    els.postsTopicBar.innerHTML = pills.map(({ value, label }) => {
      const active = value === 'all'
        ? state.postTopic === 'all'
        : value.toLowerCase() === state.postTopic.toLowerCase();
      return `
        <button
          type="button"
          data-post-topic="${escapeHtml(value)}"
          aria-pressed="${active}"
          class="shrink-0 rounded-lg px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${(active ? CHIP_ACTIVE : CHIP_INACTIVE).join(' ')}"
        >${escapeHtml(label)}</button>`;
    }).join('');
  }

  function renderPostSkeletons() {
    const skeleton = `
      <div class="animate-pulse rounded-2xl border border-zinc-800/90 bg-[#161616] p-5" aria-hidden="true">
        <div class="flex items-center gap-3">
          <div class="h-10 w-10 shrink-0 rounded-full bg-zinc-800"></div>
          <div class="min-w-0 flex-1 space-y-2">
            <div class="h-3.5 w-1/3 rounded-md bg-zinc-800"></div>
            <div class="h-3 w-1/5 rounded-md bg-zinc-800"></div>
          </div>
        </div>
        <div class="mt-4 space-y-2">
          <div class="h-4 w-4/5 rounded-md bg-zinc-800"></div>
          <div class="h-3.5 w-full rounded-md bg-zinc-800"></div>
          <div class="h-3.5 w-2/3 rounded-md bg-zinc-800"></div>
        </div>
        <div class="mt-4 h-16 w-full rounded-xl bg-zinc-800/80"></div>
      </div>`;
    return skeleton.repeat(POST_SKELETON_COUNT);
  }

  function renderPostActionBar(post) {
    const liked = state.postLikes.has(post.id);
    const saved = state.postSaved.has(post.id);
    const likeCount = post.initialLikes + (liked ? 1 : 0);
    const id = escapeHtml(post.id);
    const likeClass = liked
      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
      : 'bg-zinc-800/80 text-zinc-100 hover:bg-zinc-700';
    const saveClass = saved
      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
      : 'bg-zinc-800/80 text-zinc-100 hover:bg-zinc-700';
    const actionClass = 'inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60';

    return `
      <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-3" data-post-actions>
        <button
          type="button"
          data-post-action="like"
          data-post-id="${id}"
          aria-pressed="${liked}"
          aria-label="${liked ? 'Unlike' : 'Like'} this post, ${likeCount} ${likeCount === 1 ? 'like' : 'likes'}"
          title="${liked ? 'Unlike' : 'Like'}"
          class="${actionClass} ${likeClass}"
        >
          <i data-lucide="thumbs-up" class="h-4 w-4 ${liked ? 'fill-current' : ''}" aria-hidden="true"></i>
          <span>${liked ? 'Liked' : 'Like'}</span>
          <span class="text-xs tabular-nums ${liked ? 'text-zinc-700' : 'text-zinc-400'}" data-post-likes>${formatLikeCount(likeCount)}</span>
        </button>
        <button
          type="button"
          data-post-action="save"
          data-post-id="${id}"
          aria-pressed="${saved}"
          aria-label="${saved ? 'Remove bookmark' : 'Save post'}"
          title="${saved ? 'Remove from saved posts' : 'Save post'}"
          class="${actionClass} ${saveClass}"
        >
          <i data-lucide="bookmark" class="h-4 w-4 ${saved ? 'fill-current' : ''}" aria-hidden="true"></i>
          <span>${saved ? 'Saved' : 'Save'}</span>
        </button>
        <button
          type="button"
          data-post-action="share"
          data-post-id="${id}"
          aria-label="Share this post"
          title="Copy link to this post"
          class="${actionClass} bg-zinc-800/80 text-zinc-100 hover:bg-zinc-700"
        >
          <i data-lucide="share-2" class="h-4 w-4" aria-hidden="true"></i>
          <span>Share</span>
        </button>
      </div>`;
  }

  function getPostVoteIndex(postId) {
    const value = state.postVotes[postId];
    return Number.isInteger(value) ? value : -1;
  }

  function renderPostImage(post) {
    if (!post.image) return '';
    return `
      <div class="mt-3 overflow-hidden rounded-xl border border-zinc-800/80 bg-black" data-post-image-wrap>
        <img
          src="${escapeHtml(post.image)}"
          alt="Attached image from ${escapeHtml(post.author)}"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          class="max-h-96 w-full rounded-xl object-cover"
          data-post-image
        />
      </div>`;
  }

  function renderPostPoll(post) {
    const options = Array.isArray(post.pollOptions) ? post.pollOptions : [];
    if (options.length === 0) return '';
    const id = escapeHtml(post.id);
    const selected = getPostVoteIndex(post.id);
    const hasVoted = selected >= 0 && selected < options.length;
    const optionsHtml = options.map((option, index) => {
      const isSelected = index === selected;
      const optionClass = isSelected
        ? 'border-white/60 bg-white/10 text-white'
        : 'border-zinc-700/80 bg-zinc-900/60 text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800/80';
      return `
        <button
          type="button"
          data-post-action="vote"
          data-post-id="${id}"
          data-poll-index="${index}"
          aria-pressed="${isSelected}"
          aria-label="${escapeHtml(option)}${isSelected ? ', your vote' : ''}"
          class="group relative flex w-full items-center justify-between gap-3 overflow-hidden rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${optionClass}"
        >
          <span class="absolute inset-y-0 left-0 bg-white/15 transition-[width] duration-300 ease-out" style="width: ${isSelected ? '100%' : '0%'}" aria-hidden="true"></span>
          <span class="relative z-10 min-w-0 flex-1 break-words font-medium">${escapeHtml(option)}</span>
          <span class="relative z-10 flex shrink-0 items-center gap-1 text-xs font-semibold text-white">
            ${isSelected ? '<i data-lucide="check" class="h-4 w-4" aria-hidden="true"></i><span>Your vote</span>' : ''}
          </span>
        </button>`;
    }).join('');

    return `
      <div class="mt-3 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3" data-post-poll="${id}">
        <div class="mb-2 flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">Poll</span>
          <span class="text-[11px] text-zinc-500">${hasVoted ? 'Vote saved' : 'Choose one'}</span>
        </div>
        <div class="flex flex-col gap-2" role="group" aria-label="Poll options">
          ${optionsHtml}
        </div>
      </div>`;
  }

  function renderPostCard(post, index, animate) {
    const id = escapeHtml(post.id);
    const author = escapeHtml(post.author);
    const topic = escapeHtml(post.topic);
    const title = escapeHtml(post.title);
    const content = escapeHtml(post.content);
    const expanded = state.expandedPosts.has(post.id);
    const isLong = post.content.length > POST_PREVIEW_LENGTH
      || post.content.split('\n').length > 3;
    const dateLabel = formatPostDate(post.date);
    const fullDate = formatManilaDate(post.date) || post.date;
    const parsedDate = new Date(post.date);
    const dateTimeAttr = post.date && !Number.isNaN(parsedDate.getTime())
      ? ` datetime="${escapeHtml(post.date)}"`
      : '';
    const animationClass = animate ? ' video-card' : '';
    const animationStyle = animate ? ` style="animation-delay: ${Math.min(index, 9) * 30}ms"` : '';
    const host = getUrlHost(post.url);
    const attachmentLabel = 'View original post on YouTube';
    const avatar = post.avatar
      ? `<img src="${escapeHtml(post.avatar)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="absolute inset-0 h-full w-full object-cover" data-post-avatar />`
      : '';

    return `
      <article class="rounded-2xl border border-zinc-800/90 bg-[#161616] p-5${animationClass}"${animationStyle} data-post-id="${id}">
        <header class="flex items-start gap-3">
          <span class="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold ${getAvatarClasses(post.author)}" aria-hidden="true">
            ${escapeHtml(getInitial(post.author))}${avatar}
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="truncate text-sm font-bold text-zinc-50">${author}</span>
              ${dateLabel ? `<time${dateTimeAttr}${fullDate ? ` title="${escapeHtml(fullDate)}"` : ''} class="text-xs text-zinc-400">${escapeHtml(dateLabel)}</time>` : ''}
              ${topic ? `<span class="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-300">#${topic}</span>` : ''}
            </div>
          </div>
        </header>

        <div class="mt-3">
          ${title ? `<h2 class="text-[15px] font-bold leading-snug text-white">${title}</h2>` : ''}
          ${post.content ? `<p class="${title ? 'mt-1.5' : ''} whitespace-pre-line text-sm leading-relaxed text-zinc-300 ${isLong && !expanded ? 'line-clamp-3' : ''}" data-post-content>${content}</p>` : ''}
          ${isLong ? `
          <button
            type="button"
            data-post-action="toggle-content"
            data-post-id="${id}"
            aria-expanded="${expanded}"
            class="mt-1.5 inline-flex items-center rounded text-sm font-medium text-zinc-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >${expanded ? 'Show less' : 'Read more'}</button>` : ''}
        </div>

        ${renderPostImage(post)}
        ${renderPostPoll(post)}

        ${post.url ? `
        <a
          href="${escapeHtml(post.url)}"
          target="_blank"
          rel="noopener noreferrer"
          class="group mt-3 flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 transition-colors hover:bg-zinc-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
          aria-label="${escapeHtml(attachmentLabel)}${host ? ` on ${escapeHtml(host)}` : ''} (opens in a new tab)"
        >
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-zinc-200" aria-hidden="true">
            <i data-lucide="link-2" class="h-5 w-5"></i>
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[11px] font-medium uppercase tracking-wide text-zinc-500">${escapeHtml(host || 'YouTube')}</span>
            <span class="block truncate text-sm font-medium text-zinc-100">${escapeHtml(attachmentLabel)}</span>
          </span>
          <i data-lucide="external-link" class="h-4 w-4 shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-200" aria-hidden="true"></i>
        </a>` : ''}

        ${renderPostActionBar(post)}
      </article>`;
  }

  function renderPosts({ animate = true } = {}) {
    if (!els.postsView || !els.postsList) return;
    renderPostTopics();

    if (state.postsStatus === 'loading') {
      els.postsList.setAttribute('aria-busy', 'true');
      if (els.postsSubtitle) els.postsSubtitle.textContent = 'Loading posts…';
      els.postsList.innerHTML = renderPostSkeletons();
      refreshIcons();
      return;
    }

    els.postsList.setAttribute('aria-busy', 'false');

    if (state.postsStatus === 'error') {
      if (els.postsSubtitle) els.postsSubtitle.textContent = "Couldn't load posts";
      els.postsList.innerHTML = postsEmptyStateHtml({
        icon: 'wifi-off',
        title: "Couldn't load community posts",
        messageHtml: `Posts could not be loaded from <code class="rounded bg-zinc-800 px-1.5 py-0.5 text-[12px] text-zinc-200">data/posts.json</code>. Check your connection and try again.${state.postsError ? `<span class="mt-3 block text-xs text-zinc-600">${escapeHtml(state.postsError)}</span>` : ''}`,
        actionLabel: 'Try again',
        action: 'retry',
      });
      refreshIcons();
      return;
    }

    if (state.posts.length === 0) {
      if (els.postsSubtitle) els.postsSubtitle.textContent = 'No posts yet';
      els.postsList.innerHTML = postsEmptyStateHtml({
        icon: 'newspaper',
        title: 'No community posts yet',
        messageHtml: 'New posts from the TechTube community will show up here as soon as they are published. Check back soon!',
      });
      refreshIcons();
      return;
    }

    const visible = getVisiblePosts();
    const total = state.posts.length;
    const filtering = state.query.trim().length > 0 || state.postTopic !== 'all';
    const countLabel = `${visible.length} ${visible.length === 1 ? 'post' : 'posts'}${filtering && visible.length !== total ? ` of ${total}` : ''}`;
    if (els.postsSubtitle) els.postsSubtitle.textContent = countLabel;

    if (visible.length === 0) {
      const query = state.query.trim();
      els.postsList.innerHTML = postsEmptyStateHtml({
        icon: 'search-x',
        title: 'No posts found',
        messageHtml: query
          ? `Nothing matched <span class="font-medium text-zinc-200">“${escapeHtml(query)}”</span>${state.postTopic !== 'all' ? ` in <span class="font-medium text-zinc-200">#${escapeHtml(state.postTopic)}</span>` : ''}. Try a different title, author, topic, or keyword.`
          : `No posts tagged <span class="font-medium text-zinc-200">#${escapeHtml(state.postTopic)}</span> yet. Try another topic.`,
        actionLabel: 'Clear filters',
        action: 'clear-post-filters',
      });
      refreshIcons();
      return;
    }

    els.postsList.innerHTML = visible
      .map((post, index) => renderPostCard(post, index, animate))
      .join('');
    refreshIcons();
  }

  function refreshPostCardActions(postId) {
    const post = findPost(postId);
    if (!post || !els.postsList) return;
    let card = null;
    els.postsList.querySelectorAll('article[data-post-id]').forEach((element) => {
      if (element.dataset.postId === postId) card = element;
    });
    if (!card) return;
    const actions = card.querySelector('[data-post-actions]');
    if (!actions) return;

    const active = document.activeElement;
    const focusAction = active instanceof Element && card.contains(active)
      ? active.getAttribute('data-post-action')
      : '';
    actions.outerHTML = renderPostActionBar(post);
    refreshIcons();
    if (focusAction) {
      const replacement = card.querySelector(`[data-post-action="${focusAction}"]`);
      if (replacement) replacement.focus({ preventScroll: true });
    }
  }

  function togglePostLike(postId) {
    if (!findPost(postId)) return;
    if (state.postLikes.has(postId)) state.postLikes.delete(postId);
    else state.postLikes.add(postId);
    persistIds(STORAGE_KEYS.postLikes, state.postLikes);
    refreshPostCardActions(postId);
  }

  function togglePostSave(postId) {
    if (!findPost(postId)) return;
    const saved = !state.postSaved.has(postId);
    if (saved) state.postSaved.add(postId);
    else state.postSaved.delete(postId);
    persistIds(STORAGE_KEYS.postSaved, state.postSaved);
    refreshPostCardActions(postId);
    showToast(saved ? 'Saved to bookmarks' : 'Removed from bookmarks');
  }

  function togglePostContent(card, button, postId) {
    if (!card) return;
    const content = card.querySelector('[data-post-content]');
    if (!content) return;
    const expanded = !state.expandedPosts.has(postId);
    if (expanded) state.expandedPosts.add(postId);
    else state.expandedPosts.delete(postId);
    content.classList.toggle('line-clamp-3', !expanded);
    button.textContent = expanded ? 'Show less' : 'Read more';
    button.setAttribute('aria-expanded', String(expanded));
  }

  function refreshPostPoll(postId, focusIndex = -1) {
    const post = findPost(postId);
    if (!post || !els.postsList) return;
    let card = null;
    els.postsList.querySelectorAll('article[data-post-id]').forEach((element) => {
      if (element.dataset.postId === postId) card = element;
    });
    if (!card) return;
    const poll = card.querySelector('[data-post-poll]');
    if (!poll) return;
    poll.outerHTML = renderPostPoll(post);
    refreshIcons();
    if (Number.isInteger(focusIndex) && focusIndex >= 0) {
      const replacement = card.querySelector(
        `[data-post-poll] [data-poll-index="${focusIndex}"]`,
      );
      if (replacement) replacement.focus({ preventScroll: true });
    }
  }

  function voteOnPostPoll(postId, optionIndex) {
    const post = findPost(postId);
    if (!post || !Array.isArray(post.pollOptions)) return;
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= post.pollOptions.length) {
      return;
    }
    if (state.postVotes[postId] === optionIndex) return;
    state.postVotes[postId] = optionIndex;
    persistPostVotes();
    refreshPostPoll(postId, optionIndex);
    showToast('Vote saved');
  }

  async function sharePost(postId) {
    const post = findPost(postId);
    if (!post) return;
    if (!post.url) {
      showToast('No link available for this post');
      return;
    }
    const ok = await copyText(post.url);
    showToast(ok ? 'Link copied to clipboard' : 'Could not copy link');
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
    els.watchChannel.title = `View videos from ${video.channel}`;
    els.watchChannel.setAttribute('aria-label', `View videos from ${video.channel}`);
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
  // Rendering: dedicated 9:16 Shorts player, actions & navigation
  // ---------------------------------------------------------------------------

  function showShortsLoading() {
    setVisible(els.shortsLoading, true, 'flex');
    if (state.shortsLoadingTimer) window.clearTimeout(state.shortsLoadingTimer);
    state.shortsLoadingTimer = window.setTimeout(hideShortsLoading, 6000);
  }

  function hideShortsLoading() {
    if (state.shortsLoadingTimer) {
      window.clearTimeout(state.shortsLoadingTimer);
      state.shortsLoadingTimer = null;
    }
    setVisible(els.shortsLoading, false, 'flex');
  }

  function destroyShortsPlayer() {
    hideShortsLoading();
    els.shortsPlayerFrame.querySelectorAll('iframe').forEach((iframe) => {
      iframe.src = 'about:blank';
      iframe.remove();
    });
    els.shortsPlayerFrame.replaceChildren();
  }

  function mountShortsPlayer(short) {
    destroyShortsPlayer();

    const iframe = document.createElement('iframe');
    iframe.src = getShortsEmbedUrl(short);
    iframe.title = short.title;
    iframe.className = 'absolute inset-0 h-full w-full border-0';
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen');
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.dataset.videoId = short.videoId;

    showShortsLoading();
    iframe.addEventListener('load', () => {
      if (els.shortsPlayerFrame.contains(iframe)) hideShortsLoading();
    }, { once: true });
    els.shortsPlayerFrame.appendChild(iframe);
  }

  function shortsActionInner({ icon, label, active = false, fill = false, iconClass = '' }) {
    return `
      <span class="flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-colors ${active ? 'bg-white text-zinc-950' : 'bg-zinc-800/90 text-white group-hover:bg-zinc-700'}">
        <i data-lucide="${icon}" class="h-5 w-5 ${fill ? 'fill-current' : ''} ${iconClass}" aria-hidden="true"></i>
      </span>
      <span class="text-xs font-medium ${active ? 'text-white' : 'text-zinc-300'}">${label}</span>`;
  }

  function updateShortsActions(short) {
    if (!short) return;
    const liked = state.liked.has(short.videoId);
    const saved = state.watchLater.has(short.videoId);

    els.shortsLike.className = SHORTS_ACTION_CLASS;
    els.shortsLike.setAttribute('aria-pressed', String(liked));
    els.shortsLike.setAttribute('aria-label', liked ? 'Liked — remove from Liked videos' : 'Like this Short');
    els.shortsLike.title = liked ? 'Remove from Liked videos' : 'Like';
    els.shortsLike.innerHTML = shortsActionInner({
      icon: 'thumbs-up',
      label: liked ? 'Liked' : 'Like',
      active: liked,
      fill: liked,
    });

    els.shortsWatchLater.className = SHORTS_ACTION_CLASS;
    els.shortsWatchLater.setAttribute('aria-pressed', String(saved));
    els.shortsWatchLater.setAttribute('aria-label', saved ? 'Remove from Watch Later' : 'Save to Watch Later');
    els.shortsWatchLater.title = saved ? 'Remove from Watch Later' : 'Watch Later';
    els.shortsWatchLater.innerHTML = shortsActionInner({
      icon: saved ? 'check' : 'clock',
      label: saved ? 'Saved' : 'Watch Later',
      active: saved,
      fill: saved,
    });

    els.shortsShare.className = SHORTS_ACTION_CLASS;
    els.shortsShare.setAttribute('aria-label', 'Share this Short');
    els.shortsShare.title = 'Copy link to this Short';
    els.shortsShare.innerHTML = shortsActionInner({ icon: 'share-2', label: 'Share' });

    els.shortsYoutubeLink.className = SHORTS_ACTION_CLASS;
    els.shortsYoutubeLink.href = getShortYouTubeUrl(short);
    els.shortsYoutubeLink.setAttribute('aria-label', `Open “${short.title}” on YouTube (opens in a new tab)`);
    els.shortsYoutubeLink.title = 'Open on YouTube';
    els.shortsYoutubeLink.innerHTML = shortsActionInner({
      icon: 'youtube',
      label: 'YouTube',
      iconClass: 'text-red-500',
    });

    refreshIcons();
  }

  function updateShortsNav(short) {
    const shorts = getShorts();
    const count = shorts.length;
    const index = short ? shorts.findIndex((item) => item.videoId === short.videoId) : -1;
    els.shortsCounter.textContent = count > 0 ? `${Math.max(0, index) + 1} / ${count}` : '';
    const single = count <= 1;
    els.shortsPrev.disabled = single;
    els.shortsNext.disabled = single;
    els.shortsPrev.title = single ? 'No other Shorts yet' : 'Previous Short (↑)';
    els.shortsNext.title = single ? 'No other Shorts yet' : 'Next Short (↓)';
  }

  function stepShort(direction) {
    const shorts = getShorts();
    if (shorts.length <= 1) return;
    const currentIndex = shorts.findIndex((item) => item.videoId === state.activeShortId);
    const nextIndex = (currentIndex + direction + shorts.length) % shorts.length;
    navigateToShorts(shorts[nextIndex].videoId);
  }

  function showShorts(short) {
    const alreadyPlaying = state.view === 'shorts'
      && state.activeShortId === short.videoId
      && Boolean(els.shortsPlayerFrame.querySelector('iframe'));
    if (state.drawerOpen) {
      state.drawerOpen = false;
      applySidebarState();
    }
    if (alreadyPlaying) return;

    state.view = 'shorts';
    state.activeVideoId = null;
    state.activeShortId = short.videoId;
    closeAllMenus();

    // Stop the Watch page player and any previous Short before mounting.
    destroyPlayer();
    destroyShortsPlayer();

    els.homeView.classList.add('hidden');
    els.watchView.classList.add('hidden');
    els.postsView.classList.add('hidden');
    els.shortsView.classList.remove('hidden');
    setVisible(els.shortsStage, true, 'flex');
    setVisible(els.shortsEmpty, false, 'flex');
    document.title = `${short.title} - Shorts - TechTube`;

    mountShortsPlayer(short);
    updateShortsActions(short);
    updateShortsNav(short);
    renderSidebar();
    renderHeaderCounts();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showShortsEmpty() {
    state.view = 'shorts';
    state.activeVideoId = null;
    state.activeShortId = null;
    closeAllMenus();
    if (state.drawerOpen) {
      state.drawerOpen = false;
      applySidebarState();
    }

    destroyPlayer();
    destroyShortsPlayer();

    els.homeView.classList.add('hidden');
    els.watchView.classList.add('hidden');
    els.postsView.classList.add('hidden');
    els.shortsView.classList.remove('hidden');
    setVisible(els.shortsStage, false, 'flex');
    setVisible(els.shortsEmpty, true, 'flex');
    els.shortsCounter.textContent = '';
    document.title = 'Shorts - TechTube';

    renderSidebar();
    renderHeaderCounts();
    window.scrollTo({ top: 0, behavior: 'auto' });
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

  function getShortsShareUrl(videoId) {
    const url = new URL(window.location.href);
    url.hash = `shorts?v=${videoId}`;
    return url.toString();
  }

  async function copyVideoLink(videoId) {
    const ok = await copyText(getShareUrl(videoId));
    showToast(ok ? 'Link copied to clipboard' : 'Could not copy link');
  }

  async function copyShortLink(videoId) {
    const ok = await copyText(getShortsShareUrl(videoId));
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
    } else if (state.view === 'shorts') {
      const short = findVideo(state.activeShortId);
      if (short) updateShortsActions(short);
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

  // ---------------------------------------------------------------------------
  // Routing & navigation (#watch?v=VIDEO_ID <-> feed)
  // ---------------------------------------------------------------------------

  function parseRoute() {
    const hash = window.location.hash || '';
    if (hash === '#posts' || hash.startsWith('#posts?')) return { view: 'posts' };
    const watchMatch = /^#watch\?(?:.*&)?v=([A-Za-z0-9_-]{11})(?:&.*)?$/.exec(hash);
    if (watchMatch) return { view: 'watch', videoId: watchMatch[1] };
    const shortsMatch = /^#shorts(?:\?(?:.*&)?v=([A-Za-z0-9_-]{11})(?:&.*)?)?$/.exec(hash);
    if (shortsMatch) return { view: 'shorts', videoId: shortsMatch[1] || null };
    return { view: 'home' };
  }

  function showWatch(video) {
    const alreadyPlaying = state.view === 'watch'
      && state.activeVideoId === video.videoId
      && Boolean(els.playerFrame.querySelector('iframe'));
    if (alreadyPlaying) return;

    // Leaving Shorts stops the vertical player immediately.
    destroyShortsPlayer();

    state.view = 'watch';
    state.activeVideoId = video.videoId;
    state.activeShortId = null;
    closeAllMenus();
    if (state.drawerOpen) {
      state.drawerOpen = false;
      applySidebarState();
    }

    els.homeView.classList.add('hidden');
    els.shortsView.classList.add('hidden');
    els.postsView.classList.add('hidden');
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
    state.activeShortId = null;
    state.drawerOpen = false;

    // Leaving the Watch page or Shorts stops playback immediately.
    destroyPlayer();
    destroyShortsPlayer();
    closeAllMenus();

    els.watchView.classList.add('hidden');
    els.shortsView.classList.add('hidden');
    els.postsView.classList.add('hidden');
    els.homeView.classList.remove('hidden');
    document.title = 'TechTube';

    applySidebarState();
    renderHome({ animate: true });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function showPosts() {
    const switched = state.view !== 'posts';
    state.view = 'posts';
    state.activeVideoId = null;
    state.activeShortId = null;
    state.drawerOpen = false;

    // Leaving Watch or Shorts stops playback immediately.
    destroyPlayer();
    destroyShortsPlayer();
    closeAllMenus();

    els.homeView.classList.add('hidden');
    els.watchView.classList.add('hidden');
    els.shortsView.classList.add('hidden');
    els.postsView.classList.remove('hidden');
    document.title = 'Community Posts - TechTube';

    applySidebarState();
    renderPosts({ animate: switched });
    renderSidebar();
    renderHeaderCounts();
    if (switched) window.scrollTo({ top: 0, behavior: 'auto' });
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

  function navigateToShorts(videoId) {
    const shorts = getShorts();
    const target = shorts.length === 0
      ? '#shorts'
      : `#shorts?v=${(shorts.find((short) => short.videoId === videoId) || shorts[0]).videoId}`;
    const url = `${window.location.pathname}${window.location.search}${target}`;
    if (window.location.hash === target) {
      handleRoute();
      return;
    }
    window.history.pushState(null, '', url);
    handleRoute();
  }

  function navigateToPosts() {
    const target = '#posts';
    if (window.location.hash === target) {
      handleRoute();
      return;
    }
    window.history.pushState(null, '', `${window.location.pathname}${window.location.search}${target}`);
    handleRoute();
  }

  function navigateHome() {
    if (window.location.hash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    showHome();
  }

  function handleRoute() {
    const route = parseRoute();
    if (route.view === 'posts') {
      showPosts();
      return;
    }
    if (state.status === 'loading') return;
    if (route.view === 'watch') {
      const video = findVideo(route.videoId);
      if (video) {
        showWatch(video);
        return;
      }
    } else if (route.view === 'shorts') {
      const shorts = getShorts();
      if (shorts.length === 0) {
        showShortsEmpty();
        return;
      }
      const short = (route.videoId && shorts.find((item) => item.videoId === route.videoId)) || shorts[0];
      if (route.videoId !== short.videoId) {
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}#shorts?v=${short.videoId}`,
        );
      }
      showShorts(short);
      return;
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
    persistFilter();
    if (state.view !== 'home') {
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
    if (section === 'shorts') {
      navigateToShorts();
      return;
    }
    if (section === 'posts') {
      state.postTopic = 'all';
      clearSearchInput();
      navigateToPosts();
      return;
    }
    if (!SECTIONS.includes(section)) return;
    state.section = section;
    state.channel = null;
    state.filter = 'all';
    clearSearchInput();
    persistSection();
    persistFilter();
    if (state.view !== 'home') {
      navigateHome();
      return;
    }
    closeMobileDrawer();
    renderHome({ animate: true });
    scrollToTopSmooth();
  }

  function selectTopic(topic) {
    if (!Object.prototype.hasOwnProperty.call(FILTER_LABELS, topic)) return;
    if (topic === 'all' || topic === 'unwatched') return;
    state.section = 'home';
    state.channel = null;
    state.filter = topic;
    clearSearchInput();
    persistSection();
    persistFilter();
    if (state.view !== 'home') {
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
    persistFilter();
    if (state.view !== 'home') {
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
    persistFilter();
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
        if (state.view !== 'home') navigateHome();
        else renderHome({ animate: false });
        break;
      case 'clear-filters':
        state.filter = 'all';
        state.channel = null;
        state.section = 'home';
        persistSection();
        persistFilter();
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
      if (state.view === 'posts') {
        renderPosts({ animate: false });
        return;
      }
      if (state.view !== 'home') {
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
        if (state.view === 'posts') renderPosts({ animate: false });
        else if (state.view === 'home') renderHome({ animate: false });
      } else {
        els.searchInput.blur();
      }
    });

    els.searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      state.query = els.searchInput.value;
      syncSearchUi();
      if (state.view === 'posts') {
        renderPosts({ animate: false });
      } else if (state.view !== 'home') {
        navigateHome();
      } else {
        renderHome({ animate: false });
      }
      els.searchInput.blur();
    });

    els.searchClear.addEventListener('click', () => {
      clearSearchInput();
      if (state.view === 'posts') {
        renderPosts({ animate: false });
        els.searchInput.focus();
      } else if (state.view !== 'home') {
        navigateHome();
      } else {
        renderHome({ animate: false });
        els.searchInput.focus();
      }
    });

    // Sidebar navigation + topic filters.
    els.sidebar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const navButton = event.target.closest('[data-nav]');
      if (navButton) {
        handleNav(navButton.dataset.nav);
        return;
      }
      const topicButton = event.target.closest('[data-topic]');
      if (topicButton) selectTopic(topicButton.dataset.topic);
    });

    // Community Posts: topic pills, like/save/share, Read more, retry/clear.
    els.postsTopicBar.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const pill = event.target.closest('[data-post-topic]');
      if (!pill) return;
      state.postTopic = pill.dataset.postTopic || 'all';
      renderPosts({ animate: false });
    });

    els.postsList.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const actionElement = event.target.closest('[data-post-action]');
      if (!actionElement) return;
      const { postAction } = actionElement.dataset;

      if (postAction === 'retry') {
        loadPosts();
        return;
      }
      if (postAction === 'clear-post-filters') {
        state.postTopic = 'all';
        clearSearchInput();
        renderPosts({ animate: false });
        return;
      }

      const card = actionElement.closest('article[data-post-id]');
      const postId = actionElement.dataset.postId || (card ? card.dataset.postId : '');
      if (!postId) return;

      if (postAction === 'like') togglePostLike(postId);
      else if (postAction === 'save') togglePostSave(postId);
      else if (postAction === 'share') sharePost(postId);
      else if (postAction === 'vote') {
        const pollIndex = Number.parseInt(actionElement.dataset.pollIndex ?? '', 10);
        voteOnPostPoll(postId, pollIndex);
      } else if (postAction === 'toggle-content') togglePostContent(card, actionElement, postId);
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

    // Home Shorts shelf: open a Short in the dedicated vertical player.
    els.shortsShelf.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const card = event.target.closest('[data-short-id]');
      if (card) navigateToShorts(card.dataset.shortId);
    });

    els.shortsShelf.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const card = target.closest('[data-short-id]');
      if (!card || target !== card) return;
      event.preventDefault();
      navigateToShorts(card.dataset.shortId);
    });

    // Dedicated Shorts player actions + up/down navigation.
    els.shortsLike.addEventListener('click', () => {
      if (state.activeShortId) toggleLiked(state.activeShortId);
    });

    els.shortsWatchLater.addEventListener('click', () => {
      if (state.activeShortId) toggleWatchLater(state.activeShortId);
    });

    els.shortsShare.addEventListener('click', () => {
      if (state.activeShortId) copyShortLink(state.activeShortId);
    });

    els.shortsPrev.addEventListener('click', () => stepShort(-1));
    els.shortsNext.addEventListener('click', () => stepShort(1));
    els.shortsEmptyHome.addEventListener('click', goToHomeSection);

    // Watch page controls.
    els.theaterToggle.addEventListener('click', () => {
      state.theater = !state.theater;
      applyTheaterState();
    });

    els.watchChannel.addEventListener('click', () => {
      const video = state.view === 'watch' ? findVideo(state.activeVideoId) : null;
      if (video) selectChannel(video.channel);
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
      if (image.hasAttribute('data-post-avatar')) {
        // Reveal the initial-based fallback behind a broken creator avatar.
        image.remove();
        return;
      }
      if (image.hasAttribute('data-post-image')) {
        const wrap = image.closest('[data-post-image-wrap]');
        if (wrap) wrap.remove();
        else image.remove();
        return;
      }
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

    // Keyboard shortcuts: Shorts ↑/↓, "/" focuses search, Escape closes menus / drawer.
    document.addEventListener('keydown', (event) => {
      if (state.view === 'shorts' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        stepShort(event.key === 'ArrowUp' ? -1 : 1);
        return;
      }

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
        STORAGE_KEYS.filter,
        STORAGE_KEYS.postLikes,
        STORAGE_KEYS.postSaved,
        STORAGE_KEYS.postVotes,
      ];
      if (event.key !== null && !libraryKeys.includes(event.key)) return;
      loadLocalState();
      applySidebarState();
      renderAutoplayToggle();
      if (state.view === 'posts') {
        renderPosts({ animate: false });
        renderSidebar();
        renderHeaderCounts();
      } else if (state.view === 'watch') {
        const video = findVideo(state.activeVideoId);
        if (video) updateWatchActions(video);
        renderSidebar();
        renderHeaderCounts();
      } else if (state.view === 'shorts') {
        const short = findVideo(state.activeShortId);
        if (short) updateShortsActions(short);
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
      homeView: 'home-view',
      filterBar: 'filter-bar',
      feedHeader: 'feed-header',
      feedTitle: 'feed-title',
      feedSubtitle: 'feed-subtitle',
      feedClear: 'feed-clear',
      videoGrid: 'video-grid',
      shortsShelf: 'shorts-shelf',
      shortsGrid: 'shorts-grid',
      watchView: 'watch-view',
      postsView: 'posts-view',
      postsSubtitle: 'posts-subtitle',
      postsTopicBar: 'posts-topic-bar',
      postsList: 'posts-list',
      shortsView: 'shorts-view',
      shortsStage: 'shorts-stage',
      shortsPlayerFrame: 'shorts-player-frame',
      shortsLoading: 'shorts-loading',
      shortsCounter: 'shorts-counter',
      shortsEmpty: 'shorts-empty',
      shortsEmptyHome: 'shorts-empty-home',
      shortsLike: 'shorts-like',
      shortsWatchLater: 'shorts-watch-later',
      shortsShare: 'shorts-share',
      shortsYoutubeLink: 'shorts-youtube-link',
      shortsPrev: 'shorts-prev',
      shortsNext: 'shorts-next',
      watchLayout: 'watch-layout',
      playerFrame: 'player-frame',
      playerLoading: 'player-loading',
      theaterToggle: 'theater-toggle',
      watchTitle: 'watch-title',
      watchAvatar: 'watch-avatar',
      watchChannel: 'watch-channel',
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
    handleRoute();
    loadVideos();
    loadPosts();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
