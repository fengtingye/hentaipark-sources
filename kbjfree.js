/* KBJFree —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://kbjfree.com';
  const LOCALE = '/zh-CN';
  const wait = Park.utils.rateLimiter(350);
  const cache = new Map();

  const CATEGORIES = [
    ['uncensored', '无码'],
    ['amateur', '素人'],
    ['afreecatv', 'AfreecaTV'],
    ['fantrie', 'Fantrie'],
    ['mib', 'MIB'],
    ['kkiri', 'Kkiri'],
    ['onlyfans', 'OnlyFans'],
    ['patreon', 'Patreon'],
    ['fansone', 'Fansone'],
    ['chzzk', 'Chzzk'],
    ['chaturbate', 'Chaturbate'],
    ['fansly', 'Fansly'],
    ['flextv', 'FlexTV'],
    ['huya', '虎牙'],
    ['mafiatv', 'MafiaTV'],
    ['myfreecams', 'MyFreeCams'],
    ['pandatv', 'PandaTV'],
    ['popkontv', 'PopkonTV'],
    ['stripchat', 'Stripchat'],
    ['twitch', 'Twitch'],
    ['rplay', 'Rplay'],
  ];
  const CATEGORY_SLUGS = new Set(CATEGORIES.map(function (entry) { return entry[0]; }));

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function normalizeId(value) {
    const raw = String(value || '').trim();
    if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(raw)) {
      return raw.toLowerCase();
    }
    if (/^[A-Za-z0-9_-]{8,20}$/.test(raw)) return raw;
    return '';
  }

  function idFromHref(href) {
    const match = /\/watch\/([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/.exec(String(href || '').trim());
    return match ? normalizeId(match[1]) : '';
  }

  function parseDuration(value) {
    const parts = String(value || '').trim().split(':').map(function (part) {
      return Number(part.replace(/[^\d]/g, ''));
    });
    if (!parts.length || parts.some(function (part) { return !Number.isFinite(part); })) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      timeout: 30000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(response.body || '');
  }

  function parseItems(doc) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a.video-card[href]')) {
      const id = idFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = link.querySelector('img');
      const title = textOf(link.querySelector('p[title]')) ||
        (img ? String(img.getAttribute('alt') || '').trim() : '') || textOf(link);
      if (!title) continue;

      const item = {
        id: id,
        title: title,
        cover: img ? absolute(img.getAttribute('src') || img.getAttribute('data-src')) : '',
        mediaKind: 'video',
        coverAspect: 16 / 9,
      };
      const duration = parseDuration(textOf(link.querySelector('span.font-mono')));
      if (duration > 0) item.duration = duration;

      const wrapper = link.parentElement;
      if (wrapper) {
        const model = textOf(wrapper.querySelector('a[href*="/model/"]'));
        if (model) {
          item.uploader = model;
          item.authors = [model];
        }
        const badgeLink = wrapper.querySelector('a[href*="filter=premium"]');
        const badge = textOf(badgeLink);
        if (badge) {
          item.badge = badge;
          item.badgeColor = badge.indexOf('+') >= 0 ? '#7C3AED' : '#E11D48';
        }
      }
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    const pattern = new RegExp('[?&]page=' + (page + 1) + '(?:&|$)');
    for (const link of doc.querySelectorAll('a[href*="page="]')) {
      if (pattern.test(String(link.getAttribute('href') || ''))) return true;
    }
    return false;
  }

  function feedUrl(key, page, options) {
    if (key === 'latest') return BASE + LOCALE + '/videos?sort=recent&page=' + page;
    if (key === 'popular') return BASE + LOCALE + '/videos?sort=popular&page=' + page;
    if (key === 'premium') return BASE + LOCALE + '/videos?filter=premium&page=' + page;
    if (key === 'category') {
      const slug = String((options && options.category) || 'afreecatv').trim();
      if (!CATEGORY_SLUGS.has(slug)) throw Park.error('INVALID', '未知分类');
      return BASE + LOCALE + '/category/' + slug + '?page=' + page;
    }
    return BASE + LOCALE + '/trending?page=' + page;
  }

  function unescapeChunk(value) {
    try { return JSON.parse('"' + value + '"'); } catch (_) { return value; }
  }

  function decodePayload(html) {
    const chunks = html.match(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g) || [];
    let raw = '';
    for (const chunk of chunks) {
      const match = /self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)$/.exec(chunk);
      if (match) raw += unescapeChunk(match[1]);
    }
    return raw;
  }

  function balancedObject(text, start) {
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return '';
  }

  function parseContent(html, id) {
    const raw = decodePayload(html);
    if (!raw) return null;
    let at = raw.indexOf('"content":{"id":"' + id + '"');
    if (at >= 0) at = raw.indexOf('{', at + 10);
    if (at < 0) at = raw.indexOf('{"id":"' + id + '","name"');
    if (at < 0) return null;
    const json = balancedObject(raw, at);
    if (!json) return null;
    try { return JSON.parse(json); } catch (_) { return null; }
  }

  function tagsOf(value) {
    const list = Array.isArray(value) ? value : [];
    const tags = [];
    for (const entry of list) {
      const name = typeof entry === 'string' ? entry : (entry && (entry.name || entry.label));
      if (!name) continue;
      tags.push({ name: String(name), keyword: String(name) });
    }
    return tags;
  }

  function membershipBadge(value) {
    const membership = String(value || '');
    if (membership === 'premium_plus') return { badge: '高级+', badgeColor: '#7C3AED' };
    if (membership === 'premium') return { badge: '高级', badgeColor: '#E11D48' };
    if (membership === 'standard') return { badge: '标准', badgeColor: '#0F766E' };
    return null;
  }

  function parseDetailPage(html, id) {
    const doc = Park.html.parse(html);
    const content = parseContent(html, id);
    const title = (content && content.name) || textOf(doc.querySelector('h1'));
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');

    const meta = doc.querySelector('meta[name="description"]');
    const description = (content && content.description) ||
      (meta ? String(meta.getAttribute('content') || '').trim() : '');
    const ogImage = doc.querySelector('meta[property="og:image"]');
    const cover = (content && (content.coverUrl || content.mainThumbUrl)) ||
      (ogImage ? absolute(ogImage.getAttribute('content')) : '');

    let models = content && Array.isArray(content.models) ? content.models.slice() : [];
    if (!models.length) {
      for (const link of doc.querySelectorAll('a[href*="/model/"]')) {
        const name = textOf(link);
        if (name && models.indexOf(name) < 0) models.push(name);
      }
    }
    let category = content ? String(content.categoryId || '') : '';
    if (!category) {
      const link = doc.querySelector('a[href*="/category/"]');
      category = textOf(link);
    }
    const tags = content ? tagsOf(content.tags) : [];
    if (!tags.length) {
      const seen = new Set();
      for (const link of doc.querySelectorAll('a[href*="/tag/"]')) {
        const name = textOf(link);
        if (name && !seen.has(name)) {
          seen.add(name);
          tags.push({ name: name, keyword: name });
        }
      }
    }

    const duration = content && Number(content.durationMs) > 0
      ? Math.round(Number(content.durationMs) / 1000)
      : parseDuration(textOf(doc.querySelector('.video-container span.font-mono')));

    const value = {
      title: title,
      description: description,
      cover: cover,
      models: models,
      category: category,
      tags: tags,
      uploaded: content ? String(content.createdAt || '') : '',
      duration: duration,
      views: content && Number(content.totalViews) > 0 ? Number(content.totalViews) : 0,
      likes: content && Number(content.likeCount) > 0 ? Number(content.likeCount) : 0,
      membership: content ? content.requiredMembership : '',
    };
    const badge = membershipBadge(value.membership);
    if (badge) {
      value.badge = badge.badge;
      value.badgeColor = badge.badgeColor;
    }
    return value;
  }

  async function loadDetail(source, id) {
    const cached = cache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 5 * 60 * 1000) {
      cache.delete(id);
      cache.set(id, cached);
      return cached.value;
    }
    const html = await loadHtml(source, BASE + LOCALE + '/watch/' + id);
    const value = parseDetailPage(html, id);
    cache.set(id, { value: value, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }

  Park.register({
    key: 'kbjfree',
    name: 'KBJFree',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'recording',
    color: '#0F766E',
    description: 'KBJFree 韩国 BJ 直播录像，支持最新、热门、分类与搜索（正片需会员，请在原站播放）',
    homepage: BASE,
    domains: ['kbjfree.com'],
    linkPatterns: ['kbjfree\\.com/(?:[A-Za-z]{2}(?:-[A-Za-z]+)?/)?watch/([A-Za-z0-9_-]+)'],
    idPattern: '^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[A-Za-z0-9_-]{8,20})$',
    imageHeaders: { Referer: BASE + '/' },
    imageNetwork: {
      mode: 'browser',
      origin: 'https://storage.marshlecdn.com',
      domains: ['storage.marshlecdn.com'],
    },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'trending',
    feeds: [
      { key: 'trending', label: '热门' },
      { key: 'latest', label: '最新' },
      { key: 'popular', label: '最多观看' },
      { key: 'premium', label: '高级' },
      {
        key: 'category',
        label: '分类',
        options: [{
          key: 'category',
          label: '平台',
          type: 'select',
          default: 'afreecatv',
          values: CATEGORIES.map(function (entry) {
            return { value: entry[0], label: entry[1] };
          }),
        }],
      },
    ],

    async feed(key, { page, options }) {
      const n = pageOf(page);
      let html;
      try {
        html = await loadHtml(this, feedUrl(key, n, options));
      } catch (error) {
        if (error && error.code === 'NOT_FOUND') return { items: [], page: n, hasNext: false };
        throw error;
      }
      const doc = Park.html.parse(html);
      return {
        items: parseItems(doc),
        page: n,
        hasNext: hasNextPage(doc, n),
      };
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + LOCALE + '/search?q=' + encodeURIComponent(term) + '&page=' + n;
      let html;
      try {
        html = await loadHtml(this, url);
      } catch (error) {
        if (error && error.code === 'NOT_FOUND') return { items: [], page: n, hasNext: false };
        throw error;
      }
      const doc = Park.html.parse(html);
      return {
        items: parseItems(doc),
        page: n,
        hasNext: hasNextPage(doc, n),
      };
    },

    async detail(id) {
      const key = normalizeId(id);
      if (!key) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      const value = {
        id: key,
        title: entry.title,
        cover: entry.cover,
        url: BASE + LOCALE + '/watch/' + key,
        description: entry.description,
        authors: entry.models,
        uploaded: entry.uploaded,
        mediaKind: 'video',
        chapters: null,
      };
      if (entry.models.length) value.uploader = entry.models[0];
      if (entry.category) value.category = entry.category;
      if (entry.duration > 0) value.duration = entry.duration;
      if (entry.views > 0) value.views = entry.views;
      if (entry.likes > 0) value.likes = entry.likes;
      if (entry.badge) {
        value.badge = entry.badge;
        value.badgeColor = entry.badgeColor;
      }
      if (entry.tags.length) {
        value.tags = [{ namespace: 'tag', label: '标签', tags: entry.tags }];
      }
      return value;
    },
  });
})();
