/* BuonDua（buondua.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://buondua.com';
  const PAGE_SIZE = 20;
  const wait = Park.utils.rateLimiter(280);
  const cache = new Map();

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function validId(value) {
    const id = String(value || '').trim().replace(/^\/+|\/+$/g, '');
    if (!id || id.length > 260 || /[?#\s\\]/.test(id) || id.includes('://')) {
      throw Park.error('NOT_FOUND', '图集编号无效');
    }
    return id;
  }

  function absolute(raw) {
    const text = String(raw || '').trim();
    if (!text || /^data:/i.test(text)) return '';
    try {
      const u = new URL(text, BASE + '/');
      return u.protocol === 'https:' ? u.href : '';
    } catch (_) { return ''; }
  }

  async function loadHtml(source, url) {
    await wait();
    const res = await source.http.get(url, {
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
      timeout: 25000,
    });
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(res.body || '');
  }

  function parseCards(doc) {
    const map = new Map();
    const order = [];
    for (const a of doc.querySelectorAll('.items-row a.item-link[href], .blog a.item-link[href], a.item-link[href]')) {
      const href = String(a.getAttribute('href') || '').trim();
      if (!href || href === '/' || href.startsWith('/hot') || href.startsWith('/tag/') || href.startsWith('/collection')) continue;
      let path;
      try { path = new URL(href, BASE + '/').pathname.replace(/^\/+|\/+$/g, ''); } catch (_) { continue; }
      if (!path || !/-\d+$/.test(path)) continue;
      let entry = map.get(path);
      if (!entry) {
        entry = { id: path, title: '', cover: '' };
        map.set(path, entry);
        order.push(entry);
      }
      const img = a.querySelector('img');
      if (img && !entry.cover) {
        entry.cover = absolute(img.getAttribute('data-src') || img.getAttribute('src'));
      }
      const t = textOf(a) || String(a.getAttribute('title') || '').trim() || (img ? String(img.getAttribute('alt') || '').trim() : '');
      if (t && t.length > entry.title.length) entry.title = t;
    }
    return order.filter(function (e) { return e.title; }).map(function (e) {
      const pMatch = /\((\d+)\s*photos/i.exec(e.title);
      const item = { id: e.id, title: e.title, cover: e.cover };
      if (pMatch) item.pages = Number(pMatch[1]);
      return item;
    });
  }

  function hasNextPage(doc) {
    const next = doc.querySelector('a.pagination-next[href], a[rel="next"][href]');
    if (!next) return false;
    const href = String(next.getAttribute('href') || '');
    return !!href && !/^javascript:/i.test(href);
  }

  function extractImages(doc) {
    const urls = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll('.article-fulltext img')) {
      const url = absolute(img.getAttribute('data-src') || img.getAttribute('src'));
      if (!url || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;

    const url = BASE + '/' + key;
    const html = await loadHtml(source, url);
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('.article-header h1, h1'));
    if (!title) throw Park.error('NOT_FOUND', '图集不存在');
    const firstImages = extractImages(doc);
    let maxPage = 1;
    for (const a of doc.querySelectorAll('.pagination-list a[href*="page="], .pagination a[href*="page="]')) {
      const m = /[?&]page=(\d+)/.exec(String(a.getAttribute('href') || ''));
      if (m && Number(m[1]) > maxPage) maxPage = Number(m[1]);
    }
    const tags = [];
    const seenTags = new Set();
    for (const a of doc.querySelectorAll('.article-tags a, .tags a')) {
      const name = textOf(a).replace(/^#/, '').trim();
      if (!name || seenTags.has(name)) continue;
      seenTags.add(name);
      tags.push({ name: name, keyword: name });
    }
    const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(textOf(doc.querySelector('.article-info, small')));
    const entry = {
      id: key,
      title: title,
      url: url,
      cover: firstImages[0] || '',
      firstImages: firstImages,
      maxPage: Math.min(maxPage, 40),
      tags: tags,
      uploaded: dateMatch ? dateMatch[1] : '',
      allImages: maxPage <= 1 ? firstImages : null,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'buondua',
    name: 'BuonDua',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#F43F5E',
    description: 'BuonDua 中日韩 Coser 与亚洲高清写真合集，支持最新、热门、搜索与整套多页原图加载',
    homepage: BASE,
    domains: ['buondua.com'],
    linkPatterns: ['buondua\\.com/([^/?#]+-\\d+)'],
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'hot', label: '热门' },
    ],
    i18n: {
      'zh-Hant': { '最新': '最新', '热门': '熱門' },
      'en': { '最新': 'Latest', '热门': 'Hot' },
    },

    async feed(key, { page = 1 } = {}) {
      const n = pageOf(page);
      const start = (n - 1) * PAGE_SIZE;
      let url;
      if (key === 'latest') url = start ? BASE + '/?start=' + start : BASE + '/';
      else if (key === 'hot') url = start ? BASE + '/hot?start=' + start : BASE + '/hot';
      else throw Park.error('CONFIG', '未知列表');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseCards(doc), page: n, hasNext: hasNextPage(doc) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const start = (n - 1) * PAGE_SIZE;
      const url = BASE + '/?search=' + encodeURIComponent(term) + (start ? '&start=' + start : '');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseCards(doc), page: n, hasNext: hasNextPage(doc) };
    },

    async detail(id) {
      const entry = await loadDetail(this, id);
      return {
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        url: entry.url,
        description: '',
        authors: [],
        uploaded: entry.uploaded,
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
        chapters: null,
        singleChapterId: '_',
        thumbnails: entry.firstImages.slice(0, 6),
      };
    },

    async chapter(id) {
      const entry = await loadDetail(this, id);
      if (entry.allImages && entry.allImages.length) {
        return { pages: entry.allImages.map(function (u) { return { url: u }; }) };
      }
      const extraPages = [];
      for (let p = 2; p <= entry.maxPage; p += 1) extraPages.push(p);
      const self = this;
      const pageResults = await Park.utils.mapLimit(extraPages, 4, async function (p) {
        const html = await loadHtml(self, entry.url + '?page=' + p);
        return extractImages(Park.html.parse(html));
      });
      const all = [];
      const seen = new Set();
      for (const list of [entry.firstImages].concat(pageResults)) {
        for (const u of list) {
          if (seen.has(u)) continue;
          seen.add(u);
          all.push(u);
        }
      }
      if (!all.length) throw Park.error('PARSE', '未解析到图集图片');
      entry.allImages = all;
      return { pages: all.map(function (u) { return { url: u }; }) };
    },
  });
})();
