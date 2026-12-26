/* HStream（hstream.moe）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://hstream.moe';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function validId(value) {
    const id = String(value || '').trim().replace(/^\/+|\/+$/g, '');
    if (!id || id.length > 200 || !/^[a-z0-9][a-z0-9-]*$/i.test(id)) {
      throw Park.error('NOT_FOUND', '里番编号无效');
    }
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
    for (const a of doc.querySelectorAll('a[href*="/hentai/"]')) {
      const href = String(a.getAttribute('href') || '').trim();
      const m = /\/hentai\/([a-z0-9][a-z0-9-]*)(?:[/?#]|$)/i.exec(href);
      if (!m || seen.has(m[1])) continue;
      const img = a.querySelector('img');
      if (!img) continue;
      const cover = absolute(img.getAttribute('data-src') || img.getAttribute('src'));
      const fullText = textOf(a);
      const clean = function (s) {
        return String(s || '')
          .replace(/^(?:4k\s*\|\s*)?(?:FHD|HD)\s*\d*fps\s*/i, '')
          .replace(/\s+\d+(?:\.\d+)?[kKmM]?\s+\d+\s+\d+\s*$/, '')
          .trim();
      };
      const title = clean(img.getAttribute('alt')) || clean(fullText) || m[1].replace(/-/g, ' ');
      if (!title) continue;
      const is4k = /4k|2160/i.test(textOf(a));
      const item = {
        id: m[1],
        title: title,
        cover: cover,
        coverAspect: 16 / 9,
        mediaKind: 'video',
      };
      if (is4k) item.badge = '4K';
      seen.add(m[1]);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(html, page) {
    if (html.indexOf('wire:click="nextPage"') >= 0) return true;
    if (html.indexOf('wire:click="gotoPage(' + (page + 1) + ')"') >= 0) return true;
    return html.indexOf('page=' + (page + 1)) >= 0;
  }

  async function loadDetail(source, id) {
    const slug = validId(id);
    const now = Date.now();
    const hit = cache.get(slug);
    if (hit && now - hit.time < 5 * 60 * 1000) return hit.value;

    const url = BASE + '/hentai/' + slug;
    const html = await loadHtml(source, url);
    const doc = Park.html.parse(html);

    let title = '';
    let cover = '';
    let description = '';
    let uploaded = '';
    let views = 0;
    const tags = [];
    const seenTags = new Set();

    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const ld = JSON.parse(script.textContent || '{}');
        if (ld['@type'] === 'VideoObject') {
          if (ld.name) title = String(ld.name).trim();
          if (ld.thumbnailUrl) cover = absolute(ld.thumbnailUrl);
          if (ld.description) description = String(ld.description).trim();
          if (ld.uploadDate) uploaded = String(ld.uploadDate).slice(0, 10);
          if (ld.interactionStatistic && ld.interactionStatistic.userInteractionCount) {
            views = Number(ld.interactionStatistic.userInteractionCount) || 0;
          }
          if (Array.isArray(ld.genre)) {
            for (const g of ld.genre) {
              const name = String(g || '').trim();
              if (!name || seenTags.has(name)) continue;
              seenTags.add(name);
              tags.push({ name: name, keyword: name });
            }
          }
        }
      } catch (_) {}
    }

    if (!title) {
      title = textOf(doc.querySelector('h1')) || slug.replace(/-/g, ' ');
    }
    if (!cover) {
      const og = doc.querySelector('meta[property="og:image"]');
      if (og) cover = absolute(og.getAttribute('content'));
    }

    const eidInput = doc.querySelector('#e_id, input[name="e_id"]');
    const eid = eidInput ? String(eidInput.getAttribute('value') || '').trim() : '';

    const entry = {
      id: slug,
      eid: eid,
      title: title,
      cover: cover,
      url: url,
      description: description,
      uploaded: uploaded,
      views: views,
      tags: tags,
    };
    cache.set(slug, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'hstream',
    name: 'HStream',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'video',
    category: 'anime',
    color: '#BE123C',
    description: 'HStream 4K/FHD 高帧率补帧里番站，支持最新、热门、评分、搜索、原生直链播放与应用内网页播放',
    homepage: BASE,
    domains: ['hstream.moe'],
    linkPatterns: ['hstream\\.moe/hentai/([a-z0-9][a-z0-9-]*)'],
    idPattern: '^([a-z0-9][a-z0-9-]{2,180})$',
    imageHeaders: { Referer: BASE + '/' },
    media: { mode: 'native', scope: 'session', origin: BASE },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新上传' },
      { key: 'popular', label: '最多观看' },
      { key: 'released', label: '最新发售' },
    ],
    searchHint: '支持罗马音或英文作品名搜索',
    i18n: {
      'zh-Hant': { '最新上传': '最新上傳', '最多观看': '最多觀看', '最新发售': '最新發售' },
      'en': { '最新上传': 'Recently Uploaded', '最多观看': 'Most Viewed', '最新发售': 'Recently Released' },
    },

    async feed(key, { page = 1 } = {}) {
      const n = pageOf(page);
      const orderMap = {
        latest: 'recently-uploaded',
        popular: 'view-count',
        released: 'recently-released',
      };
      const order = orderMap[key];
      if (!order) throw Park.error('CONFIG', '未知列表');
      const url = BASE + '/search?order=' + order + '&page=' + n;
      const html = await loadHtml(this, url);
      const doc = Park.html.parse(html);
      return { items: parseList(doc), page: n, hasNext: hasNextPage(html, n) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + '/search?search=' + encodeURIComponent(term) + '&order=recently-uploaded&page=' + n;
      const html = await loadHtml(this, url);
      const doc = Park.html.parse(html);
      return { items: parseList(doc), page: n, hasNext: hasNextPage(html, n) };
    },

    async detail(id) {
      const entry = await loadDetail(this, id);
      return {
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        coverAspect: 16 / 9,
        url: entry.url,
        description: entry.description,
        authors: [],
        uploaded: entry.uploaded,
        views: entry.views || undefined,
        mediaKind: 'video',
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
        chapters: null,
        singleChapterId: '_',
      };
    },

    async videos(id) {
      const entry = await loadDetail(this, id);
      if (!entry.eid) throw Park.error('UNSUPPORTED', '未找到剧集播放编号，将使用应用内网页播放');
      const cookies = await this.cookies.get(BASE + '/');
      const xsrf = cookies && cookies['XSRF-TOKEN'] ? decodeURIComponent(cookies['XSRF-TOKEN']) : '';
      if (!xsrf) throw Park.error('UNSUPPORTED', '未获取到播放令牌，将使用应用内网页播放');
      await wait();
      const res = await this.http.post(BASE + '/player/api', {
        json: { episode_id: entry.eid },
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-XSRF-TOKEN': xsrf,
          Referer: entry.url,
          Origin: BASE,
        },
        timeout: 20000,
      });
      if (!res || !res.ok) throw Park.error('UNSUPPORTED', '播放接口暂不可用，将使用应用内网页播放');
      let data;
      try { data = JSON.parse(res.body || '{}'); } catch (_) {
        throw Park.error('UNSUPPORTED', '播放接口返回异常');
      }
      const streamUrl = String(data.stream_url || '').replace(/^\/+|\/+$/g, '');
      const domains = []
        .concat(Array.isArray(data.stream_domains) ? data.stream_domains : [])
        .concat(Array.isArray(data.asia_stream_domains) ? data.asia_stream_domains : []);
      if (!streamUrl || !domains.length) throw Park.error('UNSUPPORTED', '未解析到直链线路');

      const out = [];
      const seen = new Set();
      for (let i = 0; i < domains.length; i += 1) {
        const host = String(domains[i] || '').replace(/\/+$/, '');
        if (!/^https:\/\//i.test(host) || seen.has(host)) continue;
        seen.add(host);
        out.push({
          label: '720P 线路' + (out.length + 1),
          quality: 720,
          url: host + '/' + streamUrl + '/x264.720p.mp4',
          format: 'mp4',
          preferred: out.length === 0,
          headers: { Referer: BASE + '/' },
        });
      }
      if (!out.length) throw Park.error('UNSUPPORTED', '未解析到有效直链');
      return out;
    },

    async webVideo(id) {
      const entry = await loadDetail(this, id);
      return {
        url: entry.url,
        navigationDomains: ['hstream.moe'],
        frameDomains: ['hstream.moe'],
      };
    },
  });
})();
