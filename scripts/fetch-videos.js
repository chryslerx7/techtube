#!/usr/bin/env node
'use strict';

/**
 * TechTube Phase 1 — zero-backend YouTube RSS + Search curator.
 *
 * Fetches public YouTube Atom feeds and YouTube search results (no API key),
 * discovers videos, Shorts, and channels in the TechTube niche, classifies
 * new videos, enforces an Asia/Manila daily cap, writes data/videos.json,
 * updates data/posts.json from channel /posts tabs, and regenerates README.md.
 * Uses only Node.js 24 built-ins: no dependencies, API keys, or backend.
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_FILE = path.join(ROOT_DIR, 'data', 'videos.json');
const POSTS_FILE = path.join(ROOT_DIR, 'data', 'posts.json');
const README_FILE = path.join(ROOT_DIR, 'README.md');

const TIME_ZONE = 'Asia/Manila';
const DAILY_CAP = 10;
const MAX_NEW_PER_RUN = 3;
const MAX_NEW_PER_TYPE_PER_RUN = 2;
const POSTS_PER_RUN = 3;
const POSTS_CHANNELS_PER_RUN = 3;
const SEARCH_QUERIES_PER_RUN = 3;
const SEARCH_URL_SP = 'CAI%253D';
const FETCH_TIMEOUT_MS = 20_000;
const MAX_FETCH_ATTEMPTS = 2;
const SUMMARY_MAX_LENGTH = 260;
const YOUTUBE_POSTS_HEADERS = Object.freeze({
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
});

/**
 * Dynamic discovery queries. A rotating slice is fetched from YouTube search
 * on each run (no API key) to find new videos, Shorts, and channels in the
 * TechTube niche.
 */
const SEARCH_QUERIES = Object.freeze([
  'hackathon vlog',
  'a day in the life of a CS student',
  'a day in the life of an IT student',
  'a day in the life of a software engineer',
  'coding vlog project build',
  'computer science student Philippines vlog',
]);

/**
 * Curated channels, focused on CS/IT student life, hackathons, and coding
 * journeys. IDs were verified against each channel's public YouTube RSS feed.
 */
const CHANNELS = Object.freeze([
  { name: 'Sajjaad Khader', id: 'UC7zZ2-Q_oxbUaoMVL0z51wg' },
  { name: 'ForrestKnight', id: 'UC2WHjPDvbE6O328n17ZGcfg' },
  { name: 'Tina Huang', id: 'UC2UXDak6o7rBm23k3Vv5dww' },
  { name: 'Joma Tech', id: 'UCV0qA-eDDICsRR9rPcnG7tw' },
  { name: 'PIRATE KING', id: 'UCjHNoM9djdk-_xkAUOEowZA' },
  { name: 'Kuya Dev', id: 'UC3khUmB7mxpkrF1GjKjpa7A' },
  { name: 'Fireship', id: 'UCsBjURrPoezykLs9EqgamOA' },
  { name: 'Theo - t3.gg', id: 'UCbRP3c757lWg9M-U7TyEkXA' },
  { name: 'Web Dev Simplified', id: 'UCFbNIlppjAuEX4znoulh0Cw' },
  { name: 'NetworkChuck', id: 'UC9x0AN7BWHpCDHSm9NiJFJQ' },
  { name: 'Kevin Powell', id: 'UCJZv4d5rbIKd4QHMPkcABCw' },
  { name: 'Ben Awad', id: 'UC-8QAzbLcRglXeN_MY9blyw' },
  { name: 'Tech With Tim', id: 'UC4JX40jDee_tINbkjycV4Sg' },
  { name: 'Code with Ania Kubów', id: 'UC5DNytAJ6_FISueUfzZCVsw' },
  { name: 'Major League Hacking', id: 'UCBYaqTVeO-oQW2AlmZVj-Fg' },
  { name: 'CodeWithHarry', id: 'UCeVMnSShP_Iviwkknt83cww' },
  { name: 'Traversy Media', id: 'UC29ju8bIPH5as8OGnQzwJyA' },
  { name: 'Hitesh Choudhary', id: 'UCXgGY0wkgOzynnHvSEVmE3A' },
  { name: 'CS Dojo', id: 'UCxX9wt5FWQUAAz4UrysqK9A' },
]);

const CATEGORIES = Object.freeze([
  'Hackathons',
  'CS / IT Student Life',
  'Day in the Life',
  'Coding Vlogs',
  'Project Builds',
]);

// When two categories score identically, the earlier one wins.
const TIE_PRIORITY = [
  'Hackathons',
  'Day in the Life',
  'CS / IT Student Life',
  'Project Builds',
  'Coding Vlogs',
];

/**
 * Keyword rules per category. Each rule is [RegExp, weight]. Matches in the
 * title are weighted 4x matches in the description. A category needs at least
 * MIN_CLASSIFICATION_SCORE points; otherwise the video falls back to
 * "Coding Vlogs".
 */
const MIN_CLASSIFICATION_SCORE = 4;

const PROJECT_NOUNS =
  'apps?|apis?|games?|websites?|sites?|bots?|clones?|projects?|tools?|dashboards?|extensions?|saas|programs?|compilers?|browsers?|servers?|databases?|engines?|languages?';

// "I made a game" / "making a website" counts as a project; "I made a film"
// or "I made a video about..." does not.
const PROJECT_MAKE_PATTERN = new RegExp(
  String.raw`\b(?:make|making|made)\s+(?:a|an|my|our|this)\s+(?:[\w.+-]+\s+){0,2}(?:${PROJECT_NOUNS})\b`,
  'i',
);

