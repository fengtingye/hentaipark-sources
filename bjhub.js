/* bjhub —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://bjhub.me';
  const wait = Park.utils.rateLimiter(400);
  const cache = new Map();

  const CATEGORIES = [
    ['korean-bj', '韩国 BJ'],
  ];

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw || /^data:/i.test(raw)) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function idFromHref(href) {
    const match = /\/videos\/(\d+\/[^/?#]+)\/?$/.exec(String(href || '').trim());
    return match ? match[1] : '';
  }

  function parseDuration(value) {
    const parts = String(value || '').trim().split(':').map(function (part) {
      return Number(String(part).replace(/[^\d]/g, ''));
    });
    if (!parts.length || parts.some(function (part) { return !Number.isFinite(part); })) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function parseCount(value) {
    const raw = String(value || '').replace(/[\s,]/g, '');
    const match = /^([\d.]+)([KkMm])?/.exec(raw);
    if (!match) return 0;
    let count = parseFloat(match[1]);
    if (!Number.isFinite(count)) return 0;
    if (match[2]) count *= match[2].toLowerCase() === 'k' ? 1000 : 1000000;
    return Math.round(count);
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'en-US,en;q=0.9',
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
    for (const card of doc.querySelectorAll('.list-videos .item')) {
      const link = card.querySelector('a[href*="/videos/"]');
      if (!link) continue;
      const id = idFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const title = textOf(card.querySelector('strong.title')) ||
        String(link.getAttribute('title') || '').trim();
      if (!title) continue;
      const img = card.querySelector('img.thumb') || card.querySelector('img');
      let cover = img ? (img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src') || '') : '';
      if (/^data:image\//i.test(cover)) cover = '';
      const item = {
        id: id,
        title: title,
        cover: absolute(cover),
        mediaKind: 'video',
        coverAspect: 16 / 9,
      };
      const duration = parseDuration(textOf(card.querySelector('.duration')));
      if (duration > 0) item.duration = duration;
      const views = parseCount(textOf(card.querySelector('.views')));
      if (views > 0) item.views = views;
      if (card.querySelector('.line-premium')) {
        item.badge = '会员';
        item.badgeColor = '#E11D48';
      }
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    const needle = '/' + (page + 1) + '/';
    for (const link of doc.querySelectorAll('li.page a[href]')) {
      if (String(link.getAttribute('href') || '').slice(-needle.length) === needle) return true;
    }
    return false;
  }

  function feedUrl(key, page, options) {
    if (key === 'popular') {
      return BASE + '/most-popular/' + (page > 1 ? page + '/' : '');
    }
    if (key === 'category') {
      const slug = String((options && options.category) || CATEGORIES[0][0]).trim();
      if (!CATEGORIES.some(function (entry) { return entry[0] === slug; })) {
        throw Park.error('CONFIG', '未知分类');
      }
      return BASE + '/categories/' + slug + '/' + (page > 1 ? page + '/' : '');
    }
    return BASE + '/latest-updates/' + (page > 1 ? page + '/' : '');
  }

  function parseDetailPage(html) {
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('h1'));
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const ogImage = doc.querySelector('meta[property="og:image"]');
    const cover = ogImage ? absolute(ogImage.getAttribute('content')) : '';
    const tags = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href*="/tags/"]')) {
      const name = textOf(link);
      if (name && !seen.has(name)) {
        seen.add(name);
        tags.push({ name: name, keyword: name });
      }
    }
    const added = doc.querySelector('.video-info .added em') || doc.querySelector('.added em');
    const uploaded = added ? textOf(added) : '';
    const premium = !!doc.querySelector('.no-player .message') || !!doc.querySelector('.line-premium');
    return {
      title: title,
      cover: cover,
      tags: tags,
      uploaded: uploaded,
      premium: premium,
    };
  }

  async function loadDetail(source, id) {
    const cached = cache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 5 * 60 * 1000) {
      cache.delete(id);
      cache.set(id, cached);
      return cached.value;
    }
    const html = await loadHtml(source, BASE + '/videos/' + id + '/');
    const value = parseDetailPage(html);
    cache.set(id, { value: value, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }

  Park.register({
    key: 'bjhub',
    name: 'bjhub',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'recording',
    color: '#2C6BE0',
    description: 'bjhub 韩国 BJ 摄像头录像，支持最新、最多观看与分类（正片需会员，请在原站播放）',
    homepage: BASE,
    domains: ['bjhub.me'],
    linkPatterns: ['bjhub\\.me/videos/(\\d+/[^/?#]+)'],
    idPattern: '^\\d+/[A-Za-z0-9._-]+$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'popular', label: '最多观看' },
      {
        key: 'category',
        label: '分类',
        options: [{
          key: 'category',
          label: '分类',
          type: 'select',
          default: CATEGORIES[0][0],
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

    async detail(id) {
      const key = String(id || '').trim().replace(/^\/+|\/+$/g, '');
      if (!/^\d+\/[A-Za-z0-9._-]+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      const value = {
        id: key,
        title: entry.title,
        cover: entry.cover,
        url: BASE + '/videos/' + key + '/',
        description: entry.premium ? '该视频为会员视频，需登录原站观看。' : '',
        authors: [],
        uploaded: entry.uploaded,
        mediaKind: 'video',
        chapters: null,
      };
      if (entry.premium) {
        value.badge = '会员';
        value.badgeColor = '#E11D48';
      }
      if (entry.tags.length) {
        value.tags = [{ namespace: 'tag', label: '标签', tags: entry.tags }];
      }
      return value;
    },
  });
})();
