/* 4KUp（4kup.net）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://4kup.net';
  const API = BASE + '/wp-json/wp/v2/posts';
  const PAGE_SIZE = 12;
  const wait = Park.utils.rateLimiter(250);

  const CATEGORIES = {
    10: 'Chinese',
    2939: 'Asian',
    2940: 'Coser',
    1520: 'FEILIN',
    6723: 'AIgirl',
    2945: 'DJAWA',
    56: 'European',
  };

  const cache = new Map();

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = new URL(raw, BASE + '/');
      return url.protocol === 'https:' ? url.href : '';
    } catch (_) { return ''; }
  }

  function textOf(value) {
    return Park.html.unescape(Park.html.strip(String(value || ''))).replace(/\s+/g, ' ').trim();
  }

  function headerValue(response, name) {
    const headers = (response && response.headers) || {};
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === name) return headers[key];
    }
    return '';
  }

  function headerNumber(response, name) {
    const value = Number(headerValue(response, name));
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  function imagesOf(html) {
    const doc = Park.html.parse(String(html || ''));
    const scope = doc.querySelector('#gallery') || doc;
    let links = scope.querySelectorAll('a.cp[href]');
    if (!links.length) links = scope.querySelectorAll('a.thumb-photo[href]');
    const images = [];
    const seen = new Set();
    for (const link of links) {
      const url = absolute(Park.html.unescape(link.getAttribute('href')));
      if (!url || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }
    if (images.length) return images;
    for (const img of scope.querySelectorAll('img')) {
      const url = absolute(Park.html.unescape(img.getAttribute('data-src') || img.getAttribute('src') || ''));
      if (!url || /^data:/i.test(url) || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }
    return images;
  }

  function categoryOf(post) {
    const ids = Array.isArray(post && post.categories) ? post.categories : [];
    return ids.map(function (id) { return CATEGORIES[id] || ''; }).filter(Boolean).join(' · ');
  }

  function itemOf(post) {
    if (!post || !post.id) return null;
    const title = textOf(post.title && post.title.rendered);
    if (!title) return null;
    const images = imagesOf(post.content && post.content.rendered);
    if (!images.length) return null;
    const item = {
      id: String(post.id),
      title: title,
      cover: images[0],
      pages: images.length,
      uploaded: String(post.date || ''),
    };
    const category = categoryOf(post);
    if (category) item.category = category;
    return item;
  }

  async function requestList(source, params) {
    await wait();
    const response = await source.http.request({ url: API, params: params, timeout: 45000 });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      if (status === 400 || status === 404) {
        return { items: [], page: Number(params.page) || 1, hasNext: false };
      }
      throw Park.error('HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    let data;
    try { data = JSON.parse(response.body || '[]'); } catch (_) { data = null; }
    if (!Array.isArray(data)) throw Park.error('PARSE', '站点返回的数据无法解析');
    const page = Number(params.page) || 1;
    const totalPages = headerNumber(response, 'x-wp-totalpages');
    return {
      items: data.map(itemOf).filter(Boolean),
      page: page,
      hasNext: totalPages !== null ? page < totalPages : data.length >= PAGE_SIZE,
    };
  }

  function listParams(page, extra) {
    return Object.assign({
      per_page: PAGE_SIZE,
      page: page,
      _fields: 'id,date,link,title,categories,content',
    }, extra || {});
  }

  function feedCategory(key) {
    if (key === 'chinese') return 10;
    if (key === 'asian') return 2939;
    if (key === 'coser') return 2940;
    return 0;
  }

  async function loadPost(source, id) {
    const key = String(id || '').trim();
    if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit;

    await wait();
    const response = await source.http.request({
      url: API + '/' + key,
      params: { _fields: 'id,date,link,title,content,categories' },
      timeout: 45000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      if (status === 404) throw Park.error('NOT_FOUND', '作品不存在');
      throw Park.error('HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    let post;
    try { post = JSON.parse(response.body || '{}'); } catch (_) { post = null; }
    if (!post || !post.id) throw Park.error('PARSE', '站点返回的数据无法解析');
    const title = textOf(post.title && post.title.rendered);
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const entry = {
      post: post,
      title: title,
      images: imagesOf(post.content && post.content.rendered),
      time: now,
    };
    cache.set(key, entry);
    while (cache.size > 12) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: '4kup',
    name: '4KUp',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#5B7CFA',
    description: '4KUp 韩国写真图集，支持最新、亚洲、Coser 等分类与搜索',
    homepage: BASE,
    domains: ['4kup.net'],
    linkPatterns: ['4kup\\.net/([a-z0-9-]+)/'],
    idPattern: '^\\d+$',
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'korean', label: '韩国' },
      { key: 'coser', label: 'Coser' },
      { key: 'chinese', label: '中国' },
      { key: 'asian', label: '亚洲' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      let category = feedCategory(key);
      if (key === 'korean') category = 2772;
      const extra = category ? { categories: category } : {};
      return requestList(this, listParams(n, extra));
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = Math.max(1, Math.floor(Number(page) || 1));
      return requestList(this, listParams(n, { search: term }));
    },

    async detail(id) {
      const key = String(id || '').trim();
      const entry = await loadPost(this, key);
      if (!entry.images.length) throw Park.error('PARSE', '未解析到图片');
      const post = entry.post;
      return {
        id: key,
        title: entry.title,
        cover: entry.images[0],
        pages: entry.images.length,
        url: absolute(post.link) || BASE + '/' + key,
        description: '',
        authors: [],
        uploaded: String(post.date || ''),
        category: categoryOf(post),
        tags: [],
        chapters: null,
        thumbnails: entry.images.slice(0, 6),
      };
    },

    async chapter(id) {
      const key = String(id || '').trim();
      const entry = await loadPost(this, key);
      if (!entry.images.length) throw Park.error('PARSE', '未解析到图片');
      return {
        pages: entry.images.map(function (url) { return { url: url }; }),
      };
    },
  });
})();