const CATEGORY_RULES = {
  Hackathons: [
    [/\bhackathons?\b/i, 16],
    [/\b(?:hack(?:ing)?\s+(?:week|weekend|event|competition|challenge)|hack[- ]day)\b/i, 10],
    [/\b(?:mlh|major league hacking|devpost|treehacks|calhacks|hack the north|pennapps|hackmit|lahacks|nwhacks|hackprinceton|yohacks)\b/i, 14],
    [/\b(?:demo day|pitch day|hacker fair)\b/i, 4],
  ],
  'CS / IT Student Life': [
    [/\b(?:computer science|cs|it|software engineering|computer engineering|information technology)\s+(?:student|major|degree|program|class(?:es)?|course(?:s)?|exam(?:s)?|curriculum|freshman|sophomore)\b/i, 6],
    [/\b(?:student life|college life|school life|campus life|cs student|college student|university student|student vlog)\b/i, 8],
    [/\b(?:college|university|campus|semester|freshman|sophomore|undergrad|undergraduate|bachelors|bachelor'?s|masters|master'?s|dorm)\b/i, 6],
    [/\b(?:exam week|finals week|midterms?|study with me|study routine|studying for|study motivation|homework|assignments?|lectures?)\b/i, 4],
    [/\b(?:internship|intern|new grad|entry[- ]level|placements?|data structures|algorithms|dsa|gpa|scholarship)\b/i, 2],
    [/\b(?:leetcode|neetcode)\s+(?:problems?|questions?|grind|challenge|daily|prep|practice|streak|interviews?|journey|solutions?|hard|medium|easy)\b/i, 4],
    [/\b(?:grind(?:ing)?|practice|practicing|solve|solving|doing|did|100 days of)\s+(?:leetcode|neetcode)\b/i, 4],
    [/\b(?:bootcamp|cs50|self[- ]taught)\b/i, 3],
    [/\b(?:student|students|studying|study|college|university|school|degree|class|exam|professor)\b/i, 2],
  ],
  'Day in the Life': [
    [/\bday in (?:the|my|a) life\b/i, 12],
    [/\b(?:week|morning|night|evening) in (?:the|my|a) life\b/i, 10],
    [/\blife (?:as|of) (?:a |an )?(?:software engineer|software developer|developer|programmer|coder|cs student|computer science student|tech worker|intern|data scientist)\b/i, 8],
    [/\b(?:spend (?:the|a) day|what i (?:do|eat|wear|carry) (?:in a day|all day|at work)|come to work with me|day at (?:work|google|meta|microsoft|amazon|apple|netflix|a startup|the office|my job))\b/i, 8],
    [/\b(?:morning|night|daily) routine\b/i, 6],
    [/\b(?:typical|realistic) day\b/i, 6],
    [/\b(?:24 hours|a day) (?:as|with|in (?:the life|my life))\b/i, 5],
  ],
  'Coding Vlogs': [
    [/\b(?:coding|code|programming|developer|software engineer)\s+(?:vlog|journey|diary|chat|talk|tips|advice|roadmap|career)\b/i, 8],
    [/\b(?:learn(?:ing|ed|s)? (?:to )?cod(?:e|ing)|coding journey|my journey|self[- ]taught|how i learned|roadmap|beginner'?s? guide|career advice|tech career|day in (?:tech|coding))\b/i, 5],
    [/\b(?:vlog|programming|coding|code|developer|devs?|software engineer|software developer|programmer|coder|javascript|typescript|python|rust|react|css|html|node(?:\.js)?|ai|machine learning|apis?|computer|tech)\b/i, 1],
    [/\b(?:journey|roadmap|career|learn(?:ing)?|beginner|beginners|tips|advice|guide|mistakes|habits?|review|explained|opinion|why|what|how|best|worst|future|jobs?|interview|salary|productivity|setup)\b/i, 1],
  ],
  'Project Builds': [
    [/\b(?:i|we) (?:just |finally |also )?(?:built|build|coded|code|created|create|designed|developed|launched|shipped)\b/i, 6],
    [/\b(?:i'?ve|we'?ve)\s+(?:just |finally )?(?:built|coded|created|designed|developed|launched|shipped)\b/i, 6],
    [PROJECT_MAKE_PATTERN, 6],
    [/\b(?:build|building|code|coding|creating)\s+(?:a|an|my|this|your|our)\b/i, 2],
    [/\b(?:tutorial|project build)\b/i, 3],
    [/\b(?:from scratch|full[- ]stack|step[- ]by[- ]step|side project|built in|built with|built using)\b/i, 2],
    [/\b(?:projects?|portfolio|websites?|web app|mobile app|saas|discord bot|chrome extension|games?)\b/i, 1],
  ],
};

function toGlobalRegex(regex) {
  return new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
}

const COMPILED_RULES = Object.freeze(
  Object.fromEntries(
    Object.entries(CATEGORY_RULES).map(([category, rules]) => [
      category,
      rules.map(([regex, weight]) => [toGlobalRegex(regex), weight]),
    ]),
  ),
);

// ---------------------------------------------------------------------------
// XML / Atom parsing
// ---------------------------------------------------------------------------

const XML_NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
});

function decodeXmlEntities(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const codePoint = Number.parseInt(hex, 16);
      return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    })
    .replace(/&#(\d+);/g, (match, decimal) => {
      const codePoint = Number.parseInt(decimal, 10);
      return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (match, name) => {
      return XML_NAMED_ENTITIES[name.toLowerCase()] ?? match;
    });
}

function extractXmlTag(block, tagName) {
  const escapedName = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(
    new RegExp(`<${escapedName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedName}>`, 'i'),
  );
  return match ? decodeXmlEntities(match[1]).trim() : '';
}

function extractAlternateLink(entry) {
  const linkTags = entry.match(/<link\b[^>]*\/?>/gi) || [];
  for (const tag of linkTags) {
    const relMatch = tag.match(/\brel\s*=\s*["']([^"']+)["']/i);
    if (!relMatch || relMatch[1].toLowerCase() !== 'alternate') {
      continue;
    }
    const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch) {
      return decodeXmlEntities(hrefMatch[1]).trim();
    }
  }
  return '';
}

function normalizeWhitespace(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitle(rawTitle, fallback = 'Untitled video') {
  const title = normalizeWhitespace(
    decodeXmlEntities(rawTitle).replace(/<[^>]*>/g, ' '),
  ).replace(/\s+([,.;:!?])/g, '$1');
  return title || fallback;
}

/**
 * Parse a YouTube Atom feed into lightweight raw items.
 * @param {string} xml Raw XML response body.
 * @param {string} channelName Curated display name for the channel.
 */
function parseAtomFeed(xml, channelName = '', channelId = '') {
  if (typeof xml !== 'string' || !xml.trim()) {
    return [];
  }

  const items = [];
  const entryPattern = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;
  let entryMatch;

  while ((entryMatch = entryPattern.exec(xml)) !== null) {
    const entry = entryMatch[1];
    const videoId = extractXmlTag(entry, 'yt:videoId');
    const title = cleanTitle(extractXmlTag(entry, 'title'));
    const publishedAt = extractXmlTag(entry, 'published');
    const channel = channelName || extractXmlTag(entry, 'name') || 'YouTube';
    const summary = extractXmlTag(entry, 'summary');
    const description = extractXmlTag(entry, 'media:description') || summary;
    const alternateLink = extractAlternateLink(entry);
    const isShort =
      /\/shorts\//i.test(alternateLink) ||
      /#shorts\b/i.test(title) ||
      /#shorts\b/i.test(description) ||
      /#shorts\b/i.test(summary);

    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      continue;
    }
    if (!title || title === 'Untitled video') {
      continue;
    }
    if (!publishedAt || Number.isNaN(Date.parse(publishedAt))) {
      continue;
    }

    const item = {
      videoId,
      title,
      channel,
      publishedAt,
      description,
      type: isShort ? 'short' : 'video',
    };
    if (typeof channelId === 'string' && channelId.trim()) {
      item.channelId = channelId.trim();
    }
    items.push(item);
  }

  return items;
}

// ---------------------------------------------------------------------------
// Summary cleaning
// ---------------------------------------------------------------------------

