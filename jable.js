/* Jable —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://jable.vip';
  const wait = Park.utils.rateLimiter(350);
  const cache = new Map();

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/lazyload\.gif/i.test(raw)) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function idFromHref(href) {
    const match = /^\/vodplay\/(\d+-\d+-\d+)\/?$/.exec(String(href || '').trim());
    return match ? match[1] : '';
  }

  function feedUrl(key, page) {
    const n = Math.max(1, Math.floor(Number(page) || 1));
    const label = key === 'hot' ? 'hot' : 'new';
    return n === 1 ? BASE + '/label/' + label + '/' : BASE + '/label/' + label + '/page/' + n + '/';
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
      timeout: 20000,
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
    for (const box of doc.querySelectorAll('div.video-img-box')) {
      const link = box.querySelector('a[href^="/vodplay/"]');
      if (!link) continue;
      const id = idFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const title = textOf(box.querySelector('h6.title')) || textOf(link);
      if (!title) continue;
      const img = box.querySelector('img[data-src]') || box.querySelector('img[src]');
      const rawCover = img ? (img.getAttribute('data-src') || img.getAttribute('src')) : '';
      const spans = box.querySelectorAll('p.sub-title span');
      const item = {
        id: id,
        title: title,
        cover: absolute(rawCover),
        mediaKind: 'video',
      };
      if (spans.length > 0) {
        const views = Number(String(textOf(spans[0])).replace(/[^\d]/g, ''));
        if (views) item.views = views;
      }
      if (spans.length > 1) {
        const likes = Number(String(textOf(spans[1])).replace(/[^\d]/g, ''));
        if (likes) item.likes = likes;
      }
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    for (const link of doc.querySelectorAll('ul.pagination a[href]')) {
      if (String(link.getAttribute('href') || '').indexOf('/page/' + (page + 1) + '/') >= 0) return true;
    }
    return false;
  }

  function parsePlayer(html) {
    const at = html.indexOf('player_aaaa=');
    if (at < 0) return null;
    const start = html.indexOf('{', at);
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < html.length; i += 1) {
      const ch = html[i];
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
        if (depth === 0) {
          try { return JSON.parse(html.slice(start, i + 1)); } catch (_) { return null; }
        }
      }
    }
    return null;
  }

  function parseDetailPage(html) {
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('.video-info .info-header h4')) ||
      textOf(doc.querySelector('h1'));
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const meta = doc.querySelector('meta[name="description"]');
    const description = meta ? String(meta.getAttribute('content') || '').trim() : '';
    const header = textOf(doc.querySelector('.video-info .info-header h6'));
    const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(header);
    const uploaded = dateMatch ? dateMatch[1] : '';
    const tags = [];
    for (const link of doc.querySelectorAll('h5.tags a')) {
      const name = textOf(link);
      if (name) tags.push({ name: name, keyword: name });
    }
    const picMatch = /var\s+vod_pic\s*=\s*"([^"]*)"/.exec(html);
    const cover = picMatch ? absolute(picMatch[1]) : '';
    const player = parsePlayer(html);
    return {
      title: title,
      description: description,
      uploaded: uploaded,
      tags: tags,
      cover: cover,
      player: player,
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
    const html = await loadHtml(source, BASE + '/vodplay/' + id + '/');
    const value = parseDetailPage(html);
    cache.set(id, { value: value, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }

  Park.register({
    key: 'jable',
    name: 'Jable',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'jav',
    color: '#E11D48',
    description: 'Jable 成人影片，支持最新、热门与搜索',
    homepage: BASE,
    domains: ['jable.vip'],
    linkPatterns: ['jable\\.vip/vodplay/(\\d+-\\d+-\\d+)'],
    idPattern: '^(\\d+-\\d+-\\d+)$',
    media: { mode: 'browser', origin: BASE, domains: [] },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'new',
    feeds: [
      { key: 'new', label: '最新' },
      { key: 'hot', label: '热门' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      let html;
      try {
        html = await loadHtml(this, feedUrl(key, n));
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
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const url = BASE + '/vodsearch/' + encodeURIComponent(term) + '----------' + n + '---/';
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
      const key = String(id || '').trim();
      if (!/^\d+-\d+-\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      return {
        id: key,
        title: entry.title,
        cover: entry.cover,
        url: BASE + '/vodplay/' + key + '/',
        description: entry.description,
        authors: [],
        uploaded: entry.uploaded,
        mediaKind: 'video',
        tags: entry.tags.length ? [{ namespace: 'tag', label: '分类', tags: entry.tags }] : [],
        chapters: null,
      };
    },

    async videos(id) {
      const key = String(id || '').trim();
      if (!/^\d+-\d+-\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      const player = entry.player;
      if (!player || !player.url) throw Park.error('UNSUPPORTED', '未找到可播放的视频地址');
      if (player.encrypt && Number(player.encrypt) !== 0) {
        throw Park.error('UNSUPPORTED', '该视频使用加密播放，暂不支持');
      }
      const url = String(player.url || '').trim();
      if (!/\.m3u8(?:[?#]|$)/i.test(url)) {
        throw Park.error('UNSUPPORTED', '暂不支持该视频格式');
      }
      return [{
        label: '原画',
        url: url,
        format: 'hls',
        preferred: true,
        headers: { Referer: BASE + '/' },
      }];
    },
  });
})();
