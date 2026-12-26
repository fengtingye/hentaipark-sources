/* 樱之歌 SakuGAL（game.sakugal.one）站点插件 —— HentaiPark source */
/* 仅浏览公开目录、详情、截图与搜索；下载入口交给原站下载页由用户自行完成验证。 */
(function () {
  'use strict';

  const BASE = 'https://game.sakugal.one';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^[1-9]\d{0,10}$/.test(id)) throw Park.error('NOT_FOUND', '游戏编号无效');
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
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-CN,zh;q=0.9' },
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
    const items = [];
    const seen = new Set();
    for (const card of doc.querySelectorAll('article.card-item')) {
      const link = card.querySelector('a[href*="/game/"]');
      if (!link) continue;
      const m = /\/game\/([1-9]\d*)(?:[/?#]|$)/.exec(String(link.getAttribute('href') || ''));
      if (!m || seen.has(m[1])) continue;
      const id = m[1];
      const titleEl = card.querySelector('a.card-title, .card-title');
      const title = textOf(titleEl) || String(link.getAttribute('title') || '').trim();
      if (!title) continue;
      const img = card.querySelector('img');
      const cover = img ? absolute(img.getAttribute('data-src') || img.getAttribute('src')) : '';
      const tags = [];
      for (const pill of card.querySelectorAll('.card-pill, a[href*="/tag/"]')) {
        const t = textOf(pill);
        if (t && tags.indexOf(t) < 0) tags.push(t);
      }
      seen.add(id);
      items.push({
        id: id,
        title: title,
        cover: cover,
        coverAspect: 16 / 9,
        tags: tags,
        mediaKind: 'game',
        contentDomain: 'game',
        language: 'chinese',
      });
    }
    return items;
  }

  function hasNextPage(doc, page) {
    for (const a of doc.querySelectorAll('a[href*="/page/"]')) {
      const href = String(a.getAttribute('href') || '');
      if (href.indexOf('/page/' + (page + 1) + '/') >= 0) return true;
      if (/下一页|Next|»/i.test(textOf(a))) return true;
    }
    return false;
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;

    const url = BASE + '/game/' + key;
    const html = await loadHtml(source, url);
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('h1')) ||
      String((doc.querySelector('meta[property="og:title"]') && doc.querySelector('meta[property="og:title"]').getAttribute('content')) || '').replace(/\s*-\s*樱之歌.*$/, '').trim();
    if (!title) throw Park.error('NOT_FOUND', '游戏不存在');

    const ogImg = doc.querySelector('meta[property="og:image"]');
    let cover = ogImg ? absolute(ogImg.getAttribute('content')) : '';
    const ogDesc = doc.querySelector('meta[property="og:description"]') || doc.querySelector('meta[name="description"]');
    const description = ogDesc ? String(ogDesc.getAttribute('content') || '').trim() : '';

    const screenshots = [];
    const seenImgs = new Set();
    for (const img of doc.querySelectorAll('img')) {
      const src = absolute(img.getAttribute('data-src') || img.getAttribute('src'));
      if (!src || !/img\.sakugal\.org/i.test(src) || /logo|avatar|icon|bg\d/i.test(src)) continue;
      if (seenImgs.has(src)) continue;
      seenImgs.add(src);
      screenshots.push(src);
    }
    if (!cover && screenshots.length) cover = screenshots[0];

    const tags = [];
    const seenTags = new Set();
    for (const a of doc.querySelectorAll('a[href*="/tag/"]')) {
      const name = textOf(a).replace(/^#/, '').trim();
      if (!name || name.length > 32 || seenTags.has(name)) continue;
      seenTags.add(name);
      tags.push({ name: name, keyword: name });
    }

    const entry = {
      id: key,
      title: title,
      cover: cover,
      url: url,
      downloadUrl: url + '?tab=download',
      description: description,
      screenshots: screenshots.slice(0, 12),
      tags: tags,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'sakugal',
    name: '樱之歌 SakuGAL',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'game',
    category: 'game',
    language: 'chinese',
    color: '#F472B6',
    description: '樱之歌 SakuGAL 中文 Galgame 资源站，大陆直连，支持分类、搜索、截图预览与原站下载入口',
    homepage: BASE,
    domains: ['sakugal.one'],
    linkPatterns: ['game\\.sakugal\\.one/game/([1-9]\\d*)'],
    idPattern: '^([1-9]\\d{0,10})$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: false },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新更新' },
      { key: 'pc', label: 'PC 游戏' },
      { key: 'android', label: '安卓直装' },
      { key: 'krkr', label: 'KRKR' },
    ],
    i18n: {
      'zh-Hant': { '樱之歌 SakuGAL': '櫻之歌 SakuGAL', '最新更新': '最新更新', 'PC 游戏': 'PC 遊戲', '安卓直装': '安卓直裝', '前往原站下载页': '前往原站下載頁' },
      'en': { '樱之歌 SakuGAL': 'SakuGAL', '最新更新': 'Latest', 'PC 游戏': 'PC', '安卓直装': 'Android', '前往原站下载页': 'Open Download Page' },
    },

    async feed(key, { page = 1 } = {}) {
      const n = pageOf(page);
      let url;
      if (key === 'latest') url = n === 1 ? BASE + '/' : BASE + '/page/' + n + '/';
      else if (key === 'pc') url = BASE + '/tag/PC/' + (n > 1 ? n + '/' : '');
      else if (key === 'android') url = BASE + '/tag/' + encodeURIComponent('安卓直装') + '/' + (n > 1 ? n + '/' : '');
      else if (key === 'krkr') url = BASE + '/tag/KRKR/' + (n > 1 ? n + '/' : '');
      else throw Park.error('CONFIG', '未知列表');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseCards(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + '/search/' + encodeURIComponent(term) + '/' + (n > 1 ? n + '/' : '');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseCards(doc), page: n, hasNext: hasNextPage(doc, n) };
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
        mediaKind: 'game',
        contentDomain: 'game',
        language: 'chinese',
        thumbnails: entry.screenshots,
        tags: entry.tags.length ? [{ namespace: 'tag', label: '标签', tags: entry.tags }] : [],
      };
    },

    async gameResources(id) {
      const entry = await loadDetail(this, id);
      return [{
        id: 'dl-' + entry.id,
        title: entry.title,
        version: '',
        size: '',
        status: 'valid',
        testStatus: 'unknown',
        notes: '原站下载页可能包含网盘分流与人机校验，请在原站页面自行完成验证并获取链接。',
        channels: [{ id: 'website', kind: 'external', label: '前往原站下载页' }],
      }];
    },

    async resolveGameResource(id, resourceId, channelId) {
      const entry = await loadDetail(this, id);
      if (channelId !== 'website') throw Park.error('CONFIG', '下载渠道无效');
      return {
        kind: 'external',
        url: entry.downloadUrl,
        urls: [entry.downloadUrl],
      };
    },
  });
})();