const URL_PATTERN =
  /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|dev|gg|org|net|io|ai|co|app|me|tv|link|ly|to|xyz|edu|gov|uk|ph|so|sh|tech|site|online|store|cloud|info|biz|us|ca|de|fr|in|it|jp|au|nl|eu)(?:[/?#][^\s<>"']*)?/gi;

const BOILERPLATE_LINE_PATTERNS = [
  /^(?:want more\b.*|my (?:socials|links|newsletter|gear|setup)\b.*)$/i,
  /^(?:resources?|links?|timestamps?|chapters?|table of contents|sponsors?|socials?|follow me|connect with me|music|cast|credits?|gear|equipment|description)[:!.]?$/i,
  /^(?:thank(?:s| you) (?:to|so much to|for watching)|sponsored by|this video is sponsored|brought to you by)\b/i,
  /^(?:s\/o|shout ?out|special thanks|edited by|thumbnail by|music by|intro by|animation by|voiced by|hosted by|produced by)\b/i,
  /^\d{1,2}:\d{2}(?::\d{2})?\s*[-–—|:]?\s*/,
];

function containsUrl(text) {
  URL_PATTERN.lastIndex = 0;
  return URL_PATTERN.test(text);
}

function decodeHtmlEntities(value) {
  return decodeXmlEntities(value);
}

function truncateAtWord(text, maxLength) {
  if (text.length <= maxLength) {
    return text;
  }
  const limit = Math.max(1, maxLength - 1);
  const slice = text.slice(0, limit);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > limit * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:.\-–—]+$/u, '')}…`;
}

function ensureTerminalPunctuation(text) {
  if (!text) {
    return text;
  }
  return /[.!?…]["'”’)\]]*$/u.test(text) ? text : `${text}.`;
}

function splitIntoSentences(text) {
  const abbreviations = [];
  const protectedText = text.replace(
    /\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No)\./gi,
    (match) => {
      abbreviations.push(match);
      return `\u0001${abbreviations.length - 1}\u0001`;
    },
  );

  const sentences = [];
  const sentencePattern = /[\s\S]+?(?:[.!?…]+["'”’)\]]*(?=\s|$)|$)/g;
  let match;
  while ((match = sentencePattern.exec(protectedText)) !== null) {
    let sentence = match[0].trim();
    if (!sentence) {
      continue;
    }
    sentence = sentence.replace(/\u0001(\d+)\u0001/g, (_, index) => abbreviations[Number(index)]);
    sentences.push(sentence);
  }
  return sentences;
}

/**
 * Turn a raw media:description into a clean one-to-two sentence snippet.
 * Lines that contain URLs (sponsor/promo/social blocks) are dropped, along
 * with hashtags, HTML, timestamps, and boilerplate headings.
 */
function cleanSummary(rawDescription, fallbackTitle = '') {
  let text = decodeHtmlEntities(String(rawDescription ?? ''));
  text = text
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\s*li(?:\s[^>]*)?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');

  const keptLines = [];
  for (const rawLine of text.split(/\r?\n+/)) {
    // Drop affiliate/sponsor/social lines outright instead of keeping a
    // fragment such as "Try CodeRabbit for free while it's in open beta:".
    if (containsUrl(rawLine)) {
      continue;
    }

    let line = rawLine
      .replace(/#[\p{L}\p{N}_]+/gu, ' ')
      .replace(/^\s*(?:[-*•·]\s*)+/u, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .trim();

    if (!line || /^[\p{P}\p{S}\s]+$/u.test(line)) {
      continue;
    }
    if (BOILERPLATE_LINE_PATTERNS.some((pattern) => pattern.test(line))) {
      continue;
    }

    line = line.replace(/[:;,–—-]+$/u, '');
    if (!line) {
      continue;
    }
    if (!/[.!?…]["'”’)\]]*$/u.test(line)) {
      line += '.';
    }
    keptLines.push(line);
  }

  const combined = keptLines.join(' ').replace(/\s+/g, ' ').trim();
  let summary = '';

  if (combined) {
    const sentences = splitIntoSentences(combined);
    if (sentences.length > 0) {
      const first = sentences[0];
      const second = sentences[1];
      if (second && `${first} ${second}`.length <= SUMMARY_MAX_LENGTH) {
        summary = `${first} ${second}`;
      } else {
        summary = first;
      }
      summary = truncateAtWord(summary, SUMMARY_MAX_LENGTH);
    }
  }

  if (!summary) {
    const fallback = normalizeWhitespace(
      decodeHtmlEntities(String(fallbackTitle ?? ''))
        .replace(/<[^>]*>/g, ' ')
        .replace(/#[\p{L}\p{N}_]+/gu, ' '),
    ).replace(/\s+([,.;:!?])/g, '$1');
    summary = fallback || 'No description provided.';
  }

  summary = ensureTerminalPunctuation(summary.replace(/\s+/g, ' ').trim());
  return truncateAtWord(summary, SUMMARY_MAX_LENGTH);
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

function scoreText(text, rules) {
  let score = 0;
  // Each keyword rule contributes at most once per field so long, keyword-rich
  // descriptions cannot drown out the signal from the title.
  for (const [regex, weight] of rules) {
    if (text.match(regex)) {
      score += weight;
    }
  }
  return score;
}

// Film/trailer descriptions often end with a long cast and crew block. Those
// credits ("University Student", "Master ...") are not about the video's
// topic, so classification ignores everything from a credit heading onward.
const CREDIT_SECTION_START =
  /^\s*(?:cast|credits|starring|crew|full credits|written (?:&|and) directed|directed by|produced by|written by|producers?|executive producers?|production (?:manager|assistant))\b/i;

function stripCreditSections(description) {
  const lines = String(description ?? '').split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    if (CREDIT_SECTION_START.test(line)) {
      break;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * Score a video against every category.
 * @returns {Record<string, number>}
 */
function scoreVideoCategories(title, description = '') {
  const safeTitle = String(title ?? '');
  const safeDescription = stripCreditSections(String(description ?? ''));
  const scores = {};
  for (const category of CATEGORIES) {
    const rules = COMPILED_RULES[category];
    scores[category] = scoreText(safeTitle, rules) * 4 + scoreText(safeDescription, rules);
  }
  return scores;
}

/**
 * Classify a video into one of the five TechTube categories based on its
 * title and description keywords.
 */
function classifyVideo(title, description = '') {
  const scores = scoreVideoCategories(title, description);
  let bestCategory = null;
  let bestScore = 0;

  for (const category of TIE_PRIORITY) {
    if (scores[category] > bestScore) {
      bestScore = scores[category];
      bestCategory = category;
    }
  }

  if (!bestCategory || bestScore < MIN_CLASSIFICATION_SCORE) {
    return 'Coding Vlogs';
  }
  return bestCategory;
}

// ---------------------------------------------------------------------------
// Video URLs and construction
// ---------------------------------------------------------------------------

function createThumbnailUrl(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function createVideoUrl(videoId) {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

function buildVideo(item, addedAt) {
  const video = {
    videoId: item.videoId,
    title: cleanTitle(item.title),
    channel: item.channel,
    publishedAt: item.publishedAt,
    thumbnail: createThumbnailUrl(item.videoId),
    url: createVideoUrl(item.videoId),
    summary: cleanSummary(item.description, item.title),
    category: classifyVideo(item.title, item.description),
    type: item.type === 'short' ? 'short' : 'video',
    addedAt,
  };
  if (typeof item.channelId === 'string' && item.channelId.trim()) {
    video.channelId = item.channelId.trim();
  }
  return video;
}

// ---------------------------------------------------------------------------
// Asia/Manila date helpers
// ---------------------------------------------------------------------------

const manilaDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const manilaDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partsToDate(parts) {
  const values = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = part.value;
    }
  }
  return `${values.year}-${values.month}-${values.day}`;
}

function toValidDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Return YYYY-MM-DD in Asia/Manila, or null for an invalid date. */
function getManilaDate(value) {
  const date = toValidDate(value);
  return date ? partsToDate(manilaDateFormatter.formatToParts(date)) : null;
}

/** Return YYYY-MM-DD HH:mm in Asia/Manila, or "Unknown" for an invalid date. */
function formatManilaDateTime(value) {
  const date = toValidDate(value);
  if (!date) {
    return 'Unknown';
  }
  const parts = Object.fromEntries(
    manilaDateTimeFormatter
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function feedUrlFor(channelId) {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
}

/**
 * Fetch and parse one channel's public RSS feed, retrying once on failure.
 */
async function fetchChannelFeed(channel, { fetchImpl = globalThis.fetch, attempts = MAX_FETCH_ATTEMPTS } = {}) {
  const url = feedUrlFor(channel.id);
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1',
          'User-Agent': 'TechTubeRSSBot/1.0 (Node.js 24; public YouTube RSS curator)',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const xml = await response.text();
      const items = parseAtomFeed(xml, channel.name, channel.id);
      if (items.length === 0) {
        throw new Error('feed contained no usable video entries');
      }
      return items;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(500 * attempt);
      }
    }
  }

  throw new Error(`Failed to fetch ${channel.name} (${channel.id}): ${lastError?.message || 'unknown error'}`);
}

async function fetchAllFeeds(channels = CHANNELS, options = {}) {
  const results = await Promise.allSettled(channels.map((channel) => fetchChannelFeed(channel, options)));
  const items = [];
  const failures = [];

  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      items.push(...result.value);
    } else {
      failures.push({ channel: channels[index], error: result.reason });
    }
  });

  return { items, failures };
}

// ---------------------------------------------------------------------------
// Dynamic discovery via YouTube search (zero API key)
// ---------------------------------------------------------------------------

function searchUrlFor(query) {
  const normalized = String(query ?? '').trim();
  if (!normalized) {
    throw new Error('Missing YouTube search query');
  }
  return `https://youtube.com/results?search_query=${encodeURIComponent(normalized)}&sp=${SEARCH_URL_SP}`;
}

