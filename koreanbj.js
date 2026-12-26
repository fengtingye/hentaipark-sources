/* KoreanBJ.org（koreanbj.org）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://koreanbj.org';
  const API = BASE + '/wp-json/wp/v2/posts';
  const PAGE_SIZE = 20;
  const wait = Park.utils.rateLimiter(280);
  const cache = new Map();

  const CATEGORIES = {
    1: 'Korean BJ',
    7524: 'AfreecaTV',
    10894: 'PandaTV',
    5278: 'Amateur',
  };

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^\d{1,12}$/.test(id)) throw Park.error('NOT_FOUND', '视频编号无效');
    return id;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function textOf(value) {
    return Park.html.unescape(Park.html.strip(String(value || ''))).replace(/\s+/g, ' ').trim();
  }

  function absolute(raw) {
    const text = String(raw || '').trim();
    if (!text || /^data:/i.test(text)) return '';
    try {
      const u = new URL(text, BASE + '/');
      return u.protocol === 'https:' ? u.href : '';
    } catch (_) { return ''; }
  }

  function headerNumber(response, name) {
    const target = String(name || '').toLowerCase();
    for (const k of Object.keys((response && response.headers) || {})) {
      if (k.toLowerCase() === target && /^\d+$/.test(String(response.headers[k] || ''))) {
        return Number(response.headers[k]);
      }
    }
    return null;
  }

  function coverOf(post) {
    const media = post && post._embedded && post._embedded['wp:featuredmedia'];
    const first = Array.isArray(media) ? media[0] : null;
    return first ? absolute(first.source_url) : '';
  }

  async function fetchWpList(source, params) {
    await wait();
    const res = await source.http.get(API, {
      params: Object.assign({
        per_page: PAGE_SIZE,
        _embed: 'wp:featuredmedia',
        _fields: 'id,date,link,title,categories,_embedded',
      }, params || {}),
      headers: { Accept: 'application/json' },
      timeout: 25000,
    });
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      if (status === 400 || status === 404) return { items: [], page: pageOf(params && params.page), hasNext: false };
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
    }
    let data;
    try { data = JSON.parse(res.body || '[]'); } catch (_) {
      throw Park.error('PARSE', '站点返回数据无法解析');
    }
    if (!Array.isArray(data)) throw Park.error('PARSE', '站点返回数据异常');
    const page = pageOf(params && params.page);
    const totalPages = headerNumber(res, 'x-wp-totalpages');
    const items = [];
    for (const p of data) {
      if (!p || !p.id) continue;
      const title = textOf(p.title && p.title.rendered);
      if (!title) continue;
      const cats = Array.isArray(p.categories) ? p.categories.map(function (c) { return CATEGORIES[c] || ''; }).filter(Boolean).join(' · ') : '';
      const item = {
        id: String(p.id),
        title: title,
        cover: coverOf(p),
        coverAspect: 16 / 9,
        uploaded: String(p.date || '').slice(0, 10),
        mediaKind: 'video',
      };
      if (cats) item.category = cats;
      items.push(item);
    }
    return {
      items: items,
      page: page,
      totalPages: totalPages || undefined,
      hasNext: totalPages !== null ? page < totalPages : data.length >= PAGE_SIZE,
    };
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 5 * 60 * 1000) return hit.value;

    await wait();
    const wpRes = await source.http.get(API + '/' + key, {
      params: { _embed: 'wp:featuredmedia,wp:term', _fields: 'id,date,link,title,categories,_embedded' },
      headers: { Accept: 'application/json' },
      timeout: 25000,
    });
    if (!wpRes || !wpRes.ok) {
      const status = wpRes ? wpRes.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    let post;
    try { post = JSON.parse(wpRes.body || '{}'); } catch (_) {
      throw Park.error('PARSE', '站点返回数据无法解析');
    }
    const title = textOf(post.title && post.title.rendered);
    if (!title) throw Park.error('NOT_FOUND', '视频不存在');
    const pageUrl = absolute(post.link) || (BASE + '/?p=' + key);

    const tags = [];
    const seenTags = new Set();
    const terms = post && post._embedded && post._embedded['wp:term'];
    if (Array.isArray(terms)) {
      for (const grp of terms) {
        for (const t of (Array.isArray(grp) ? grp : [])) {
          if (!t || !t.name) continue;
          const name = textOf(t.name);
          if (!name || seenTags.has(name)) continue;
          seenTags.add(name);
          tags.push({ name: name, keyword: name });
        }
      }
    }

    // 拉取详情页提取视频直链或嵌入播放器地址
    let directVideos = [];
    let embedUrl = '';
    let cover = coverOf(post);
    try {
      await wait();
      const htmlRes = await source.http.get(pageUrl, {
        headers: { Accept: 'text/html,application/xhtml+xml' },
        timeout: 25000,
      });
      if (htmlRes && htmlRes.ok && htmlRes.body) {
        const html = String(htmlRes.body);
        const doc = Park.html.parse(html);
        for (const iframe of doc.querySelectorAll('iframe[src]')) {
          const src = absolute(iframe.getAttribute('src'));
          if (!src || /google|doubleclick|exoclick|juicyads|trafficjunky|\/ads?\//i.test(src)) continue;
          if (!embedUrl) embedUrl = src;
          try {
            const u = new URL(src);
            const vParam = u.searchParams.get('v') || u.searchParams.get('url') || u.searchParams.get('file');
            if (vParam && /^https?:\/\//i.test(vParam)) {
              const vUrl = absolute(vParam);
              if (vUrl) {
                directVideos.push({
                  url: vUrl,
                  format: /\.m3u8(?:[?#]|$)/i.test(vUrl) ? 'hls' : 'mp4',
                  label: '原画',
                  preferred: true,
                });
              }
            }
            const poster = u.searchParams.get('poster');
            if (!cover && poster) cover = absolute(poster);
          } catch (_) {}
        }
        if (!directVideos.length) {
          const m = /https?:\/\/[^"'\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?/i.exec(html);
          if (m && !/trailers?\//i.test(m[0])) {
            const vUrl = absolute(m[0]);
            if (vUrl) {
              directVideos.push({
                url: vUrl,
                format: /\.m3u8(?:[?#]|$)/i.test(vUrl) ? 'hls' : 'mp4',
                label: '原画',
                preferred: true,
              });
            }
          }
        }
      }
    } catch (_) { /* 交由 webVideo 回退到详情页 */ }

    const entry = {
      id: key,
      title: title,
      cover: cover,
      url: pageUrl,
      uploaded: String(post.date || '').slice(0, 10),
      tags: tags,
      directVideos: directVideos,
      embedUrl: embedUrl || pageUrl,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'koreanbj',
    name: 'KoreanBJ',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'video',
    category: 'recording',
    color: '#F97316',
    description: 'KoreanBJ.org 韩国主播录播（WordPress 接口），支持分类、搜索、原生直链播放与网页回退',
    homepage: BASE,
    domains: ['koreanbj.org'],
    linkPatterns: ['koreanbj\\.org/\\?p=(\\d+)'],
    idPattern: '^(\\d{1,12})$',
    imageHeaders: { Referer: BASE + '/' },
    media: { mode: 'native', scope: 'session', origin: BASE },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'afreeca', label: 'AfreecaTV' },
      { key: 'panda', label: 'PandaTV' },
      { key: 'amateur', label: '素人' },
    ],
    i18n: {
      'zh-Hant': { '最新': '最新', '素人': '素人' },
      'en': { '最新': 'Latest', '素人': 'Amateur' },
    },

    async feed(key, { page = 1 } = {}) {
      const catMap = { latest: 0, afreeca: 7524, panda: 10894, amateur: 5278 };
      if (!(key in catMap)) throw Park.error('CONFIG', '未知列表');
      const params = { page: pageOf(page) };
      if (catMap[key]) params.categories = catMap[key];
      return fetchWpList(this, params);
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      return fetchWpList(this, { page: pageOf(page), search: term });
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
      if (!entry.directVideos.length) {
        throw Park.error('UNSUPPORTED', '该视频需使用应用内网页播放');
      }
      return entry.directVideos.map(function (v) {
        return {
          url: v.url,
          format: v.format,
          label: v.label,
          preferred: v.preferred,
          headers: { Referer: BASE + '/' },
        };
      });
    },

    async webVideo(id) {
      const entry = await loadDetail(this, id);
      const target = entry.embedUrl || entry.url;
      let host = 'koreanbj.org';
      try { host = new URL(target).hostname; } catch (_) {}
      return {
        url: target,
        navigationDomains: ['koreanbj.org', host],
        frameDomains: ['koreanbj.org', host],
      };
    },
  });
})();
