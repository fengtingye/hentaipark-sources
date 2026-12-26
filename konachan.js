/* Konachan（konachan.net / konachan.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const UA = 'HentaiPark (Konachan image source)';
  const wait = Park.utils.rateLimiter(250);

  function baseOf(source) {
    const mode = String((source && source.config && source.config.host) || 'net');
    return mode === 'com' ? 'https://konachan.com' : 'https://konachan.net';
  }

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^[1-9]\d{0,11}$/.test(id)) throw Park.error('NOT_FOUND', '图片编号无效');
    return id;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function ratingOf(rating) {
    if (rating === 's') return 'safe';
    if (rating === 'q') return 'sensitive';
    if (rating === 'e') return 'r18';
    return 'unknown';
  }

  function safeUrl(raw, base) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const fixed = text.indexOf('//') === 0 ? 'https:' + text : text;
    try {
      const u = new URL(fixed, base + '/');
      return u.protocol === 'https:' ? u.href : '';
    } catch (_) { return ''; }
  }

  async function apiGet(source, endpoint, params) {
    await wait();
    const base = baseOf(source);
    const response = await source.http.get(base + endpoint, {
      params: params,
      headers: { 'User-Agent': UA, Accept: 'application/json', Referer: base + '/' },
      timeout: 20000,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    let data;
    try { data = JSON.parse(response.body || '[]'); } catch (_) {
      throw Park.error('PARSE', 'Konachan 返回数据无法解析');
    }
    if (!Array.isArray(data)) throw Park.error('PARSE', 'Konachan 返回数据异常');
    return data;
  }

  function itemOf(post, base) {
    if (!post || !post.id) return null;
    const id = String(post.id);
    const cover = safeUrl(post.preview_url || post.sample_url, base);
    const original = safeUrl(post.file_url || post.jpeg_url, base);
    if (!cover || !original) return null;
    const tags = String(post.tags || '').split(/\s+/).filter(Boolean);
    const w = Number(post.preview_width || post.width) || 0;
    const h = Number(post.preview_height || post.height) || 0;
    return {
      id: id,
      title: tags.slice(0, 6).map(function (t) { return t.replace(/_/g, ' '); }).join(' · ') || ('Konachan #' + id),
      subtitle: [post.width && post.height ? post.width + 'x' + post.height : '', 'score:' + (post.score || 0)].filter(Boolean).join(' · '),
      cover: cover,
      coverAspect: w && h ? w / h : 16 / 9,
      url: base + '/post/show/' + id,
      pages: 1,
      likes: Number(post.score) || 0,
      uploaded: typeof post.created_at === 'number' ? new Date(post.created_at * 1000).toISOString().slice(0, 10) : '',
      contentRating: ratingOf(post.rating),
      coverRating: ratingOf(post.rating),
      authors: post.author ? [String(post.author)] : [],
    };
  }

  const ratingOpt = {
    key: 'rating',
    label: '分级',
    type: 'select',
    default: '',
    values: [
      { value: '', label: '全部' },
      { value: 'safe', label: 'Safe' },
      { value: 'questionable', label: 'Questionable' },
      { value: 'explicit', label: 'Explicit（需切 .com）' },
    ],
  };

  const sortOpt = {
    key: 'sort',
    label: '排序',
    type: 'select',
    default: 'score',
    values: [
      { value: 'score', label: '高分优先' },
      { value: 'date', label: '最新发布' },
    ],
  };

  Park.register({
    key: 'konachan',
    name: 'Konachan',
    version: '0.0.1',
    minAppVersion: '0.10.5',
    type: 'comic',
    category: 'illustration',
    color: '#6366F1',
    description: 'Konachan 高分辨率二次元壁纸与插画图库，支持官方 JSON API、标签联想与原图下载',
    homepage: 'https://konachan.net',
    domains: ['konachan.net', 'konachan.com'],
    linkPatterns: ['konachan\\.(?:net|com)/post/show/(\\d+)'],
    idPattern: '^(\\d{1,12})$',
    imageHeaders: { Referer: 'https://konachan.net/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    settings: [
      {
        key: 'host',
        label: '站点线路',
        type: 'select',
        default: 'net',
        values: [
          { value: 'net', label: 'konachan.net（免验证，全年龄高清壁纸）' },
          { value: 'com', label: 'konachan.com（含 R18，可能触发 CF 验证）' },
        ],
      },
    ],
    defaultFeed: 'popular',
    feeds: [
      { key: 'popular', label: '热门高分', options: [ratingOpt, sortOpt], commonFilters: { score: { range: true } } },
      { key: 'latest', label: '最新', options: [ratingOpt], commonFilters: { score: { range: true } } },
    ],
    searchFilters: [ratingOpt, { key: 'sort', label: '排序', type: 'select', default: '', values: [{ value: '', label: '默认' }, { value: 'score', label: '高分' }, { value: 'date', label: '最新' }] }],
    searchCommonFilters: { score: { range: true } },
    searchHint: '支持英文标签与下划线连接（如 genshin_impact），可在站点设置切换 .com 解锁 R18',
    i18n: {
      'zh-Hant': { '热门高分': '熱門高分', '站点线路': '站點線路' },
      'en': { '热门高分': 'Popular', '站点线路': 'Site Mirror' },
    },

    async listing(req, isFeed, feedKey) {
      const base = baseOf(this);
      const opts = (isFeed ? req.options : req.filters) || {};
      const rating = String(opts.rating || '');
      const sort = String(opts.sort || (isFeed ? (feedKey === 'latest' ? 'date' : 'score') : ''));
      const rawText = isFeed ? '' : String(req.keyword || '').trim();
      let words = rawText ? rawText.split(/\s+/).filter(Boolean) : [];
      if (rating) {
        words = words.filter(function (w) { return !/^-?rating:/i.test(w); });
        words.push('rating:' + rating);
      }
      if (sort) {
        words = words.filter(function (w) { return !/^-?order:/i.test(w); });
        words.push('order:' + (sort === 'date' ? 'id' : 'score'));
      }
      const score = req.common && req.common.score;
      if (score && (score.min !== undefined || score.max !== undefined)) {
        words = words.filter(function (w) { return !/^-?score:/i.test(w); });
        words.push('score:' + (score.min == null ? '' : score.min) + '..' + (score.max == null ? '' : score.max));
      }
      const page = pageOf(req.page);
      let rows = await apiGet(this, '/post.json', { limit: 20, page: page, tags: words.join(' ') });
      // 如果单关键词搜索无结果，尝试通过标签补全自动匹配最热门完整标签（如 genshin -> genshin_impact）
      if (!isFeed && !rows.length && page === 1 && rawText && !/\s/.test(rawText) && !rawText.includes(':')) {
        try {
          const matched = await apiGet(this, '/tag.json', { name: rawText + '*', order: 'count', limit: 1 });
          if (matched && matched[0] && matched[0].name && matched[0].name !== rawText) {
            const altWords = words.map(function (w) { return w === rawText ? matched[0].name : w; });
            rows = await apiGet(this, '/post.json', { limit: 20, page: page, tags: altWords.join(' ') });
          }
        } catch (_) {}
      }
      return {
        items: rows.map(function (p) { return itemOf(p, base); }).filter(Boolean),
        page: page,
        hasNext: rows.length >= 20,
      };
    },

    async feed(key, req) {
      if (key !== 'popular' && key !== 'latest') throw Park.error('CONFIG', '未知列表');
      return this.listing(req || {}, true, key);
    },

    async search(req) {
      if (!String((req && req.keyword) || '').trim()) return { items: [], page: 1, hasNext: false };
      return this.listing(req || {}, false, '');
    },

    async searchSuggestions(keyword) {
      const m = /^(.*\s)?(-?)([^\s:]+)$/.exec(String(keyword || ''));
      if (!m) return [];
      const rows = await apiGet(this, '/tag.json', { name: m[3] + '*', order: 'count', limit: 10 });
      return rows.filter(function (r) { return r && typeof r.name === 'string'; }).slice(0, 10).map(function (r) {
        return { keyword: (m[1] || '') + m[2] + r.name, label: r.name.replace(/_/g, ' '), subtitle: '' };
      });
    },

    async detail(id) {
      const key = validId(id);
      const base = baseOf(this);
      const rows = await apiGet(this, '/post.json', { tags: 'id:' + key, limit: 1 });
      const post = rows.find(function (r) { return String(r && r.id) === key; });
      if (!post) throw Park.error('NOT_FOUND', '图片不存在');
      const item = itemOf(post, base);
      const tags = String(post.tags || '').split(/\s+/).filter(Boolean).map(function (name) {
        return { name: name.replace(/_/g, ' '), keyword: name };
      });
      return Object.assign({}, item, {
        description: [
          post.width && post.height ? '分辨率：' + post.width + '×' + post.height : '',
          '评分：' + (post.score || 0),
          post.source ? '来源：' + post.source : '',
        ].filter(Boolean).join('\n'),
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags }] : [],
        chapters: null,
        singleChapterId: '_',
      });
    },

    async chapter(id) {
      const key = validId(id);
      const base = baseOf(this);
      const rows = await apiGet(this, '/post.json', { tags: 'id:' + key, limit: 1 });
      const post = rows.find(function (r) { return String(r && r.id) === key; });
      if (!post) throw Park.error('NOT_FOUND', '图片不存在');
      const url = safeUrl(post.file_url || post.jpeg_url || post.sample_url, base);
      if (!url) throw Park.error('NOT_FOUND', '原图不存在');
      return {
        pages: [{
          url: url,
          headers: { Referer: base + '/' },
          width: Number(post.width) || undefined,
          height: Number(post.height) || undefined,
        }],
      };
    },
  });
})();