function isValidChannelId(value) {
  return typeof value === 'string' && /^UC[A-Za-z0-9_-]+$/.test(value.trim());
}

function findBrowseChannelId(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 10) {
    return '';
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findBrowseChannelId(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  const browseId = node.browseEndpoint?.browseId;
  if (isValidChannelId(browseId)) {
    return browseId.trim();
  }
  for (const value of Object.values(node)) {
    const found = findBrowseChannelId(value, depth + 1);
    if (found) return found;
  }
  return '';
}

function isShortVideoRenderer(renderer) {
  const url = renderer?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url
    || renderer?.commandMetadata?.webCommandMetadata?.url
    || renderer?.canonicalBaseUrl
    || renderer?.url;
  if (typeof url === 'string' && /\/shorts\//i.test(url)) {
    return true;
  }
  const overlays = renderer?.thumbnailOverlays;
  if (Array.isArray(overlays)) {
    for (const overlay of overlays) {
      const style = overlay?.thumbnailOverlayTimeStatusRenderer?.style;
      if (typeof style === 'string' && style.toUpperCase() === 'SHORTS') {
        return true;
      }
    }
  }
  return false;
}

function extractSearchSnippet(renderer) {
  const parts = [];
  if (Array.isArray(renderer?.detailedMetadataSnippets)) {
    for (const snippet of renderer.detailedMetadataSnippets) {
      const text = normalizeWhitespace(extractText(snippet?.snippetText || snippet));
      if (text) parts.push(text);
    }
  }
  if (parts.length === 0 && renderer?.descriptionSnippet) {
    const text = normalizeWhitespace(extractText(renderer.descriptionSnippet));
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

function approximatePublishedAt(publishedText, now) {
  const base = toValidDate(now) || new Date();
  const ageMs = relativeAgeMs(publishedText);
  if (!Number.isFinite(ageMs)) {
    return base.toISOString();
  }
  return new Date(base.getTime() - ageMs).toISOString();
}

function finalizeSearchItem({
  videoId,
  title,
  channel,
  channelId,
  description,
  publishedAt,
  type,
  query,
}) {
  return {
    videoId,
    title,
    channel,
    channelId,
    thumbnail: createThumbnailUrl(videoId),
    url: createVideoUrl(videoId),
    summary: cleanSummary(description, title),
    description,
    category: classifyVideo(title, description),
    publishedAt,
    type,
    query,
  };
}

function mapSearchVideoRenderer(renderer, now, query) {
  if (!renderer || typeof renderer !== 'object') {
    return null;
  }
  const videoId = typeof renderer.videoId === 'string' ? renderer.videoId.trim() : '';
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return null;
  }
  const title = cleanTitle(extractText(renderer.title));
  if (!title || title === 'Untitled video') {
    return null;
  }
  const channel = normalizeWhitespace(
    extractText(renderer.ownerText)
      || extractText(renderer.longBylineText)
      || extractText(renderer.shortBylineText)
      || 'YouTube',
  );
  const channelId =
    findBrowseChannelId(renderer.ownerText)
    || findBrowseChannelId(renderer.longBylineText)
    || findBrowseChannelId(renderer.shortBylineText);
  const publishedTimeText = extractText(renderer.publishedTimeText);
  const description = extractSearchSnippet(renderer);
  const isShort = isShortVideoRenderer(renderer);

  return finalizeSearchItem({
    videoId,
    title,
    channel,
    channelId,
    description,
    publishedAt: approximatePublishedAt(publishedTimeText, now),
    type: isShort ? 'short' : 'video',
    query,
  });
}

function mapSearchReelItemRenderer(renderer, now, query) {
  if (!renderer || typeof renderer !== 'object') {
    return null;
  }
  const videoId = String(
    renderer.videoId
      || renderer.navigationEndpoint?.reelWatchEndpoint?.videoId
      || '',
  ).trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return null;
  }
  const titleText = extractText(renderer.headline) || extractText(renderer.title);
  const title = cleanTitle(titleText);
  if (!title || title === 'Untitled video') {
    return null;
  }
  const channel = normalizeWhitespace(
    extractText(renderer.ownerText)
      || extractText(renderer.longBylineText)
      || extractText(renderer.shortBylineText)
      || 'YouTube Shorts',
  );
  const channelId =
    findBrowseChannelId(renderer.ownerText)
    || findBrowseChannelId(renderer.longBylineText)
    || findBrowseChannelId(renderer.shortBylineText);

  return finalizeSearchItem({
    videoId,
    title,
    channel,
    channelId,
    description: extractSearchSnippet(renderer),
    publishedAt: approximatePublishedAt(
      extractText(renderer.publishedTimeText) || extractText(renderer.viewCountText),
      now,
    ),
    type: 'short',
    query,
  });
}

function mapSearchShortsLockup(lockup, now, query) {
  if (!lockup || typeof lockup !== 'object') {
    return null;
  }
  const command = lockup.onTap?.innertubeCommand;
  const shortUrl = command?.commandMetadata?.webCommandMetadata?.url;
  let videoId = String(command?.reelWatchEndpoint?.videoId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) && typeof shortUrl === 'string') {
    const match = /\/shorts\/([A-Za-z0-9_-]{11})/.exec(shortUrl);
    if (match) videoId = match[1];
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    const match = /shorts-shelf-item-([A-Za-z0-9_-]{11})/.exec(String(lockup.entityId || ''));
    if (match) videoId = match[1];
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return null;
  }
  const rawTitle =
    extractText(lockup.overlayMetadata?.primaryText)
    || extractText(lockup.title)
    || '';
  const title = cleanTitle(rawTitle);
  if (!title || title === 'Untitled video') {
    return null;
  }

  return finalizeSearchItem({
    videoId,
    title,
    channel: 'YouTube Shorts',
    channelId: '',
    description: '',
    publishedAt: approximatePublishedAt(lockup.accessibilityText || '', now),
    type: 'short',
    query,
  });
}

function collectSearchRenderers(node, results, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 80) {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectSearchRenderers(item, results, depth + 1);
    }
    return;
  }
  if (node.videoRenderer && typeof node.videoRenderer === 'object') {
    results.videoRenderers.push(node.videoRenderer);
  }
  if (node.reelItemRenderer && typeof node.reelItemRenderer === 'object') {
    results.reelItemRenderers.push(node.reelItemRenderer);
  }
  if (node.shortsLockupViewModel && typeof node.shortsLockupViewModel === 'object') {
    results.shortsLockups.push(node.shortsLockupViewModel);
  }
  if (node.channelRenderer && typeof node.channelRenderer === 'object') {
    results.channelRenderers.push(node.channelRenderer);
  }
  for (const value of Object.values(node)) {
    collectSearchRenderers(value, results, depth + 1);
  }
}

function normalizeSearchOptions(options) {
  if (options instanceof Date) {
    return { now: options, query: '' };
  }
  if (typeof options === 'string') {
    return { now: new Date(), query: options };
  }
  const safe = options && typeof options === 'object' ? options : {};
  return {
    now: safe.now instanceof Date || typeof safe.now === 'string' || typeof safe.now === 'number'
      ? toValidDate(safe.now) || new Date()
      : new Date(),
    query: typeof safe.query === 'string' ? safe.query : '',
  };
}

