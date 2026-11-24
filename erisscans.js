/* Eris Scans（erisscans.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://erisscans.com';
  const IMG = 'https://i0.wp.com/cdn.meowing.org/uploads/';
  const CDN = 'https://cdn.meowing.org/uploads/';
  const PAGE_SIZE = 24;
  const TTL = 10 * 60 * 1000;
  const wait = Park.utils.rateLimiter(250);
  const cache = { latest: null, catalog: null };

  const HEX = /^[0-9a-f]{6,16}$/;

  function isId(value) {
    return HEX.test(String(value || '').trim());
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function richText(node) {
    if (!node) return '';
    let out = '';
    (function walk(parent) {
      for (const child of parent.childNodes) {
        if (child.nodeType === 3) {
          out += child.nodeValue;
        } else if (child.nodeType === 1) {
          const tag = String(child.tagName || '').toUpperCase();
          if (tag === 'BR') out += '\n';
          else if (tag === 'P' || tag === 'DIV') {
            out += '\n';
            walk(child);
            out += '\n';
          } else {
            walk(child);
          }
        }
      }
    })(node);
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  }

  function seriesId(href) {
    const m = /^\/series\/([0-9a-f]{6,16})\/?$/.exec(String(href || '').trim());
    return m ? m[1] : '';
  }

  function chapterId(href, series) {
    const m = /^\/chapter\/([0-9a-f]{6,16})-([0-9a-f]{6,16})\/$/.exec(String(href || '').trim());
    if (!m || m[1] !== series) return '';
    return m[2];
  }

  function coverFromStyle(style) {
    const m = /url\((['"]?)([^)'"]+)\1\)/.exec(String(style || ''));
    return m ? m[2].trim() : '';
  }

  function sized(url, width) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.indexOf('wp.com/') < 0) return raw;
    try {
      const u = new URL(raw, BASE + '/');
      u.searchParams.set('w', String(width));
      return u.href;
    } catch (_) {
      return raw;
    }
  }

  function imageUrl(uid) {
    return IMG + String(uid || '').replace(/^\/+/, '');
  }

  function meta(doc, property) {
    const node = doc.querySelector('meta[property="' + property + '"]');
    return node ? String(node.getAttribute('content') || '').trim() : '';
  }

  async function load(source, path) {
    await wait();
    const response = await source.http.get(BASE + path);
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return Park.html.parse(response.body || '');
  }

  function fresh(entry) {
    return entry && Date.now() - entry.time < TTL ? entry.items : null;
  }

  /* ---------------- 最近更新（/latest/） ---------------- */

  async function latestItems(source) {
    const cached = fresh(cache.latest);
    if (cached) return cached;
    const doc = await load(source, '/latest/');
    const items = [];
    const seen = new Set();
    for (const el of doc.querySelectorAll('.latest-poster')) {
      const link = el.querySelector('a[href^="/series/"]');
      const id = seriesId(link && link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const title = textOf(el.querySelector('h3')) || String((link && link.getAttribute('alt')) || '');
      if (!title) continue;
      const cover = coverFromStyle(link && link.getAttribute('style'));
      const chapter = el.querySelector('a[href^="/chapter/"]');
      const type = textOf(el.querySelector('span.capitalize'));
      const item = { id: id, title: title, cover: sized(cover, 320) };
      if (chapter) {
        const name = String(chapter.getAttribute('title') || textOf(chapter.querySelector('.truncate')) || '').trim();
        const date = String(chapter.getAttribute('d') || '').trim();
        item.subtitle = name && date ? name + ' · ' + date : name || date;
      } else if (type) {
        item.subtitle = type;
      }
      if (type) item.badge = type.toUpperCase();
      seen.add(id);
      items.push(item);
    }
    if (!items.length) throw Park.error('PARSE', '未解析到作品列表');
    cache.latest = { time: Date.now(), items: items };
    return items;
  }

  /* ---------------- 全部作品（/series/ 与 /search_series） ---------------- */

  function parseCatalog(doc) {
    const items = [];
    const seen = new Set();
    for (const el of doc.querySelectorAll('button[data-type]')) {
      const link = el.querySelector('a[href^="/series/"]');
      const id = seriesId(link && link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const title = String(el.getAttribute('alt') || textOf(el.querySelector('h3')) || '').trim();
      if (!title) continue;
      const bg = el.querySelector('[style*="background-image"]');
      const cover = sized(coverFromStyle(bg && bg.getAttribute('style')), 320);
      const type = String(el.getAttribute('data-type') || '').trim();
      const status = String(el.getAttribute('data-status') || '').trim();
      const tags = [];
      try {
        const raw = JSON.parse(el.getAttribute('tags') || '[]');
        if (Array.isArray(raw)) {
          for (const tag of raw) {
            if (typeof tag === 'string' && tag.trim()) tags.push(tag.trim());
          }
        }
      } catch (_) { /* 忽略站点异常标签 */ }
      const item = { id: id, title: title, cover: cover, tags: tags };
      const sub = [];
      if (type) sub.push(type);
      if (status) sub.push(status);
      if (sub.length) item.subtitle = sub.join(' · ');
      if (type) item.badge = type.toUpperCase();
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  async function catalogItems(source) {
    const cached = fresh(cache.catalog);
    if (cached) return cached;
    const doc = await load(source, '/series/');
    const items = parseCatalog(doc);
    if (!items.length) throw Park.error('PARSE', '未解析到作品列表');
    cache.catalog = { time: Date.now(), items: items };
    return items;
  }

  function workPage(items, page) {
    const n = Math.max(1, Math.floor(Number(page) || 1));
    const start = (n - 1) * PAGE_SIZE;
    return {
      items: items.slice(start, start + PAGE_SIZE),
      page: n,
      hasNext: start + PAGE_SIZE < items.length,
    };
  }

  /* ---------------- 详情 ---------------- */

  function labeled(doc, label) {
    const wanted = label.toLowerCase();
    for (const span of doc.querySelectorAll('span')) {
      if (textOf(span).toLowerCase() !== wanted) continue;
      const box = span.parentElement;
      const value = textOf(box && box.nextElementSibling);
      if (value) return value;
    }
    return '';
  }

  Park.register({
    key: 'erisscans',
    name: 'Eris Scans',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'doujin',
    color: '#5865F2',
    description: 'Eris Scans 英文韩漫与漫画，支持最近更新、全部作品与搜索',
    homepage: BASE,
    domains: ['erisscans.com'],
    linkPatterns: [
      'erisscans\\.com/series/([0-9a-f]{6,16})',
      'erisscans\\.com/chapter/([0-9a-f]{6,16})-',
    ],
    idPattern: '^[0-9a-f]{6,16}$',
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最近更新' },
      { key: 'all', label: '全部作品' },
    ],

    async feed(key, { page }) {
      const items = key === 'all' ? await catalogItems(this) : await latestItems(this);
      return workPage(items, page);
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim().toLowerCase();
      if (!term) return { items: [], page: 1, hasNext: false };
      const catalog = await catalogItems(this);
      const matched = [];
      for (const item of catalog) {
        const haystack = (item.title + ' ' + item.tags.join(' ')).toLowerCase();
        if (haystack.indexOf(term) < 0) continue;
        let score = 3;
        const title = item.title.toLowerCase();
        if (title === term) score = 0;
        else if (title.indexOf(term) === 0) score = 1;
        else if (title.indexOf(term) >= 0) score = 2;
        matched.push({ item: item, score: score });
      }
      matched.sort(function (a, b) { return a.score - b.score; });
      return workPage(matched.map(function (m) { return m.item; }), page);
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!isId(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const doc = await load(this, '/series/' + key + '/');
      const title = textOf(doc.querySelector('h1')) || meta(doc, 'og:title');
      if (!title) throw Park.error('NOT_FOUND', '作品不存在');
      const cover = sized(meta(doc, 'og:image'), 400);
      let description = richText(doc.querySelector('#expand_content p'));
      const alt = [];
      for (const span of doc.querySelectorAll('#expand_content span.text-md')) {
        const name = textOf(span);
        if (name && alt.indexOf(name) < 0) alt.push(name);
      }
      if (alt.length) description = (description ? description + '\n\n' : '') + '别名：' + alt.join(' / ');
      const tags = [];
      const tagSeen = new Set();
      for (const link of doc.querySelectorAll('a[href^="/series/?genre="]')) {
        const name = textOf(link).replace(/,$/, '').trim();
        if (!name || tagSeen.has(name)) continue;
        tagSeen.add(name);
        tags.push({ name: name, keyword: name });
      }
      const chapters = [];
      const chapterSeen = new Set();
      for (const link of doc.querySelectorAll('#chapters a[href^="/chapter/"]')) {
        const cid = chapterId(link.getAttribute('href'), key);
        if (!cid || chapterSeen.has(cid)) continue;
        chapterSeen.add(cid);
        const name = String(link.getAttribute('title') || textOf(link.querySelector('.truncate')) || '').trim();
        const locked = !!link.querySelector('img[src*="lock.svg"]');
        chapters.push({ id: cid, title: (name || 'Chapter ' + cid) + (locked ? '（付费）' : '') });
      }
      chapters.reverse();
      const type = labeled(doc, 'Type');
      const status = labeled(doc, 'Status');
      return {
        id: key,
        title: title,
        cover: cover,
        url: BASE + '/series/' + key + '/',
        description: description,
        authors: [],
        subtitle: status,
        badge: type ? type.toUpperCase() : '',
        tags: tags.length ? [{ namespace: 'tag', label: '分类', tags: tags }] : [],
        chapters: chapters.length ? chapters : null,
      };
    },

    async chapter(id, chapterId) {
      const key = String(id || '').trim();
      const cid = String(chapterId || '').trim();
      if (!isId(key) || !isId(cid)) throw Park.error('NOT_FOUND', '章节不存在');
      const doc = await load(this, '/chapter/' + key + '-' + cid + '/');
      const pages = [];
      const seen = new Set();
      for (const img of doc.querySelectorAll('img.myImage[uid]')) {
        const uid = String(img.getAttribute('uid') || '').trim();
        if (!uid || seen.has(uid)) continue;
        seen.add(uid);
        pages.push({ url: imageUrl(uid), fallbacks: [CDN + uid] });
      }
      if (!pages.length) {
        const text = textOf(doc.body).toLowerCase();
        if (text.indexOf('early access') >= 0 || text.indexOf('sign in') >= 0) {
          throw Park.error('UNSUPPORTED', '该章节需要登录并付费解锁后才能阅读');
        }
        throw Park.error('PARSE', '未解析到章节图片');
      }
      return { pages: pages };
    },
  });
})();