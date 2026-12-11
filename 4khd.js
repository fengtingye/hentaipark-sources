/* 4KHD (www.4khd.com) —— HentaiPark source（实验性） */
(function () {
  'use strict';

  const BASE = 'https://www.4khd.com';
  const API = BASE + '/wp-json/wp/v2/posts';
  const PAGE_SIZE = 10;
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function textOf(value) {
    return Park.html.unescape(Park.html.strip(String(value || ''))).replace(/\s+/g, ' ').trim();
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function headerNumber(response, name) {
    const target = String(name || '').toLowerCase();
    for (const key of Object.keys(response.headers || {})) {
      if (key.toLowerCase() === target) {
        const value = String(response.headers[key] || '');
        if (/^\d+$/.test(value)) return Number(value);
      }
    }
    return null;
  }

  function imageFromTag(img) {
    const candidates = [];
    const srcset = img.getAttribute('data-srcset') || img.getAttribute('srcset');
    if (srcset) {
      const first = String(srcset).trim().split(',')[0].trim().split(/\s+/)[0];
      if (first) candidates.push(first);
    }
    candidates.push(img.getAttribute('data-original'));
    candidates.push(img.getAttribute('data-src'));
    candidates.push(img.getAttribute('src'));
    for (const raw of candidates) {
      const url = absolute(raw);
      if (!url) continue;
      if (!/\.(jpe?g|png|webp|gif|avif)(?:[?#]|$)/i.test(url)) continue;
      if (/logo|avatar|icon|emoji|spinner|lazyload|placeholder/i.test(url)) continue;
      return url;
    }
    return '';
  }

  function imagesFromPost(post) {
    const html = post && post.content && post.content.rendered ? String(post.content.rendered) : '';
    if (!html) return [];
    const doc = Park.html.parse(html);
    const out = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const url = imageFromTag(img);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
    return out;
  }

  function featuredImage(post) {
    const media = post && post._embedded && post._embedded['wp:featuredmedia'];
    const first = Array.isArray(media) ? media[0] : null;
    return first ? absolute(first.source_url) : '';
  }

  function listParams(page, extra) {
    return Object.assign({
      per_page: PAGE_SIZE,
      page: page,
      _embed: 'wp:featuredmedia',
      _fields: 'id,date,link,title,categories,content,_embedded',
    }, extra || {});
  }

  async function fetchJson(source, url, params) {
    await wait();
    const response = await source.http.get(url, {
      params: params,
      headers: { 'accept': 'application/json' },
      timeout: 25000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      if (status === 400 || status === 404) return { data: [], totalPages: null, status: status };
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
    }
    let data;
    try { data = response.json(); } catch (_) { throw Park.error('PARSE', '站点返回的数据无法解析'); }
    return { data: Array.isArray(data) ? data : [], totalPages: headerNumber(response, 'x-wp-totalpages'), status: response.status };
  }

  function itemFromPost(post) {
    const images = imagesFromPost(post);
    const title = textOf(post && post.title && post.title.rendered);
    if (!title || !images.length) return null;
    return {
      id: String(post.id),
      title: title,
      cover: featuredImage(post) || images[0],
      pages: images.length,
      uploaded: post.date ? String(post.date).slice(0, 10) : '',
    };
  }

  async function loadDetail(source, id) {
    const cached = cache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 10 * 60 * 1000) {
      cache.delete(id);
      cache.set(id, cached);
      return cached.value;
    }
    await wait();
    const response = await source.http.get(API + '/' + id, {
      params: { _embed: 'wp:term,wp:featuredmedia', _fields: 'id,date,link,title,content,categories,excerpt,_embedded' },
      headers: { 'accept': 'application/json' },
      timeout: 25000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    let post;
    try { post = response.json(); } catch (_) { throw Park.error('PARSE', '站点返回的数据无法解析'); }
    const images = imagesFromPost(post);
    if (!images.length) throw Park.error('PARSE', '未解析到图集图片');
    const groups = [];
    const terms = post && post._embedded && post._embedded['wp:term'];
    if (Array.isArray(terms)) {
      const categories = [];
      const tags = [];
      for (const group of terms) {
        if (!Array.isArray(group)) continue;
        for (const term of group) {
          if (!term || !term.name) continue;
          if (term.taxonomy === 'post_tag') tags.push({ name: textOf(term.name), keyword: textOf(term.name) });
          else categories.push({ name: textOf(term.name) });
        }
      }
      if (categories.length) groups.push({ namespace: 'category', label: '分类', tags: categories });
      if (tags.length) groups.push({ namespace: 'tag', label: '标签', tags: tags });
    }
    const value = {
      title: textOf(post.title && post.title.rendered),
      images: images,
      description: textOf(post.excerpt && post.excerpt.rendered),
      url: post.link ? absolute(post.link) : BASE + '/?p=' + id,
      uploaded: post.date ? String(post.date).slice(0, 10) : '',
      tags: groups,
      time: now,
    };
    cache.set(id, { value: value, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }

  Park.register({
    key: '4khd',
    name: '4KHD',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#0EA5E9',
    description: '4KHD 高清写真图集（实验性：站点可能需代理访问）',
    homepage: BASE,
    domains: ['4khd.com'],
    linkPatterns: ['4khd\\.com/(?:\\?p=|archives/)?(\\d+)'],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const result = await fetchJson(this, API, listParams(n));
      const items = [];
      const seen = new Set();
      for (const post of result.data) {
        const item = itemFromPost(post);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return {
        items: items,
        page: n,
        hasNext: result.totalPages ? n < result.totalPages : result.data.length >= PAGE_SIZE,
      };
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const result = await fetchJson(this, API, listParams(n, { search: term }));
      const items = [];
      const seen = new Set();
      for (const post of result.data) {
        const item = itemFromPost(post);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return {
        items: items,
        page: n,
        hasNext: result.totalPages ? n < result.totalPages : result.data.length >= PAGE_SIZE,
      };
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      return {
        id: key,
        title: entry.title,
        cover: entry.images[0],
        pages: entry.images.length,
        url: entry.url,
        description: entry.description,
        authors: [],
        uploaded: entry.uploaded,
        tags: entry.tags,
        chapters: null,
        thumbnails: entry.images.slice(0, 6),
      };
    },

    async chapter(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      return { pages: entry.images.map(function (url) { return { url: url }; }) };
    },
  });
})();