function parseSearchResults(input, options = {}) {
  const data = typeof input === 'string' ? extractYtInitialData(input) : input;
  if (!data || typeof data !== 'object') {
    return [];
  }
  const { now, query } = normalizeSearchOptions(options);
  const renderers = {
    videoRenderers: [],
    reelItemRenderers: [],
    shortsLockups: [],
    channelRenderers: [],
  };
  collectSearchRenderers(data, renderers);

  const items = [];
  const seenIds = new Set();
  const pushItem = (item) => {
    if (!item || seenIds.has(item.videoId)) return;
    seenIds.add(item.videoId);
    items.push(item);
  };

  for (const renderer of renderers.videoRenderers) {
    pushItem(mapSearchVideoRenderer(renderer, now, query));
  }
  for (const renderer of renderers.reelItemRenderers) {
    pushItem(mapSearchReelItemRenderer(renderer, now, query));
  }
  for (const lockup of renderers.shortsLockups) {
    pushItem(mapSearchShortsLockup(lockup, now, query));
  }
  return items;
}

function parseSearchChannels(input) {
  const data = typeof input === 'string' ? extractYtInitialData(input) : input;
  if (!data || typeof data !== 'object') {
    return [];
  }
  const renderers = {
    videoRenderers: [],
    reelItemRenderers: [],
    shortsLockups: [],
    channelRenderers: [],
  };
  collectSearchRenderers(data, renderers);
  const channels = [];
  const seen = new Set();
  for (const renderer of renderers.channelRenderers) {
    const id = typeof renderer.channelId === 'string' ? renderer.channelId.trim() : '';
    if (!isValidChannelId(id) || seen.has(id)) continue;
    seen.add(id);
    const name = normalizeWhitespace(
      extractText(renderer.title) || extractText(renderer.ownerText) || 'YouTube',
    );
    channels.push({ name, id });
  }
  return channels;
}

async function fetchSearchQuery(
  query,
  { fetchImpl = globalThis.fetch, attempts = MAX_FETCH_ATTEMPTS, now = new Date() } = {},
) {
  const url = searchUrlFor(query);
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: { ...YOUTUBE_POSTS_HEADERS },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const html = await response.text();
      const data = extractYtInitialData(html);
      if (!data) {
        throw new Error('page did not contain ytInitialData');
      }
      const items = parseSearchResults(data, { now, query });
      if (items.length === 0) {
        throw new Error('search results contained no usable video entries');
      }
      return items;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(500 * attempt);
      }
    }
  }

  throw new Error(`Failed to search YouTube for "${query}": ${lastError?.message || 'unknown error'}`);
}

async function fetchAllSearchQueries(queries = SEARCH_QUERIES, options = {}) {
  const list = Array.isArray(queries) ? queries : [];
  const results = await Promise.allSettled(
    list.map((query) => fetchSearchQuery(query, options)),
  );
  const items = [];
  const failures = [];
  const seen = new Set();

  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      for (const item of result.value) {
        if (seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        items.push(item);
      }
    } else {
      failures.push({ query: list[index], error: result.reason });
    }
  });

  items.sort((a, b) => {
    const dateDiff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    if (dateDiff !== 0) return dateDiff;
    return a.videoId.localeCompare(b.videoId);
  });

  return { items, failures };
}

function selectSearchQueries(queries = SEARCH_QUERIES, now = new Date()) {
  const list = Array.isArray(queries)
    ? queries.filter((query) => typeof query === 'string' && query.trim())
    : [];
  if (list.length === 0) {
    return [];
  }
  const base = toValidDate(now) || new Date();
  const slot = Math.floor(base.getTime() / (3 * 60 * 60 * 1000));
  const count = Math.min(list.length, SEARCH_QUERIES_PER_RUN);
  const start = ((slot % list.length) + list.length) % list.length;
  const selected = [];
  for (let index = 0; index < count; index += 1) {
    selected.push(list[(start + index) % list.length]);
  }
  return selected;
}

// ---------------------------------------------------------------------------
// Community posts (YouTube channel /posts tabs)
// ---------------------------------------------------------------------------

function postsUrlFor(channelId) {
  const id = String(channelId ?? '').trim();
  if (!id) {
    throw new Error('Missing YouTube channel id');
  }
  if (id.startsWith('/')) {
    return `https://youtube.com${id.replace(/\/+$/u, '')}/posts`;
  }
  if (id.startsWith('@')) {
    return `https://youtube.com/${id.replace(/\/+$/u, '')}/posts`;
  }
  return `https://youtube.com/channel/${encodeURIComponent(id)}/posts`;
}

function normalizePostText(value) {
  return decodeHtmlEntities(String(value ?? ''))
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractText(node) {
  if (node === null || node === undefined) {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('');
  }
  if (typeof node === 'object') {
    if (typeof node.simpleText === 'string') {
      return node.simpleText;
    }
    if (Array.isArray(node.runs)) {
      return node.runs
        .map((run) => (run && typeof run.text === 'string' ? run.text : ''))
        .join('');
    }
    if (typeof node.text === 'string') {
      return node.text;
    }
    if (typeof node.content === 'string') {
      return node.content;
    }
  }
  return '';
}

function normalizeYouTubeMediaUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return '';
  }
  const url = raw.startsWith('//') ? `https:${raw}` : raw;
  return /^https?:\/\//i.test(url) ? url : '';
}

function extractThumbnailUrl(node) {
  let thumbnails = [];
  if (Array.isArray(node?.thumbnails)) {
    thumbnails = node.thumbnails;
  } else if (Array.isArray(node?.image?.thumbnails)) {
    thumbnails = node.image.thumbnails;
  }

  let bestUrl = '';
  let bestArea = -1;
  thumbnails.forEach((thumbnail, index) => {
    if (!thumbnail || typeof thumbnail !== 'object') {
      return;
    }
    const url = normalizeYouTubeMediaUrl(thumbnail.url);
    if (!url) {
      return;
    }
    const width = Number(thumbnail.width) || 0;
    const height = Number(thumbnail.height) || 0;
    const area = width > 0 && height > 0 ? width * height : index;
    if (area >= bestArea) {
      bestArea = area;
      bestUrl = url;
    }
  });
  return bestUrl;
}

function findFirstRendererByKey(node, key, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 10) {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFirstRendererByKey(item, key, depth + 1);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (Object.prototype.hasOwnProperty.call(node, key)) {
    const value = node[key];
    if (value && typeof value === 'object') {
      return value;
    }
  }
  for (const value of Object.values(node)) {
    const found = findFirstRendererByKey(value, key, depth + 1);
    if (found) {
      return found;
    }
  }
  return null;
}

function extractAttachedImageUrl(attachment) {
  if (!attachment || typeof attachment !== 'object') {
    return '';
  }
  const imageRenderer = findFirstRendererByKey(attachment, 'backstageImageRenderer');
  if (!imageRenderer) {
    return '';
  }
  return extractThumbnailUrl(imageRenderer.image || imageRenderer);
}

function extractPollOptions(attachment) {
  if (!attachment || typeof attachment !== 'object') {
    return [];
  }
  const pollRenderer = findFirstRendererByKey(attachment, 'pollRenderer');
  if (!pollRenderer || !Array.isArray(pollRenderer.choices)) {
    return [];
  }
  return pollRenderer.choices
    .map((choice) => normalizePostText(extractText(choice?.text)))
    .filter(Boolean);
}

