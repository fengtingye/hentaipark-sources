/* KBJ.im（kbj.im）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://kbj.im';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(id)) throw Park.error('NOT_FOUND', '视频编号无效');
    return id;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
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
      headers: { Accept: 'text/html,application/xhtml+xml' },
      timeout: 25000,
    });
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(res.body || '');
  }

  function parseList(doc) {
    const items = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/posts/"]')) {
      const href = String(a.getAttribute('href') || '');
      const m = /\/posts\/([a-f0-9]{16,64})/i.exec(href);
      if (!m || seen.has(m[1])) continue;
      const img = a.querySelector('img');
      if (!img) continue;
      const card = a.closest('div.bg-gray-800, article, .card, li') || a.parentElement?.parentElement || a;
      const title = textOf(card.querySelector('h2, h3, .font-semibold, a[href*="/posts/"]:not(:has(img))')) ||
        String(img.getAttribute('alt') || a.getAttribute('title') || '').trim() ||
        ('KBJ ' + m[1].slice(0, 8));
      const cover = absolute(img.getAttribute('data-src') || img.getAttribute('src'));
      seen.add(m[1]);
      items.push({
        id: m[1],
        title: title,
        cover: cover,
        coverAspect: 16 / 9,
        mediaKind: 'video',
      });
    }
    return items;
  }

  function hasNextPage(doc, page) {
    for (const a of doc.querySelectorAll('a[href*="page="]')) {
      const href = String(a.getAttribute('href') || '');
      if (href.indexOf('page=' + (page + 1)) >= 0) return true;
    }
    return false;
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 5 * 60 * 1000) return hit.value;

    const url = BASE + '/posts/' + key;
    const html = await loadHtml(source, url);
    const doc = Park.html.parse(html);
    let title = textOf(doc.querySelector('h1, h2'));
    let cover = '';
    let uploaded = '';
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const ld = JSON.parse(script.textContent || '{}');
        if (ld.name && !title) title = String(ld.name).trim();
        if (ld.thumbnailUrl && !cover) cover = absolute(ld.thumbnailUrl);
        if (ld.uploadDate && !uploaded) uploaded = String(ld.uploadDate).slice(0, 10);
      } catch (_) {}
    }
    if (!title) throw Park.error('NOT_FOUND', '视频不存在');
    if (!cover) {
      const og = doc.querySelector('meta[property="og:image"]');
      if (og) cover = absolute(og.getAttribute('content'));
    }

    const tags = [];
    const seenTags = new Set();
    for (const a of doc.querySelectorAll('a[href*="/tags/"]')) {
      const name = textOf(a).replace(/^#/, '').trim();
      if (!name || seenTags.has(name)) continue;
      seenTags.add(name);
      tags.push({ name: name, keyword: name });
    }

    const directStreams = [];
    const embedUrls = [];
    const seenUrls = new Set();
    const callRe = /load(?:Embed|D)?Player\s*\(\s*[^,]+,\s*["'](https?:\/\/[^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/gi;
    let m;
    while ((m = callRe.exec(html))) {
      const target = absolute(m[1]);
      if (!target || seenUrls.has(target)) continue;
      seenUrls.add(target);
      const kind = String(m[2] || '').toLowerCase();
      if (kind !== 'iframe' && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(target)) {
        directStreams.push({
          url: target,
          format: /\.m3u8(?:[?#]|$)/i.test(target) ? 'hls' : 'mp4',
          label: '线路 ' + (directStreams.length + 1),
          preferred: directStreams.length === 0,
        });
      } else {
        embedUrls.push(target);
      }
    }
    const m3u8Match = /https?:\/\/[^"'\s<>]+\.m3u8(?:\?[^"'\s<>]*)?/i.exec(html);
    if (m3u8Match && !directStreams.length) {
      const u = absolute(m3u8Match[0]);
      if (u) directStreams.push({ url: u, format: 'hls', label: '原画', preferred: true });
    }

    const entry = {
      id: key,
      title: title,
      cover: cover,
      url: url,
      uploaded: uploaded,
      tags: tags,
      directStreams: directStreams,
      embedUrls: embedUrls,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'kbjim',
    name: 'KBJ.im',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'video',
    category: 'recording',
    color: '#8B5CF6',
    description: 'KBJ.im 韩国 BJ 主播录播，支持最新浏览、搜索、直链流解析与应用内网页播放',
    homepage: BASE,
    domains: ['kbj.im'],
    linkPatterns: ['kbj\\.im/posts/([a-f0-9]{16,64})'],
    idPattern: '^([a-f0-9]{16,64})$',
    imageHeaders: { Referer: BASE + '/' },
    media: { mode: 'native', scope: 'session', origin: BASE },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
    ],
    i18n: {
      'zh-Hant': { '最新': '最新' },
      'en': { '最新': 'Latest' },
    },

    async feed(key, { page = 1 } = {}) {
      if (key !== 'latest') throw Park.error('CONFIG', '未知列表');
      const n = pageOf(page);
      const url = n === 1 ? BASE + '/' : BASE + '/?page=' + n;
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + '/?q=' + encodeURIComponent(term) + (n > 1 ? '&page=' + n : '');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async detail(id) {
      const entry = await loadDetail(this, id);
      return {
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        coverAspect: 16 / 9,
        url: entry.url,
        description: '',
        authors: [],
        uploaded: entry.uploaded,
        mediaKind: 'video',
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
        chapters: null,
        singleChapterId: '_',
      };
    },

    async videos(id) {
      const entry = await loadDetail(this, id);
      if (!entry.directStreams.length) {
        throw Park.error('UNSUPPORTED', '该视频为第三方嵌入播放器，切换为应用内网页播放');
      }
      return entry.directStreams.map(function (s) {
        return {
          url: s.url,
          format: s.format,
          label: s.label,
          preferred: s.preferred,
          headers: { Referer: BASE + '/' },
        };
      });
    },

    async webVideo(id) {
      const entry = await loadDetail(this, id);
      const target = entry.embedUrls[0] || entry.url;
      const hosts = new Set(['kbj.im']);
      for (const u of [target].concat(entry.embedUrls)) {
        try { hosts.add(new URL(u).hostname); } catch (_) {}
      }
      const list = Array.from(hosts);
      return {
        url: target,
        navigationDomains: list,
        frameDomains: list,
      };
    },
  });
})();
