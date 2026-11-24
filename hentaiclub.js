/* 绅士会所（hentaiclub.net）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://www.hentaiclub.net';
  const wait = Park.utils.rateLimiter(300);
  const galleryCache = new Map();

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^\/static\/thumbnail\.gif$/i.test(raw)) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function idFromHref(href) {
    const m = /^\/(r\d+)\/(\d+)\.html$/.exec(String(href || '').trim());
    return m ? m[1] + '/' + m[2] : '';
  }

  function feedUrl(key, page) {
    const n = Math.max(1, Math.floor(Number(page) || 1));
    if (key === 'r15' || key === 'r18') {
      return n === 1 ? BASE + '/sort/' + key + '.html' : BASE + '/sort/' + key + '-' + n + '.html';
    }
    return n === 1 ? BASE + '/' : BASE + '/page/' + n + '/';
  }

  async function load(source, url) {
    await wait();
    const response = await source.http.get(url);
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return Park.html.parse(response.body || '');
  }

  function parseItems(doc) {
    const items = [];
    const seen = new Set();
    for (const el of doc.querySelectorAll('#masonry .item, .tiles .item')) {
      const link = el.querySelector('a.tile[href]');
      if (!link) continue;
      const id = idFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = el.querySelector('img.item-img') || el.querySelector('img');
      const title = textOf(el.querySelector('.item-link-text') || link);
      if (!title) continue;
      seen.add(id);
      const badge = textOf(el.querySelector('.item-sort'));
      const countText = textOf(el.querySelector('.item-num'));
      const countMatch = /(\d+)\s*P/i.exec(countText);
      const item = {
        id: id,
        title: title,
        cover: img ? absolute(img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src')) : '',
      };
      if (countMatch) item.pages = Number(countMatch[1]);
      if (badge) item.badge = badge;
      items.push(item);
    }
    return items;
  }

  function parseGallery(doc) {
    const urls = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a.gallery-item[href]')) {
      const url = absolute(link.getAttribute('href'));
      if (!url || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }

  function titleOf(doc) {
    const node = doc.querySelector('h1.post-info-text') || doc.querySelector('.article-info h1');
    return textOf(node);
  }

  async function loadGallery(source, id) {
    const cached = galleryCache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 5 * 60 * 1000) {
      galleryCache.delete(id);
      galleryCache.set(id, cached);
      return cached;
    }
    const doc = await load(source, BASE + '/' + id + '.html');
    const title = titleOf(doc);
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const images = parseGallery(doc);
    if (!images.length) throw Park.error('PARSE', '未解析到图片');
    const tags = [];
    for (const tag of doc.querySelectorAll('.post-tags .tag-link')) {
      const name = textOf(tag);
      if (name) tags.push({ name: name });
    }
    const entry = { title: title, images: images, tags: tags, time: now };
    galleryCache.set(id, entry);
    while (galleryCache.size > 20) galleryCache.delete(galleryCache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'hentaiclub',
    name: '绅士会所',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#E5355F',
    description: '绅士会所写真套图，支持最新、R-15/R-18 分类与搜索',
    homepage: BASE,
    domains: ['hentaiclub.net'],
    linkPatterns: ['hentaiclub\\.net/(r\\d+/\\d+)\\.html'],
    idPattern: '^(r\\d+/\\d+)$',
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'r15', label: 'R-15' },
      { key: 'r18', label: 'R-18' },
    ],

    async feed(key, { page }) {
      const name = key === 'r15' || key === 'r18' ? key : 'latest';
      const n = Math.max(1, Math.floor(Number(page) || 1));
      let doc;
      try {
        doc = await load(this, feedUrl(name, n));
      } catch (error) {
        if (error && error.code === 'NOT_FOUND') return { items: [], page: n, hasNext: false };
        throw error;
      }
      return {
        items: parseItems(doc),
        page: n,
        hasNext: !!doc.querySelector('nav.paging a[rel="next"]'),
      };
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const params = n > 1 ? { q: term, page: n } : { q: term };
      await wait();
      const response = await this.http.get(BASE + '/search/', { params: params });
      if (!response || !response.ok) {
        if (response && response.status === 400) return { items: [], page: n, hasNext: false };
        const status = response ? response.status : 0;
        throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
      }
      const doc = Park.html.parse(response.body || '');
      return {
        items: parseItems(doc),
        page: n,
        hasNext: !!doc.querySelector('nav.paging a[rel="next"]'),
      };
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^r\d+\/\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadGallery(this, key);
      const badge = key.indexOf('r18') === 0 ? 'R-18' : 'R-15';
      return {
        id: key,
        title: entry.title,
        cover: entry.images[0] || '',
        pages: entry.images.length,
        url: BASE + '/' + key + '.html',
        description: '',
        authors: [],
        badge: badge,
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
        chapters: null,
        thumbnails: entry.images.slice(0, 6),
      };
    },

    async chapter(id) {
      const key = String(id || '').trim();
      if (!/^r\d+\/\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadGallery(this, key);
      return { pages: entry.images.map(function (url) { return { url: url }; }) };
    },
  });
})();