function parseCompactCount(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  }
  let text = extractText(value).trim();
  if (!text && value && typeof value === 'object') {
    text = String(value.accessibility?.accessibilityData?.label ?? '').trim();
  }
  const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KMB])?/i);
  if (!match) {
    return 0;
  }
  const amount = Number.parseFloat(match[1]);
  const multiplier = { K: 1_000, M: 1_000_000, B: 1_000_000_000 }[
    String(match[2] || '').toUpperCase()
  ] || 1;
  const count = amount * multiplier;
  return Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
}

function extractBalancedJsonObject(text, start) {
  if (text[start] !== '{') {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return null;
}

function extractYtInitialData(html) {
  if (typeof html !== 'string' || !html.trim()) {
    return null;
  }
  const patterns = [
    /var\s+ytInitialData\s*=\s*/g,
    /window\s*\[\s*["']ytInitialData["']\s*\]\s*=\s*/g,
    /\bytInitialData\s*=\s*/g,
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(html)) !== null) {
      const objectStart = html.indexOf('{', match.index + match[0].length);
      if (objectStart === -1) {
        continue;
      }
      const jsonText = extractBalancedJsonObject(html, objectStart);
      if (!jsonText) {
        continue;
      }
      try {
        return JSON.parse(jsonText);
      } catch {
        // Try the next ytInitialData assignment in the page.
      }
    }
  }
  return null;
}

function collectBackstagePostRenderers(node, results = []) {
  if (!node || typeof node !== 'object') {
    return results;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectBackstagePostRenderers(item, results);
    }
    return results;
  }
  if (node.backstagePostRenderer && typeof node.backstagePostRenderer === 'object') {
    results.push(node.backstagePostRenderer);
  }
  for (const value of Object.values(node)) {
    collectBackstagePostRenderers(value, results);
  }
  return results;
}

function mapYouTubePost(renderer, channel = {}) {
  if (!renderer || typeof renderer !== 'object') {
    return null;
  }
  const postId = typeof renderer.postId === 'string' ? renderer.postId.trim() : '';
  if (!postId) {
    return null;
  }

  const channelName = normalizeWhitespace(
    channel.name || extractText(renderer.authorText) || 'YouTube',
  );
  const channelAvatarUrl = extractThumbnailUrl(renderer.authorThumbnail);
  const publishedTimeText = normalizeWhitespace(extractText(renderer.publishedTimeText));
  const postText = normalizePostText(extractText(renderer.contentText));
  const attachment = renderer.backstageAttachment;
  const attachedImageUrl = extractAttachedImageUrl(attachment);
  const pollChoices = extractPollOptions(attachment);

  return {
    id: postId,
    author: channelName,
    avatar: channelAvatarUrl || '',
    date: publishedTimeText || 'Recent',
    content: postText,
    image: attachedImageUrl || '',
    pollOptions: pollChoices || [],
    url: `https://youtube.com/post/${postId}`,
    initialLikes: parseCompactCount(renderer.voteCount) || 0,
  };
}

function parseYouTubePosts(input, channel = {}) {
  const data = typeof input === 'string' ? extractYtInitialData(input) : input;
  if (!data || typeof data !== 'object') {
    return [];
  }

  const posts = [];
  const seenIds = new Set();
  for (const renderer of collectBackstagePostRenderers(data)) {
    const post = mapYouTubePost(renderer, channel);
    if (!post || seenIds.has(post.id)) {
      continue;
    }
    seenIds.add(post.id);
    posts.push(post);
  }
  return posts;
}

const RELATIVE_AGE_UNITS_MS = Object.freeze({
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
});

function relativeAgeUnitMs(rawUnit) {
  const unit = String(rawUnit ?? '').toLowerCase();
  if (['s', 'sec', 'secs', 'second', 'seconds'].includes(unit)) return RELATIVE_AGE_UNITS_MS.second;
  if (['m', 'min', 'mins', 'minute', 'minutes'].includes(unit)) return RELATIVE_AGE_UNITS_MS.minute;
  if (['h', 'hr', 'hrs', 'hour', 'hours'].includes(unit)) return RELATIVE_AGE_UNITS_MS.hour;
  if (['d', 'day', 'days'].includes(unit)) return RELATIVE_AGE_UNITS_MS.day;
  if (['w', 'wk', 'wks', 'week', 'weeks'].includes(unit)) return RELATIVE_AGE_UNITS_MS.week;
  if (['mo', 'mos', 'month', 'months'].includes(unit)) return RELATIVE_AGE_UNITS_MS.month;
  if (['y', 'yr', 'yrs', 'year', 'years'].includes(unit)) return RELATIVE_AGE_UNITS_MS.year;
  return 0;
}

function relativeAgeMs(dateText) {
  const match = String(dateText ?? '').match(
    /(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|yr|s|m|h|d|w|y)\b/i,
  );
  if (!match) {
    return Number.POSITIVE_INFINITY;
  }
  const unitMs = relativeAgeUnitMs(match[2]);
  if (!unitMs) {
    return Number.POSITIVE_INFINITY;
  }
  return Number(match[1]) * unitMs;
}

function sortPostsNewestFirst(posts) {
  return posts
    .map((post, index) => ({ post, index }))
    .sort((left, right) => {
      const ageLeft = relativeAgeMs(left.post?.date);
      const ageRight = relativeAgeMs(right.post?.date);
      if (ageLeft !== ageRight) {
        if (!Number.isFinite(ageLeft)) return 1;
        if (!Number.isFinite(ageRight)) return -1;
        return ageLeft - ageRight;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.post);
}

function isLegacyDevToPost(post) {
  if (!post || typeof post !== 'object') {
    return false;
  }
  const url = typeof post.url === 'string' ? post.url.trim() : '';
  if (/^https?:\/\/(?:www\.)?dev\.to(?:\/|$)/i.test(url)) {
    return true;
  }
  if (post.channelId || Array.isArray(post.pollOptions) || typeof post.image === 'string') {
    return false;
  }
  return typeof post.id === 'number'
    || (Object.prototype.hasOwnProperty.call(post, 'topic') && typeof post.topic === 'string');
}

/**
 * Fetch and parse one channel's public /posts tab, retrying once on failure.
 */
async function fetchChannelPosts(
  channel,
  { fetchImpl = globalThis.fetch, attempts = MAX_FETCH_ATTEMPTS } = {},
) {
  const url = postsUrlFor(channel.id);
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: { ...YOUTUBE_POSTS_HEADERS },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const html = await response.text();
      const data = extractYtInitialData(html);
      if (!data) {
        throw new Error('page did not contain ytInitialData');
      }
      return parseYouTubePosts(data, channel);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(500 * attempt);
      }
    }
  }

  throw new Error(
    `Failed to fetch YouTube posts for ${channel.name} (${channel.id}): ${lastError?.message || 'unknown error'}`,
  );
}

async function fetchAllChannelPosts(channels = CHANNELS, options = {}) {
  const results = await Promise.allSettled(
    channels.map((channel) => fetchChannelPosts(channel, options)),
  );
  const posts = [];
  const failures = [];

  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      posts.push(...result.value);
    } else {
      failures.push({ channel: channels[index], error: result.reason });
    }
  });

  return { posts: sortPostsNewestFirst(posts), failures };
}

// ---------------------------------------------------------------------------
// Persistence and README generation
// ---------------------------------------------------------------------------

