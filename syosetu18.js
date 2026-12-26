/* Nocturne Novels（novel18.syosetu.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const SITE = 'https://novel18.syosetu.com';
  const API = 'https://api.syosetu.com/novel18api/api/';
  const PAGE_SIZE = 20;
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  const NOC_GENRES = {
    1: 'ノクターンノベルズ(男性向)',
    2: 'ムーンライトノベルズ(女性向)',
    3: 'ムーンライトノベルズ(BL)',
    4: 'ミッドナイトノベルズ(大人向)',
  };

  function validNcode(value) {
    const code = String(value || '').trim().toLowerCase();
    if (!/^n\d{4}[a-z]{1,2}$/.test(code)) throw Park.error('NOT_FOUND', '作品编号无效');
    return code;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  async function apiQuery(source, params) {
    await wait();
    const response = await source.http.get(API, {
      params: Object.assign({ out: 'json', of: 't-n-w-s-k-ng-nt-ga-gp-l-e-f' }, params || {}),
      headers: { Accept: 'application/json' },
      timeout: 20000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
    }
    let data;
    try { data = JSON.parse(response.body || '[]'); } catch (_) {
      throw Park.error('PARSE', '站点返回数据无法解析');
    }
    if (!Array.isArray(data) || !data.length) throw Park.error('PARSE', '站点返回数据异常');
    const total = Number(data[0] && data[0].allcount) || 0;
    return { total: total, rows: data.slice(1) };
  }

  async function fetchNovelHtml(source, path) {
    await wait();
    try { await source.cookies.set(SITE + '/', { over18: 'yes' }); } catch (_) {}
    const response = await source.http.get(SITE + path, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'ja,zh-CN;q=0.8,en;q=0.6',
      },
      timeout: 20000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(response.body || '');
  }

  function itemOf(row) {
    if (!row || !row.ncode || !row.title) return null;
    const ncode = String(row.ncode).toLowerCase();
    const tags = String(row.keyword || '').split(/\s+/).filter(Boolean);
    const story = String(row.story || '').replace(/\s+/g, ' ').trim();
    return {
      id: ncode,
      title: String(row.title).trim(),
      subtitle: story.length > 140 ? story.slice(0, 140) + '…' : story,
      cover: '',
      mediaKind: 'novel',
      language: 'ja',
      authors: row.writer ? [String(row.writer).trim()] : [],
      category: NOC_GENRES[row.nocgenre] || '',
      tags: tags.slice(0, 6),
      uploaded: String(row.general_lastup || row.general_firstup || '').slice(0, 10),
      likes: Number(row.global_point) || 0,
    };
  }

  function parseTocLinks(doc, ncode) {
    const out = [];
    const seen = new Set();
    const re = new RegExp('^/' + ncode + '/(\\d+)/?$');
    for (const a of doc.querySelectorAll('.p-eplist__subtitle[href], .subtitle a[href], a[href]')) {
      const href = String(a.getAttribute('href') || '').trim();
      const m = re.exec(href);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      const title = textOf(a) || ('第 ' + m[1] + ' 话');
      out.push({ id: m[1], title: title });
    }
    return out;
  }

  async function loadMeta(source, ncode) {
    const hit = cache.get(ncode);
    const now = Date.now();
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;
    const res = await apiQuery(source, { ncode: ncode, lim: 1 });
    const row = res.rows[0];
    if (!row) throw Park.error('NOT_FOUND', '小说不存在');
    cache.set(ncode, { value: row, time: now });
    while (cache.size > 30) cache.delete(cache.keys().next().value);
    return row;
  }

  const genreOpt = {
    key: 'nocgenre',
    label: '分区',
    type: 'select',
    default: '1',
    values: [
      { value: '', label: '全部 R18 分区' },
      { value: '1', label: 'Nocturne（男性向）' },
      { value: '4', label: 'Midnight（大人向）' },
      { value: '2', label: 'Moonlight（女性向）' },
      { value: '3', label: 'Moonlight（BL）' },
    ],
  };

  Park.register({
    key: 'syosetu18',
    name: 'Nocturne 小说',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'novel',
    category: 'novel',
    language: 'ja',
    color: '#7C3AED',
    description: '成为小说家吧 R18（Nocturne / Midnight / Moonlight），官方 API 检索与分章正文阅读',
    homepage: SITE,
    domains: ['syosetu.com'],
    linkPatterns: ['novel18\\.syosetu\\.com/(n\\d{4}[a-zA-Z]{1,2})'],
    idPattern: '^(n\\d{4}[a-zA-Z]{1,2})$',
    network: { mode: 'native', vpnHint: true },
    defaultFeed: 'ranking',
    feeds: [
      { key: 'ranking', label: '总榜热门', options: [genreOpt] },
      { key: 'weekly', label: '周榜热门', options: [genreOpt] },
      { key: 'latest', label: '最新更新', options: [genreOpt] },
      { key: 'bookmark', label: '最多收藏', options: [genreOpt] },
    ],
    searchFilters: [
      genreOpt,
      {
        key: 'order',
        label: '排序',
        type: 'select',
        default: 'hyoka',
        values: [
          { value: 'hyoka', label: '综合评分' },
          { value: 'weeklypoint', label: '周榜热度' },
          { value: 'favnovelcnt', label: '最多收藏' },
          { value: 'new', label: '最新更新' },
        ],
      },
    ],
    searchHint: '支持日文作品名、作者或标签关键词搜索',
    i18n: {
      'zh-Hant': { 'Nocturne 小说': 'Nocturne 小說', '总榜热门': '總榜熱門', '周榜热门': '週榜熱門', '最多收藏': '最多收藏' },
      'en': { 'Nocturne 小说': 'Nocturne Novels', '总榜热门': 'Top Rated', '周榜热门': 'Weekly Top', '最多收藏': 'Most Bookmarked' },
    },

    async feed(key, { page = 1, options = {} } = {}) {
      const n = pageOf(page);
      const orderMap = { ranking: 'hyoka', weekly: 'weeklypoint', latest: 'new', bookmark: 'favnovelcnt' };
      const order = orderMap[key];
      if (!order) throw Park.error('CONFIG', '未知列表');
      const st = (n - 1) * PAGE_SIZE + 1;
      if (st > 2000) return { items: [], page: n, hasNext: false };
      const params = { order: order, lim: PAGE_SIZE, st: st };
      if (options.nocgenre) params.nocgenre = String(options.nocgenre);
      const res = await apiQuery(this, params);
      return {
        items: res.rows.map(itemOf).filter(Boolean),
        page: n,
        total: res.total,
        hasNext: st + PAGE_SIZE - 1 < Math.min(res.total, 2000),
      };
    },

    async search({ keyword, page = 1, filters = {} } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const st = (n - 1) * PAGE_SIZE + 1;
      if (st > 2000) return { items: [], page: n, hasNext: false };
      const params = { word: term, order: String(filters.order || 'hyoka'), lim: PAGE_SIZE, st: st };
      if (filters.nocgenre) params.nocgenre = String(filters.nocgenre);
      const res = await apiQuery(this, params);
      return {
        items: res.rows.map(itemOf).filter(Boolean),
        page: n,
        total: res.total,
        hasNext: st + PAGE_SIZE - 1 < Math.min(res.total, 2000),
      };
    },

    async detail(id) {
      const ncode = validNcode(id);
      const row = await loadMeta(this, ncode);
      const item = itemOf(row);
      const tags = String(row.keyword || '').split(/\s+/).filter(Boolean).map(function (kw) {
        return { name: kw, keyword: kw };
      });
      let chapters = null;
      const isSerial = Number(row.noveltype) === 1 || Number(row.general_all_no) > 1;
      if (isSerial) {
        const html = await fetchNovelHtml(this, '/' + ncode + '/');
        const doc = Park.html.parse(html);
        chapters = parseTocLinks(doc, ncode);
        // 支持多页目录（每页 100 话，最多自动拼前 5 页避免请求过重）
        const lastLink = doc.querySelector('.c-pager__item--last[href]');
        const maxPageMatch = lastLink ? /[?&]p=(\d+)/.exec(String(lastLink.getAttribute('href') || '')) : null;
        const maxPage = Math.min(5, maxPageMatch ? Number(maxPageMatch[1]) : 1);
        for (let p = 2; p <= maxPage; p += 1) {
          const nextHtml = await fetchNovelHtml(this, '/' + ncode + '/?p=' + p);
          const more = parseTocLinks(Park.html.parse(nextHtml), ncode);
          const existing = new Set(chapters.map(function (c) { return c.id; }));
          for (const ch of more) {
            if (!existing.has(ch.id)) chapters.push(ch);
          }
        }
        if (!chapters.length) chapters = [{ id: '1', title: '第 1 话' }];
      }
      return Object.assign({}, item, {
        url: SITE + '/' + ncode + '/',
        description: String(row.story || '').trim(),
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags }] : [],
        chapters: chapters,
        singleChapterId: chapters ? null : '_',
      });
    },

    async textChapter(id, chapterId) {
      const ncode = validNcode(id);
      const ep = chapterId && chapterId !== '_' ? String(chapterId).trim() : '';
      if (ep && !/^\d+$/.test(ep)) throw Park.error('NOT_FOUND', '章节编号无效');
      const path = ep ? '/' + ncode + '/' + ep + '/' : '/' + ncode + '/';
      const html = await fetchNovelHtml(this, path);
      const doc = Park.html.parse(html);
      const body = doc.querySelector('.p-novel__body, #novel_honbun, .js-novel-text');
      const paragraphs = body ? Park.html.paragraphs(body) : [];
      if (!paragraphs.length) throw Park.error('PARSE', '小说正文为空或受限');
      const title = textOf(doc.querySelector('.p-novel__title, .novel_subtitle, h1')) || (ep ? '第 ' + ep + ' 话' : ncode);
      return { title: title, paragraphs: paragraphs };
    },
  });
})();
