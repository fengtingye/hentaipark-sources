/* Wallhaven（wallhaven.cc）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://wallhaven.cc';
  const API = BASE + '/api/v1';
  const wait = Park.utils.rateLimiter(300);
  const cache = new Map();

  function apiKeyOf(source) {
    try { return String((source && source.config && source.config.apiKey) || '').trim(); } catch (_) { return ''; }
  }

  function validId(value) {
    const id = String(value || '').trim().toLowerCase();
    if (!/^[a-z0-9]{6,12}$/.test(id)) throw Park.error('NOT_FOUND', '壁纸编号无效');
    return id;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function ratingOf(purity) {
    if (purity === 'sfw') return 'safe';
    if (purity === 'sketchy') return 'sensitive';
    if (purity === 'nsfw') return 'r18';
    return 'unknown';
  }

  function purityParam(selected, hasKey) {
    const p = String(selected || '111');
    if (!/^[01]{3}$/.test(p) || p === '000') return hasKey ? '111' : '110';
    if (p[2] === '1' && !hasKey) {
      if (p === '001') throw Park.error('CONFIG', '浏览 NSFW 分级需在站点设置中填写 Wallhaven API Key');
      return p.slice(0, 2) + '0';
    }
    return p;
  }

  async function apiGet(source, endpoint, params) {
    await wait();
    const key = apiKeyOf(source);
    const query = Object.assign({}, params || {});
    if (key) query.apikey = key;
    const response = await source.http.get(API + endpoint, {
      params: query,
      headers: { Accept: 'application/json' },
      timeout: 20000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      if (status === 401) throw Park.error('CONFIG', 'Wallhaven API Key 无效或未开启 NSFW 权限');
      if (status === 404) throw Park.error('NOT_FOUND', '壁纸不存在');
      if (status === 429) throw Park.error('BLOCKED', '请求过于频繁，请稍后再试');
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
    }
    let data;
    try { data = JSON.parse(response.body || '{}'); } catch (_) {
      throw Park.error('PARSE', 'Wallhaven 返回数据无法解析');
    }
    if (!data || !data.data) throw Park.error('PARSE', 'Wallhaven 返回数据异常');
    return data;
  }

  function itemOf(row) {
    if (!row || !row.id) return null;
    const id = String(row.id).toLowerCase();
    const cover = String((row.thumbs && (row.thumbs.large || row.thumbs.original || row.thumbs.small)) || row.path || '');
    const w = Number(row.dimension_x) || 0;
    const h = Number(row.dimension_y) || 0;
    const tags = Array.isArray(row.tags) ? row.tags.map(function (t) { return String(t.name || '').trim(); }).filter(Boolean) : [];
    const title = tags.length
      ? tags.slice(0, 4).join(' · ')
      : ('Wallhaven #' + id + (row.resolution ? ' (' + row.resolution + ')' : ''));
    return {
      id: id,
      title: title,
      subtitle: [row.resolution, row.category, row.purity].filter(Boolean).join(' · '),
      cover: cover,
      coverAspect: w && h ? w / h : 16 / 9,
      url: row.url || (BASE + '/w/' + id),
      pages: 1,
      views: Number(row.views) || 0,
      likes: Number(row.favorites) || 0,
      uploaded: String(row.created_at || ''),
      contentRating: ratingOf(row.purity),
      coverRating: ratingOf(row.purity),
      category: String(row.category || ''),
    };
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;
    const payload = await apiGet(source, '/w/' + key, {});
    const row = payload.data;
    if (!row || !row.path) throw Park.error('NOT_FOUND', '壁纸不存在');
    cache.set(key, { value: row, time: now });
    while (cache.size > 30) cache.delete(cache.keys().next().value);
    return row;
  }

  const categoryOpt = {
    key: 'categories',
    label: '内容分区',
    type: 'select',
    default: '111',
    values: [
      { value: '111', label: '全部' },
      { value: '010', label: '动漫' },
      { value: '001', label: '人物' },
      { value: '100', label: '综合' },
      { value: '011', label: '动漫 + 人物' },
    ],
  };

  const purityOpt = {
    key: 'purity',
    label: '分级筛选',
    type: 'select',
    default: '110',
    values: [
      { value: '110', label: 'SFW + Sketchy' },
      { value: '100', label: '仅 SFW' },
      { value: '010', label: '仅 Sketchy' },
      { value: '111', label: '全部（含 NSFW，需 Key）' },
      { value: '001', label: '仅 NSFW（需 Key）' },
    ],
  };

  const rangeOpt = {
    key: 'topRange',
    label: '榜单周期',
    type: 'select',
    default: '1M',
    values: [
      { value: '1d', label: '今日' },
      { value: '3d', label: '3 天' },
      { value: '1w', label: '本周' },
      { value: '1M', label: '本月' },
      { value: '3M', label: '3 个月' },
      { value: '1y', label: '今年' },
    ],
  };

  Park.register({
    key: 'wallhaven',
    name: 'Wallhaven',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'illustration',
    color: '#1E88E5',
    description: 'Wallhaven 高清壁纸与插画图库，支持官方 API 检索、分区与分级筛选（填 API Key 可解锁 NSFW）',
    homepage: BASE,
    domains: ['wallhaven.cc'],
    linkPatterns: ['wallhaven\\.cc/w/([a-zA-Z0-9]{6,12})', 'whvn\\.cc/([a-zA-Z0-9]{6,12})'],
    idPattern: '^([a-zA-Z0-9]{6})$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'native', vpnHint: true },
    browseLayout: 'grid',
    settings: [
      { key: 'apiKey', label: 'Wallhaven API Key（可选，填写后解锁 NSFW）', type: 'password', default: '' },
    ],
    defaultFeed: 'toplist',
    feeds: [
      { key: 'toplist', label: '热门排行', options: [categoryOpt, purityOpt, rangeOpt] },
      { key: 'hot', label: '热推', options: [categoryOpt, purityOpt] },
      { key: 'latest', label: '最新', options: [categoryOpt, purityOpt] },
      { key: 'favorites', label: '最多收藏', options: [categoryOpt, purityOpt] },
    ],
    searchFilters: [
      categoryOpt,
      purityOpt,
      {
        key: 'sorting',
        label: '排序',
        type: 'select',
        default: 'relevance',
        values: [
          { value: 'relevance', label: '相关度' },
          { value: 'toplist', label: '热门排行' },
          { value: 'favorites', label: '最多收藏' },
          { value: 'views', label: '最多浏览' },
          { value: 'date_added', label: '最新' },
        ],
      },
    ],
    searchHint: '支持英文标签、分辨率或 +tag -tag 排除语法；在站点设置中填入 API Key 可搜索 NSFW',
    i18n: {
      'zh-Hant': { '热门排行': '熱門排行', '热推': '熱推', '最多收藏': '最多收藏', '内容分区': '內容分區', '分级筛选': '分級篩選' },
      'en': { '热门排行': 'Toplist', '热推': 'Hot', '最多收藏': 'Favorites', '内容分区': 'Categories', '分级筛选': 'Purity' },
    },

    async feed(key, { page = 1, options = {} } = {}) {
      const n = pageOf(page);
      const sortMap = { toplist: 'toplist', hot: 'hot', latest: 'date_added', favorites: 'favorites' };
      const sorting = sortMap[key];
      if (!sorting) throw Park.error('CONFIG', '未知列表');
      const params = {
        sorting: sorting,
        categories: String(options.categories || '111'),
        purity: purityParam(options.purity, !!apiKeyOf(this)),
        page: n,
      };
      if (key === 'toplist') params.topRange = String(options.topRange || '1M');
      const payload = await apiGet(this, '/search', params);
      const list = Array.isArray(payload.data) ? payload.data : [];
      const meta = payload.meta || {};
      return {
        items: list.map(itemOf).filter(Boolean),
        page: n,
        totalPages: Number(meta.last_page) || undefined,
        total: Number(meta.total) || undefined,
        hasNext: meta.last_page ? n < Number(meta.last_page) : list.length >= 24,
      };
    },

    async search({ keyword, page = 1, filters = {} } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const params = {
        q: term,
        sorting: String(filters.sorting || 'relevance'),
        categories: String(filters.categories || '111'),
        purity: purityParam(filters.purity, !!apiKeyOf(this)),
        page: n,
      };
      const payload = await apiGet(this, '/search', params);
      const list = Array.isArray(payload.data) ? payload.data : [];
      const meta = payload.meta || {};
      return {
        items: list.map(itemOf).filter(Boolean),
        page: n,
        totalPages: Number(meta.last_page) || undefined,
        total: Number(meta.total) || undefined,
        hasNext: meta.last_page ? n < Number(meta.last_page) : list.length >= 24,
      };
    },

    async detail(id) {
      const row = await loadDetail(this, id);
      const item = itemOf(row);
      const tags = Array.isArray(row.tags)
        ? row.tags.map(function (t) { return { name: String(t.name || ''), keyword: String(t.name || '') }; }).filter(function (t) { return t.name; })
        : [];
      const uploader = row.uploader && row.uploader.username ? String(row.uploader.username) : '';
      const desc = [
        row.resolution ? '分辨率：' + row.resolution : '',
        row.file_size ? '大小：' + (Number(row.file_size) / 1048576).toFixed(2) + ' MB' : '',
        row.purity ? '分级：' + row.purity : '',
        row.source ? '来源：' + row.source : '',
      ].filter(Boolean).join('\n');
      return Object.assign({}, item, {
        authors: uploader ? [uploader] : [],
        uploader: uploader || undefined,
        description: desc,
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags }] : [],
        chapters: null,
        singleChapterId: '_',
      });
    },

    async chapter(id) {
      const row = await loadDetail(this, id);
      return {
        pages: [{
          url: String(row.path),
          width: Number(row.dimension_x) || undefined,
          height: Number(row.dimension_y) || undefined,
        }],
      };
    },
  });
})();