async function loadVideos(dataFile = DATA_FILE) {
  let raw;
  try {
    raw = await fs.readFile(dataFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  if (!raw.trim()) {
    return [];
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Refusing to overwrite invalid JSON in ${dataFile}: ${error.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`Expected an array of videos in ${dataFile}`);
  }
  return parsed;
}

async function loadPosts(postsFile = POSTS_FILE) {
  let raw;
  try {
    raw = await fs.readFile(postsFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  if (!raw.trim()) {
    return [];
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Refusing to overwrite invalid JSON in ${postsFile}: ${error.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`Expected an array of posts in ${postsFile}`);
  }
  return parsed;
}

function escapeMarkdownLinkText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function escapeMarkdownText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/([`*_{}\[\]<>|])/g, '\\$1');
}

function sortDateKeysDescending([dateA], [dateB]) {
  if (dateA === dateB) return 0;
  if (dateA === 'Unknown') return 1;
  if (dateB === 'Unknown') return -1;
  return dateB.localeCompare(dateA);
}

/**
 * Group videos by the Asia/Manila date they were added (falling back to
 * publishedAt for hand-authored legacy entries). Groups are newest first and
 * preserve the order of entries from data/videos.json within each group.
 */
function groupVideosByManilaDate(videos) {
  const groups = new Map();

  for (const video of videos) {
    const groupDate = getManilaDate(video?.addedAt || video?.publishedAt) || 'Unknown';
    if (!groups.has(groupDate)) {
      groups.set(groupDate, []);
    }
    groups.get(groupDate).push(video);
  }

  return [...groups.entries()].sort(sortDateKeysDescending);
}

function renderReadme(videos) {
  const lines = [
    '# TechTube',
    '',
    'A zero-backend YouTube RSS video curator for CS/IT students, hackathon builders, and self-taught developers. No API keys, no server — just Node.js 24 and GitHub Actions.',
    '',
    'New videos are deduplicated by YouTube video ID, auto-detected as standard videos or Shorts, and capped at **10 per day** (up to **2 new entries per run**: 1 video and 1 Short when available). Entries are grouped by the day they were added, and all dates and times below use **Asia/Manila (UTC+8)**.',
    '',
    '**Categories:** Hackathons · CS / IT Student Life · Day in the Life · Coding Vlogs · Project Builds',
    '',
  ];

  if (videos.length === 0) {
    lines.push('_No videos curated yet. Run `node scripts/fetch-videos.js` or trigger the TechTube Sync workflow._', '');
    return lines.join('\n');
  }

  const groups = groupVideosByManilaDate(videos);

  for (const [date, groupVideos] of groups) {
    lines.push(`### ${date}`, '');

    for (const video of groupVideos) {
      const title = escapeMarkdownLinkText(video.title || 'Untitled video');
      const url = typeof video.url === 'string' && /^https?:\/\//i.test(video.url) ? video.url : createVideoUrl(video.videoId);
      const channel = escapeMarkdownText(video.channel || 'YouTube');
      const category = escapeMarkdownText(CATEGORIES.includes(video.category) ? video.category : 'Coding Vlogs');
      const published = formatManilaDateTime(video.publishedAt);
      const summary = escapeMarkdownText(video.summary || 'No description provided.');

      lines.push(`- **[${title}](${url})** — **${channel}** · \`${category}\` · Published ${published}`);
      lines.push('');
      lines.push(`  ${summary}`);
      lines.push('');
    }
  }

  while (lines[lines.length - 1] === '') {
    lines.pop();
  }
  lines.push('');
  return lines.join('\n');
}

async function writeOutputs(
  videos,
  { dataFile = DATA_FILE, readmeFile = README_FILE, postsFile = POSTS_FILE, posts } = {},
) {
  await fs.mkdir(path.dirname(dataFile), { recursive: true });
  await fs.mkdir(path.dirname(readmeFile), { recursive: true });
  const json = `${JSON.stringify(videos, null, 2)}\n`;
  const readme = renderReadme(videos);
  const writes = [
    fs.writeFile(dataFile, json, 'utf8'),
    fs.writeFile(readmeFile, readme, 'utf8'),
  ];
  if (Array.isArray(posts)) {
    await fs.mkdir(path.dirname(postsFile), { recursive: true });
    writes.push(fs.writeFile(postsFile, `${JSON.stringify(posts, null, 2)}\n`, 'utf8'));
  }
  await Promise.all(writes);
}

// ---------------------------------------------------------------------------
// Main sync
// ---------------------------------------------------------------------------

function resolveNow(nowInput) {
  if (nowInput instanceof Date) {
    if (Number.isNaN(nowInput.getTime())) {
      throw new Error('Invalid current date');
    }
    return nowInput;
  }
  if (typeof nowInput === 'string' && nowInput.trim()) {
    const parsed = toValidDate(nowInput);
    if (!parsed) {
      throw new Error(`Invalid TECHTUBE_NOW value: ${nowInput}`);
    }
    return parsed;
  }
  if (process.env.TECHTUBE_NOW) {
    const parsed = toValidDate(process.env.TECHTUBE_NOW);
    if (!parsed) {
      throw new Error(`Invalid TECHTUBE_NOW value: ${process.env.TECHTUBE_NOW}`);
    }
    return parsed;
  }
  return new Date();
}

function selectCandidatesForRun(sortedCandidates, remainingSlots) {
  const selected = [];
  const maxNew = Math.min(MAX_NEW_PER_RUN, Math.max(0, remainingSlots));
  const perType = { video: 0, short: 0 };

  for (const item of sortedCandidates) {
    if (selected.length >= maxNew) {
      break;
    }
    const type = item?.type === 'short' ? 'short' : 'video';
    if (perType[type] >= MAX_NEW_PER_TYPE_PER_RUN) {
      continue;
    }
    perType[type] += 1;
    selected.push(item);
  }

  return selected;
}

function collectChannelPool(videos = [], curatedChannels = CHANNELS) {
  const pool = new Map();
  const sourceVideos = Array.isArray(videos) ? videos : [];
  for (const video of sourceVideos) {
    const id = typeof video?.channelId === 'string' ? video.channelId.trim() : '';
    if (!isValidChannelId(id) || pool.has(id)) {
      continue;
    }
    const name = normalizeWhitespace(video?.channel || 'YouTube') || 'YouTube';
    pool.set(id, { name, id });
  }
  const curated = Array.isArray(curatedChannels) ? curatedChannels : [];
  for (const channel of curated) {
    const id = typeof channel?.id === 'string' ? channel.id.trim() : '';
    if (!isValidChannelId(id) || pool.has(id)) {
      continue;
    }
    const name = normalizeWhitespace(channel?.name || 'YouTube') || 'YouTube';
    pool.set(id, { name, id });
  }
  return [...pool.values()];
}

function selectChannelsForPosts(pool, now = new Date(), limit = POSTS_CHANNELS_PER_RUN) {
  const list = Array.isArray(pool)
    ? pool.filter((channel) => channel && isValidChannelId(channel.id))
    : [];
  if (list.length === 0) {
    return [];
  }
  const max = Math.max(0, Math.min(limit, list.length));
  if (max === 0) {
    return [];
  }
  const base = toValidDate(now) || new Date();
  const slot = Math.floor(base.getTime() / (3 * 60 * 60 * 1000));
  const start = ((slot % list.length) + list.length) % list.length;
  const selected = [];
  for (let index = 0; index < max; index += 1) {
    selected.push(list[(start + index) % list.length]);
  }
  return selected;
}

/**
 * Run one TechTube sync.
 * @param {object} [options]
 * @param {Date|string} [options.now] Override the clock (also TECHTUBE_NOW).
 * @param {Function} [options.fetchImpl] Injectable fetch for tests.
 * @param {Array} [options.channels] Curated channel list override for tests.
 * @param {Array} [options.searchQueries] Search query override for tests.
 * @param {string} [options.dataFile] Data file override for tests.
 * @param {string} [options.postsFile] Posts file override for tests.
 * @param {string} [options.readmeFile] README file override for tests.
 */
async function main(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    channels = CHANNELS,
    searchQueries = SEARCH_QUERIES,
    dataFile = DATA_FILE,
    readmeFile = README_FILE,
    logger = console,
  } = options;
  const postsFile =
    options.postsFile ??
    (Object.prototype.hasOwnProperty.call(options, 'dataFile') && options.dataFile
      ? path.join(path.dirname(dataFile), 'posts.json')
      : POSTS_FILE);
  const now = resolveNow(options.now);
  const today = getManilaDate(now);
  const addedAt = now.toISOString();
  const warn = (message) =>
    typeof logger.warn === 'function' ? logger.warn(message) : logger.log(message);

  const existing = await loadVideos(dataFile);
  const existingIds = new Set(
    existing.map((video) => video?.videoId).filter((videoId) => typeof videoId === 'string'),
  );

  const addedToday = existing.filter(
    (video) => typeof video?.addedAt === 'string' && getManilaDate(video.addedAt) === today,
  ).length;
  const remainingSlots = Math.max(0, DAILY_CAP - addedToday);

  logger.log(`TechTube sync for ${today} (${TIME_ZONE}) — ${addedToday}/${DAILY_CAP} daily slots used.`);

  let selected = [];
  let updated = existing;
  let itemCount = 0;
  let unseenCount = 0;
  let sortedCandidates = [];
  let failures = [];
  let selectedQueries = [];
  let feedCount = 0;
  let searchCount = 0;

  if (remainingSlots > 0) {
    selectedQueries = selectSearchQueries(searchQueries, now);
    const [feedResult, searchResult] = await Promise.all([
      fetchAllFeeds(channels, { fetchImpl }),
      fetchAllSearchQueries(selectedQueries, { fetchImpl, now }),
    ]);

    const feedFailures = Array.isArray(feedResult?.failures) ? feedResult.failures : [];
    const searchFailures = Array.isArray(searchResult?.failures) ? searchResult.failures : [];
    failures = [...feedFailures, ...searchFailures];
    for (const failure of failures) {
      const message = failure?.error?.message || String(failure?.error ?? 'unknown error');
      warn(`Warning: ${message}`);
    }

    const items = [
      ...(Array.isArray(feedResult?.items) ? feedResult.items : []),
      ...(Array.isArray(searchResult?.items) ? searchResult.items : []),
    ];
    itemCount = items.length;
    feedCount = Array.isArray(channels) ? channels.length : 0;
    searchCount = selectedQueries.length;

    if (items.length === 0) {
      throw new Error('All video sources failed; no videos were fetched and existing data was left untouched.');
    }

    const candidates = new Map();
    for (const item of items) {
      if (!item || typeof item.videoId !== 'string') continue;
      if (existingIds.has(item.videoId) || candidates.has(item.videoId)) {
        continue;
      }
      candidates.set(item.videoId, item);
    }
    unseenCount = candidates.size;

    sortedCandidates = [...candidates.values()].sort((a, b) => {
      const dateDiff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
      if (dateDiff !== 0) return dateDiff;
      return a.videoId.localeCompare(b.videoId);
    });

    selected = selectCandidatesForRun(sortedCandidates, remainingSlots).map((item) =>
      buildVideo(item, addedAt),
    );
    updated = [...selected, ...existing];
  }

  const loadedPosts = await loadPosts(postsFile);
  const existingPosts = loadedPosts.filter((post) => !isLegacyDevToPost(post));
  const removedLegacyPosts = loadedPosts.length - existingPosts.length;

  const channelPool = collectChannelPool(updated, channels);
  const postChannels = selectChannelsForPosts(channelPool, now);
  let fetchedPosts = [];
  const postFailures = [];
  try {
    const result = await fetchAllChannelPosts(postChannels, { fetchImpl });
    fetchedPosts = result.posts;
    postFailures.push(...result.failures);
  } catch (error) {
    postFailures.push({ channel: null, error });
  }
  for (const failure of postFailures) {
    const message = failure?.error?.message || String(failure?.error ?? 'unknown error');
    warn(`Warning: ${message}`);
  }

  const existingPostIds = new Set(
    existingPosts
      .map((post) => post?.id)
      .filter((id) => id !== undefined && id !== null)
      .map(String),
  );
  const newPosts = [];
  for (const post of fetchedPosts) {
    const key = String(post.id);
    if (existingPostIds.has(key)) {
      continue;
    }
    existingPostIds.add(key);
    newPosts.push(post);
    if (newPosts.length >= POSTS_PER_RUN) {
      break;
    }
  }
  const updatedPosts = [...newPosts, ...existingPosts];

  await writeOutputs(updated, { dataFile, readmeFile, postsFile, posts: updatedPosts });

  if (removedLegacyPosts > 0) {
    logger.log(`Cleared ${removedLegacyPosts} legacy DEV.to post(s) from data/posts.json.`);
  }

  const newAddedToday = addedToday + selected.length;
  if (remainingSlots === 0) {
    logger.log(
      `Daily cap reached (${DAILY_CAP}/${DAILY_CAP}). Skipped video discovery; regenerated README.md for ${existing.length} curated videos.`,
    );
  } else {
    logger.log(
      `Fetched ${itemCount} entries from ${feedCount - (failures.filter((f) => !f.query).length)}/${feedCount} feeds and ${searchCount - (failures.filter((f) => f.query).length)}/${searchCount} search queries (${selectedQueries.map((q) => `"${q}"`).join(', ')}); ${unseenCount} unseen after dedupe.`,
    );
    for (const video of selected) {
      logger.log(`  + [${video.category}] ${video.channel}: ${video.title}`);
    }
    if (sortedCandidates.length > selected.length) {
      logger.log(
        `Deferred ${sortedCandidates.length - selected.length} unseen video(s) until a future run or Asia/Manila day.`,
      );
    }
    logger.log(
      `Added ${selected.length} video(s); ${newAddedToday}/${DAILY_CAP} daily slots used. Wrote data/videos.json (${updated.length} total) and README.md.`,
    );
  }
  logger.log(
    `Checked ${postChannels.length} channel(s) for community posts; added ${newPosts.length} post(s) from YouTube; data/posts.json now has ${updatedPosts.length} total.`,
  );

  return {
    added: selected,
    addedPosts: newPosts,
    total: updated.length,
    postsTotal: updatedPosts.length,
    addedToday: newAddedToday,
    capReached: newAddedToday >= DAILY_CAP,
    failures,
    searches: selectedQueries,
  };
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`TechTube sync failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  CHANNELS,
  CATEGORIES,
  DAILY_CAP,
  MAX_NEW_PER_RUN,
  POSTS_PER_RUN,
  POSTS_CHANNELS_PER_RUN,
  SEARCH_QUERIES,
  SEARCH_QUERIES_PER_RUN,
  TIME_ZONE,
  ROOT_DIR,
  DATA_FILE,
  POSTS_FILE,
  README_FILE,
  decodeXmlEntities,
  parseAtomFeed,
  cleanSummary,
  scoreVideoCategories,
  classifyVideo,
  createThumbnailUrl,
  createVideoUrl,
  buildVideo,
  getManilaDate,
  formatManilaDateTime,
  fetchChannelFeed,
  fetchAllFeeds,
  searchUrlFor,
  parseSearchResults,
  parseSearchChannels,
  fetchSearchQuery,
  fetchAllSearchQueries,
  selectSearchQueries,
  collectChannelPool,
  selectChannelsForPosts,
  postsUrlFor,
  extractYtInitialData,
  mapYouTubePost,
  parseYouTubePosts,
  fetchChannelPosts,
  fetchAllChannelPosts,
  isLegacyDevToPost,
  loadVideos,
  loadPosts,
  selectCandidatesForRun,
  groupVideosByManilaDate,
  renderReadme,
  writeOutputs,
  main,
};
