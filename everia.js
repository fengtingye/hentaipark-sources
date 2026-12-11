/* Everia（everia.club）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://everia.club';
  const API = BASE + '/wp-json/wp/v2/posts';
  const PAGE_SIZE = 24;
  const wait = Park.utils.rateLimiter(250);

  const CATEGORIES = {
    7: 'Cosplay',
    2: 'Japan',
    11: 'Korea',
    42: 'China',
    1984: 'Thailand',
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

  function coverOf(post) {
    const embedded = post && post._embedded && post._embedded['wp:featuredmedia'];
    const media = embedded && embedded[0];
    let url = media && media.source_url;
    if (!url && post && post.rttpg_featured_image_url) {
      const full = post.rttpg_featured_image_url.full;
      if (Array.isArray(full)) url = full[0];
    }
    return absolute(url);
  }

  function categoryOf(post) {
    const ids = Array.isArray(post && post.categories) ? post.categories : [];
    return ids.map(function (id) { return CATEGORIES[id] || ''; }).filter(Boolean).join(' · ');
  }

  function itemOf(post) {
    if (!post || !post.id) return null;
    const title = textOf(post.title && post.title.rendered);
    if (!title) return null;
    const item = {
      id: String(post.id),
      title: title,
      cover: coverOf(post),
      uploaded: String(post.date || ''),
    };
    const category = categoryOf(post);
    if (category) item.category = category;
    return item;
  }

  async function requestList(source, params) {
    await wait();
    const response = await source.http.request({ url: API, params: params, timeout: 30000 });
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
      _fields: 'id,date,link,title,categories,featured_media,rttpg_featured_image_url',
    }, extra || {});
  }

  function feedCategory(key) {
    if (key === 'cosplay') return 7;
    if (key === 'japan') return 2;
    if (key === 'korea') return 11;
    if (key === 'china') return 42;
    if (key === 'thailand') return 1984;
    return 0;
  }

  function imagesOf(html) {
    const doc = Park.html.parse(String(html || ''));
    const images = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const raw = img.getAttribute('data-src') || img.getAttribute('src') || '';
      const url = absolute(Park.html.unescape(raw));
      if (!url || !/\/wp-content\/uploads\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      images.push(url);
    }
    return images;
  }

  function tagsOf(post) {
    const groups = (post && post._embedded && post._embedded['wp:term']) || [];
    const tags = [];
    const seen = new Set();
    for (const group of groups) {
      for (const term of group || []) {
        if (!term || term.taxonomy !== 'post_tag') continue;
        const name = textOf(term.name);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        tags.push({ name: name, keyword: name });
      }
    }
    return tags;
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
      params: {
        _embed: 'wp:term',
        _fields: 'id,date,link,title,content,categories,excerpt,_embedded',
      },
      timeout: 30000,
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
    key: 'everia',
    name: 'Everia',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#C86B85',
    description: 'Everia Club 写真图集，支持最新、Cosplay、日韩中等分类与搜索',
    homepage: BASE,
    domains: ['everia.club'],
    linkPatterns: ['everia\\.club/\\d{4}/\\d{2}/\\d{2}/[^/?#]+/'],
    idPattern: '^\\d+$',
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'cosplay', label: 'Cosplay' },
      { key: 'japan', label: '日本' },
      { key: 'korea', label: '韩国' },
      { key: 'china', label: '中国' },
      { key: 'thailand', label: '泰国' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const category = feedCategory(key);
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
      const tags = tagsOf(post);
      return {
        id: key,
        title: entry.title,
        cover: entry.images[0],
        pages: entry.images.length,
        url: absolute(post.link) || BASE + '/' + key,
        description: textOf(post.excerpt && post.excerpt.rendered),
        authors: [],
        uploaded: String(post.date || ''),
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags }] : [],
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
