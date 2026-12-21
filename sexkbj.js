/* SexKBJ —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://sexkbj.com';
  const wait = Park.utils.rateLimiter(400);
  const cache = new Map();

  const CATEGORIES = [['korean-bj', '韩国 BJ'], ['premium', '付费'], ['korean-amateur', '韩国素人'], ['afreecatv', 'AfreecaTV']];

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw || /^data:/i.test(raw)) return '';
    try { return new URL(raw, BASE + '/').href; } catch (_) { return ''; }
  }

  function idFromHref(href) {
    const match = /\/(\d{4}\/\d{2}\/\d{2}\/[^/?#]+)\/?$/.exec(String(href || '').trim());
    return match ? match[1] : '';
  }

  function parseDuration(value) {
    const parts = String(value || '').trim().split(':').map(function (part) {
      return Number(String(part).replace(/[^\d]/g, ''));
    });
    if (!parts.length || parts.some(function (part) { return !Number.isFinite(part); })) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function parseIsoDuration(value) {
    const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(value || '').trim());
    if (!match) return 0;
    return (Number(match[1]) || 0) * 86400 + (Number(match[2]) || 0) * 3600 +
      (Number(match[3]) || 0) * 60 + (Number(match[4]) || 0);
  }

  function parseCount(value) {
    const raw = String(value || '').replace(/[\s,]/g, '');
    const match = /^([\d.]+)([KkMm])?/.exec(raw);
    if (!match) return 0;
    let count = parseFloat(match[1]);
    if (!Number.isFinite(count)) return 0;
    if (match[2]) count *= match[2].toLowerCase() === 'k' ? 1000 : 1000000;
    return Math.round(count);
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  async function loadHtml(source, url) {
    await wait();
    const response = await source.http.get(url, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8',
      },
      timeout: 30000,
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
    for (const card of doc.querySelectorAll('article.loop-video')) {
      const link = card.querySelector('a[href]');
      if (!link) continue;
      const id = idFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      const img = card.querySelector('.post-thumbnail img') || card.querySelector('img');
      let cover = img ? (img.getAttribute('data-src') || img.getAttribute('src') || '') : '';
      if (!cover) cover = card.getAttribute('data-main-thumb') || '';
      const title = textOf(card.querySelector('header.entry-header span')) ||
        textOf(card.querySelector('header.entry-header')) ||
        String(link.getAttribute('title') || '').trim();
      if (!title) continue;
      const item = {
        id: id,
        title: title,
        cover: absolute(cover),
        mediaKind: 'video',
        coverAspect: 16 / 9,
      };
      const duration = parseDuration(textOf(card.querySelector('span.duration')));
      if (duration > 0) item.duration = duration;
      const views = parseCount(textOf(card.querySelector('span.views')));
      if (views > 0) item.views = views;
      seen.add(id);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page, count) {
    const needle = '/page/' + (page + 1) + '/';
    const pagination = doc.querySelector('.pagination');
    if (pagination) {
      for (const link of pagination.querySelectorAll('a[href]')) {
        if (String(link.getAttribute('href') || '').indexOf(needle) >= 0) return true;
      }
      return false;
    }
    const next = doc.querySelector('link[rel="next"]');
    if (next) return String(next.getAttribute('href') || '').indexOf(needle) >= 0;
    return count > 0;
  }

  function feedUrl(key, page, options) {
    if (key === 'category') {
      const slug = String((options && options.category) || CATEGORIES[0][0]).trim();
      if (!CATEGORIES.some(function (entry) { return entry[0] === slug; })) {
        throw Park.error('CONFIG', '未知分类');
      }
      const tail = page > 1 ? 'page/' + page + '/' : '';
      return BASE + '/category/' + slug + '/' + tail;
    }
    return page > 1 ? BASE + '/page/' + page + '/' : BASE + '/';
  }

  function cleanDescription(value, title) {
    let text = String(value || '').replace(/\s+/g, ' ').trim();
    text = text.replace(/\s*[\u2013\u2014|]\s*$/, '').trim();
    if (!text || text === title) return '';
    return text;
  }

  function unpackPlayer(html) {
    const match = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(html);
    if (!match) return '';
    const radix = Number(match[2]);
    const count = Number(match[3]);
    const words = match[4].split('|');
    return match[1].replace(/\b[0-9a-zA-Z_]+\b/g, function (token) {
      const index = parseInt(token, radix);
      if (!Number.isFinite(index) || index >= count || !words[index]) return token;
      return words[index];
    });
  }

  function streamUrls(html, embedUrl) {
    const unpacked = unpackPlayer(html).replace(/\\\//g, '/').replace(/\\"/g, '"');
    const seen = new Set();
    const urls = [];
    for (const key of ['hls2', 'hls3']) {
      const match = new RegExp('"' + key + '":"([^"]+)"').exec(unpacked);
      if (!match) continue;
      let url = '';
      try { url = new URL(match[1], embedUrl).href; } catch (_) { url = ''; }
      if (!/^https:\/\//.test(url) || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  }

  function parseDetailPage(html) {
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('h1'));
    if (!title) throw Park.error('NOT_FOUND', '作品不存在');
    const ogImage = doc.querySelector('meta[property="og:image"]');
    const meta = doc.querySelector('meta[name="description"]');
    const upload = doc.querySelector('meta[itemprop="uploadDate"]');
    const durationMeta = doc.querySelector('meta[itemprop="duration"]');
    const cover = ogImage ? absolute(ogImage.getAttribute('content')) : '';
    const authors = [];
    for (const link of doc.querySelectorAll('a[href*="/actor/"]')) {
      const name = textOf(link);
      if (name && authors.indexOf(name) < 0) authors.push(name);
    }
    const tags = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll('a[href*="/tag/"]')) {
      const name = textOf(link);
      if (name && !seen.has(name)) {
        seen.add(name);
        tags.push({ name: name, keyword: name });
      }
    }
    const uploaded = upload ? String(upload.getAttribute('content') || '').slice(0, 10) : '';
    const duration = durationMeta ? parseIsoDuration(durationMeta.getAttribute('content')) : 0;
    const views = parseCount(textOf(doc.querySelector('#video-views span')));
    let embed = '';
    const frameRe = /<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/gi;
    let frameMatch;
    while ((frameMatch = frameRe.exec(html)) !== null) {
      const src = String(frameMatch[1] || '').trim();
      if (src.indexOf('/embed/') >= 0) {
        embed = absolute(src);
        break;
      }
    }
    return {
      title: title,
      cover: cover,
      description: cleanDescription(meta ? meta.getAttribute('content') : '', title),
      authors: authors,
      tags: tags,
      uploaded: uploaded,
      duration: duration,
      views: views,
      embed: embed,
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
    const html = await loadHtml(source, BASE + '/' + id + '/');
    const value = parseDetailPage(html);
    cache.set(id, { value: value, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }

  Park.register({
    key: 'sexkbj',
    name: 'SexKBJ',
    version: '0.0.4',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'recording',
    color: '#F19E38',
    description: 'SexKBJ 韩国 BJ 摄像头录像，支持最新、分类、搜索与站内播放',
    homepage: BASE,
    domains: ['sexkbj.com'],
    linkPatterns: ['sexkbj\\.com/(\\d{4}/\\d{2}/\\d{2}/[^/?#]+)'],
    idPattern: '^\\d{4}/\\d{2}/\\d{2}/[^/?#]+$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: true },
    media: { mode: 'native', scope: 'session', origin: BASE },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      {
        key: 'category',
        label: '分类',
        options: [{
          key: 'category',
          label: '分类',
          type: 'select',
          default: CATEGORIES[0][0],
          values: CATEGORIES.map(function (entry) {
            return { value: entry[0], label: entry[1] };
          }),
        }],
      },
    ],

    async feed(key, { page, options }) {
      const n = pageOf(page);
      let html;
      try {
        html = await loadHtml(this, feedUrl(key, n, options));
      } catch (error) {
        if (error && error.code === 'NOT_FOUND') return { items: [], page: n, hasNext: false };
        throw error;
      }
      const doc = Park.html.parse(html);
      const items = parseItems(doc);
      return {
        items: items,
        page: n,
        hasNext: hasNextPage(doc, n, items.length),
      };
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const query = '/?s=' + encodeURIComponent(term);
      const url = n > 1 ? BASE + '/page/' + n + query : BASE + query;
      let html;
      try {
        html = await loadHtml(this, url);
      } catch (error) {
        if (error && error.code === 'NOT_FOUND') return { items: [], page: n, hasNext: false };
        throw error;
      }
      const doc = Park.html.parse(html);
      const items = parseItems(doc);
      return {
        items: items,
        page: n,
        hasNext: hasNextPage(doc, n, items.length),
      };
    },

    async detail(id) {
      const key = String(id || '').trim().replace(/^\/+|\/+$/g, '');
      if (!/^\d{4}\/\d{2}\/\d{2}\/[^/?#]+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      const value = {
        id: key,
        title: entry.title,
        cover: entry.cover,
        url: BASE + '/' + key + '/',
        description: entry.description,
        authors: entry.authors,
        uploaded: entry.uploaded,
        mediaKind: 'video',
        chapters: null,
      };
      if (entry.duration > 0) value.duration = entry.duration;
      if (entry.views > 0) value.views = entry.views;
      if (entry.authors.length) value.uploader = entry.authors[0];
      if (entry.tags.length) {
        value.tags = [{ namespace: 'tag', label: '标签', tags: entry.tags }];
      }
      return value;
    },

    async videos(id) {
      const key = String(id || '').trim().replace(/^\/+|\/+$/g, '');
      if (!/^\d{4}\/\d{2}\/\d{2}\/[^/?#]+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const entry = await loadDetail(this, key);
      if (!entry.embed) throw Park.error('UNSUPPORTED', '未找到播放器地址');
      const html = await loadHtml(this, entry.embed);
      const urls = streamUrls(html, entry.embed);
      if (!urls.length) throw Park.error('UNSUPPORTED', '未找到可播放的视频地址');
      return urls.map(function (url) {
        return {
          label: '原画',
          url: url,
          format: 'hls',
          preferred: true,
          headers: { Referer: BASE + '/' },
        };
      });
    },
  });
})();
