/* Gallery Epic (galleryepic.xyz) —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://galleryepic.xyz';
  const CDN = 'https://static.galleryepic.xyz/image/';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function feedUrl(page) {
    const n = Math.max(1, Math.floor(Number(page) || 1));
    return n === 1 ? BASE + '/en/cosplays' : BASE + '/en/cosplays/' + n;
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(response.body || '');
  }

  function cardOf(link) {
    let node = link.parentElement;
    for (let i = 0; i < 3 && node; i += 1) {
      if (node.querySelector && node.querySelector('a[href^="/en/coser/"]')) return node;
      node = node.parentElement;
    }
    return link.parentElement;
  }

  function parseItems(doc) {
    const items = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href^="/en/cosplay/"]')) {
      const href = String(link.getAttribute('href') || '').trim();
      const match = /^\/en\/cosplay\/(\d+)$/.exec(href);
      if (!match) continue;
      const id = match[1];
      if (seen.has(id)) continue;
      const title = textOf(link.querySelector('h3'));
      if (!title) continue;
      const img = link.querySelector('img[src]');
      const item = {
        id: id,
        title: title,
        cover: img ? absolute(img.getAttribute('src')) : '',
      };
      const parody = textOf(link.querySelector('p.text-muted-foreground'));
      const card = cardOf(link);
      const coser = card ? textOf(card.querySelector('a[href^="/en/coser/"] h3')) : '';
      const subtitle = [];
      if (coser) subtitle.push(coser);
      if (parody) subtitle.push(parody);
      if (subtitle.length) item.subtitle = subtitle.join(' · ');
      const countText = textOf(link.querySelector('p.absolute'));
      const countMatch = /(\d+)\s*P/i.exec(countText);
      if (countMatch) item.pages = Number(countMatch[1]);
      item.coverAspect = 0.75;
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    const next = doc.querySelector('a[aria-label="Go to next page"]');
    if (!next) return false;
    const disabled = String(next.getAttribute('aria-disabled') || '').toLowerCase();
    if (disabled === 'true') return false;
    const href = String(next.getAttribute('href') || '');
    if (href && href.indexOf('/en/cosplays/' + (page + 1)) >= 0) return true;
    return true;
  }

  function parseDetailPage(html) {
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('h1'));
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const meta = doc.querySelector('meta[name="description"]');
    const description = meta ? String(meta.getAttribute('content') || '').trim() : '';
    const images = imagesFromPayload(html).map(function (uuid) { return CDN + uuid; });
    if (!images.length) throw Park.error('PARSE', '未解析到图集图片');
    const labels = {
      'Cosplayer': { namespace: 'coser', label: 'Coser' },
      'Character': { namespace: 'character', label: '角色' },
      'Series': { namespace: 'series', label: '系列' },
      'Event': { namespace: 'event', label: '活动' },
    };
    const groups = [];
    for (const dt of doc.querySelectorAll('dl dt')) {
      const group = labels[textOf(dt)];
      if (!group) continue;
      const dd = dt.nextElementSibling;
      if (!dd) continue;
      const tags = [];
      for (const tag of dd.querySelectorAll('a')) {
        const value = textOf(tag);
        if (value) tags.push({ name: value });
      }
      if (!tags.length) {
        const value = textOf(dd);
        if (value) tags.push({ name: value });
      }
      if (tags.length) groups.push({ namespace: group.namespace, label: group.label, tags: tags });
    }
    return { title: title, description: description, images: images, tags: groups };
  }

  function imagesFromPayload(html) {
    const marker = 'images\\":[';
    let best = [];
    let from = 0;
    while (true) {
      const at = html.indexOf(marker, from);
      if (at < 0) break;
      const start = at + marker.length;
      const end = html.indexOf(']', start);
      if (end < 0) break;
      const chunk = html.slice(start, end);
      const ids = [];
      const re = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
      let match;
      while ((match = re.exec(chunk))) ids.push(match[0]);
      if (ids.length > best.length) best = ids;
      from = end + 1;
    }
    return best;
  }

  async function loadDetail(source, id) {
    const cached = cache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 10 * 60 * 1000) {
      cache.delete(id);
      cache.set(id, cached);
      return cached;
    }
    const html = await loadHtml(source, BASE + '/en/cosplay/' + id);
    const entry = parseDetailPage(html);
    entry.time = now;
    cache.set(id, entry);
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'galleryepic',
    name: 'Gallery Epic',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'gallery',
    color: '#7C3AED',
    description: 'Gallery Epic 欧美 Cosplay 写真套图，支持最新与作品详情',
    homepage: BASE,
    domains: ['galleryepic.xyz'],
    linkPatterns: ['galleryepic\\.xyz/en/cosplay/(\\d+)'],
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
      let html;
      try {
        html = await loadHtml(this, feedUrl(n));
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
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      return {
        id: key,
        title: entry.title,
        cover: entry.images[0],
        pages: entry.images.length,
        url: BASE + '/en/cosplay/' + key,
        description: entry.description,
        authors: [],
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
