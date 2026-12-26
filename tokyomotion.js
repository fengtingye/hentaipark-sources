/* TokyoMotion（www.tokyomotion.net）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://www.tokyomotion.net';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^\d{1,12}$/.test(id)) throw Park.error('NOT_FOUND', '视频编号无效');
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

  function parseDuration(raw) {
    const parts = String(raw || '').trim().split(':').map(function (p) { return Number(p.replace(/[^\d]/g, '')); });
    if (!parts.length || parts.some(function (n) { return !Number.isFinite(n); })) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'ja,zh-CN;q=0.9,en;q=0.8',
      },
      timeout: 25000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(response.body || '');
  }

  function parseList(doc) {
    const items = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/video/"]')) {
      const href = String(a.getAttribute('href') || '');
      const m = /\/video\/(\d+)/.exec(href);
      if (!m || seen.has(m[1])) continue;
      const img = a.querySelector('img');
      if (!img) continue;
      const card = a.closest('.well, .col-sm-6, .col-md-4, .video-item') || a.parentElement || a;
      const title = String(img.getAttribute('title') || img.getAttribute('alt') || '').trim() ||
        textOf(card.querySelector('.video-title, .title-truncate, h4, h5')) ||
        String(a.getAttribute('title') || '').trim();
      if (!title) continue;
      const cover = absolute(img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src'));
      const durText = textOf(card.querySelector('.duration, .video-duration'));
      const viewsText = textOf(card.querySelector('.video-views'));
      const views = Number(viewsText.replace(/[^\d]/g, '')) || 0;
      const isHd = !!card.querySelector('.hd-text-icon, .hd');
      const item = {
        id: m[1],
        title: title,
        cover: cover,
        coverAspect: 16 / 9,
        mediaKind: 'video',
        language: 'ja',
      };
      const dur = parseDuration(durText);
      if (dur > 0) item.duration = String(dur);
      if (views > 0) item.views = views;
      if (isHd) item.badge = 'HD';
      seen.add(m[1]);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    const next = doc.querySelector('a.prevnext[href], ul.pagination a[href*="page=' + (page + 1) + '"]');
    if (!next) return false;
    const href = String(next.getAttribute('href') || '');
    return href.indexOf('page=' + (page + 1)) >= 0 || /»|Next|次/i.test(textOf(next));
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 5 * 60 * 1000) return hit.value;

    const html = await loadHtml(source, BASE + '/video/' + key);
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('h3.hidden-xs, h1, .panel-title, meta[property="og:title"]')) ||
      String((doc.querySelector('meta[property="og:title"]') && doc.querySelector('meta[property="og:title"]').getAttribute('content')) || '').replace(/\s*-\s*TOKYO Motion.*$/i, '').trim();
    if (!title) throw Park.error('NOT_FOUND', '视频不存在');
    const cover = absolute(
      (doc.querySelector('video') && doc.querySelector('video').getAttribute('poster')) ||
      (doc.querySelector('meta[property="og:image"]') && doc.querySelector('meta[property="og:image"]').getAttribute('content')) ||
      ''
    );
    const desc = String((doc.querySelector('meta[name="description"]') && doc.querySelector('meta[name="description"]').getAttribute('content')) || '').trim();
    const author = textOf(doc.querySelector('a[href*="/user/"]'));
    const tags = [];
    const seenTags = new Set();
    for (const a of doc.querySelectorAll('a[href*="/search?search_query="], a.tag')) {
      const name = textOf(a);
      if (!name || seenTags.has(name)) continue;
      seenTags.add(name);
      tags.push({ name: name, keyword: name });
    }
    const sources = [];
    for (const srcEl of doc.querySelectorAll('video source[src]')) {
      const url = absolute(srcEl.getAttribute('src'));
      if (!url) continue;
      const label = String(srcEl.getAttribute('title') || srcEl.getAttribute('label') || '').trim() || 'MP4';
      const isHd = /hd|720|1080/i.test(label) || /\/hd\//i.test(url);
      sources.push({
        url: url,
        label: isHd ? '720P' : '480P',
        quality: isHd ? 720 : 480,
        preferred: isHd,
      });
    }
    if (sources.length && !sources.some(function (s) { return s.preferred; })) sources[0].preferred = true;
    const entry = {
      id: key,
      title: title,
      cover: cover,
      description: desc,
      authors: author ? [author] : [],
      tags: tags,
      sources: sources,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'tokyomotion',
    name: 'TokyoMotion',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'video',
    category: 'adult',
    language: 'ja',
    color: '#EC4899',
    description: 'TokyoMotion 日本素人与 UGC 视频站，支持最新、热门、高清与双清晰度 MP4 原生播放',
    homepage: BASE,
    domains: ['tokyomotion.net'],
    linkPatterns: ['tokyomotion\\.net/video/(\\d+)'],
    idPattern: '^(\\d{1,12})$',
    imageHeaders: { Referer: BASE + '/' },
    media: { mode: 'native', scope: 'session', origin: BASE },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'popular',
    feeds: [
      { key: 'popular', label: '本周热门' },
      { key: 'latest', label: '最新上传' },
      { key: 'toprated', label: '最高评分' },
      { key: 'hd', label: '高清视频' },
    ],
    searchHint: '支持日文或英文关键词搜索',
    i18n: {
      'zh-Hant': { '本周热门': '本週熱門', '最新上传': '最新上傳', '最高评分': '最高評分', '高清视频': '高清影片' },
      'en': { '本周热门': 'Popular', '最新上传': 'Latest', '最高评分': 'Top Rated', '高清视频': 'HD' },
    },

    async feed(key, { page = 1 } = {}) {
      const n = pageOf(page);
      const urlMap = {
        popular: BASE + '/videos?o=mv&t=w&page=' + n,
        latest: BASE + '/videos?o=mr&page=' + n,
        toprated: BASE + '/videos?o=tr&t=w&page=' + n,
        hd: BASE + '/videos?o=mr&hd=1&page=' + n,
      };
      const url = urlMap[key];
      if (!url) throw Park.error('CONFIG', '未知列表');
      const html = await loadHtml(this, url);
      const doc = Park.html.parse(html);
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + '/search?search_query=' + encodeURIComponent(term) + '&search_type=videos&page=' + n;
      const html = await loadHtml(this, url);
      const doc = Park.html.parse(html);
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async detail(id) {
      const entry = await loadDetail(this, id);
      return {
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        coverAspect: 16 / 9,
        url: BASE + '/video/' + entry.id,
        description: entry.description,
        authors: entry.authors,
        mediaKind: 'video',
        language: 'ja',
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
        chapters: null,
        singleChapterId: '_',
      };
    },

    async videos(id) {
      const entry = await loadDetail(this, id);
      if (!entry.sources.length) throw Park.error('UNSUPPORTED', '未找到可播放的视频地址');
      const resolved = [];
      for (const s of entry.sources) {
        let playUrl = s.url;
        try {
          const hop = await this.http.request({
            url: s.url,
            method: 'HEAD',
            headers: { Referer: BASE + '/video/' + entry.id },
            followRedirects: false,
            timeout: 15000,
          });
          const loc = hop && hop.headers && (hop.headers.location || hop.headers.Location);
          if (loc && /^https:\/\//i.test(loc)) playUrl = loc;
        } catch (_) { /* 保留原地址交由会话重定向 */ }
        resolved.push({
          label: s.label,
          quality: s.quality,
          url: playUrl,
          format: 'mp4',
          preferred: s.preferred,
          headers: { Referer: BASE + '/' },
        });
      }
      resolved.sort(function (a, b) { return (b.quality || 0) - (a.quality || 0); });
      return resolved;
    },
  });
})();
