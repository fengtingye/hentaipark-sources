/* HentaiEra（hentaiera.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://hentaiera.com';
  const wait = Park.utils.rateLimiter(250);
  const cache = new Map();
  const EXT_MAP = { j: 'jpg', p: 'png', w: 'webp', g: 'gif' };

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^\d{1,12}$/.test(id)) throw Park.error('NOT_FOUND', '本子编号无效');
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
    const fixed = text.indexOf('//') === 0 ? 'https:' + text : text;
    try {
      const u = new URL(fixed, BASE + '/');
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
    for (const box of doc.querySelectorAll('.thumb')) {
      const link = box.querySelector('.gallery_title a[href*="/gallery/"], a[href*="/gallery/"]');
      if (!link) continue;
      const m = /\/gallery\/(\d+)/.exec(String(link.getAttribute('href') || ''));
      if (!m || seen.has(m[1])) continue;
      const title = textOf(box.querySelector('.gallery_title a, .gallery_title')) || textOf(link);
      if (!title) continue;
      const img = box.querySelector('.inner_thumb img, img');
      const cover = img ? absolute(img.getAttribute('data-src') || img.getAttribute('src')) : '';
      const cat = textOf(box.querySelector('.thumb_cat'));
      const item = { id: m[1], title: title, cover: cover };
      if (cat) item.category = cat;
      seen.add(m[1]);
      items.push(item);
    }
    return items;
  }

  function hasNextPage(doc, page) {
    for (const a of doc.querySelectorAll('.pagination a[href]')) {
      const href = String(a.getAttribute('href') || '');
      if (href.indexOf('page=' + (page + 1)) >= 0 || href.indexOf('/pag/' + (page + 1)) >= 0) return true;
      if (/next|»/i.test(textOf(a)) && !a.closest('.disabled')) return true;
    }
    return false;
  }

  async function loadDetail(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;

    const url = BASE + '/gallery/' + key + '/';
    const html = await loadHtml(source, url);
    const doc = Park.html.parse(html);
    const title = textOf(doc.querySelector('.info h1, h1'));
    if (!title) throw Park.error('NOT_FOUND', '本子不存在');
    const coverImg = doc.querySelector('.left_cover img, .cover img, .gallery_thumb img');
    const cover = coverImg ? absolute(coverImg.getAttribute('data-src') || coverImg.getAttribute('src')) : '';
    const loadDir = (doc.querySelector('#load_dir') && doc.querySelector('#load_dir').getAttribute('value')) || '';
    const loadId = (doc.querySelector('#load_id') && doc.querySelector('#load_id').getAttribute('value')) || '';
    const loadPages = Number((doc.querySelector('#load_pages') && doc.querySelector('#load_pages').getAttribute('value')) || 0);

    let gth = {};
    const gthMatch = /g_th\s*=\s*\$\.parseJSON\('([^']+)'\)|g_th\s*=\s*(\{[\s\S]*?\});/.exec(html);
    if (gthMatch) {
      try { gth = JSON.parse(gthMatch[1] || gthMatch[2]); } catch (_) { gth = {}; }
    }
    let imgHost = 'https://m1.hentaiera.com';
    if (cover) {
      try { imgHost = new URL(cover).origin; } catch (_) {}
    }

    const pages = [];
    const total = Math.max(loadPages, Object.keys(gth).length);
    for (let i = 1; i <= total; i += 1) {
      const spec = String(gth[String(i)] || 'j,0,0').split(',');
      const ext = EXT_MAP[spec[0]] || 'jpg';
      const w = Number(spec[1]) || undefined;
      const h = Number(spec[2]) || undefined;
      if (loadDir && loadId) {
        pages.push({ url: imgHost + '/' + loadDir + '/' + loadId + '/' + i + '.' + ext, width: w, height: h });
      }
    }

    const tagGroups = [];
    const authors = [];
    for (const row of doc.querySelectorAll('.galleries_info li, .info .tags')) {
      const labelEl = row.querySelector('.tags_text, .item_name');
      const label = textOf(labelEl).replace(/:$/, '');
      const list = [];
      for (const a of row.querySelectorAll('a.tag, a.tag_btn')) {
        const rawName = textOf(a).replace(/\s*\d[\d,kKmM]*$/, '').trim();
        if (!rawName) continue;
        list.push({ name: rawName, keyword: rawName });
        if (/artist/i.test(label)) authors.push(rawName);
      }
      if (list.length) tagGroups.push({ namespace: (label || 'tag').toLowerCase(), label: label || '标签', tags: list });
    }

    const entry = {
      id: key,
      title: title,
      url: url,
      cover: cover || (pages[0] ? pages[0].url : ''),
      authors: authors,
      tags: tagGroups,
      pages: pages,
    };
    cache.set(key, { value: entry, time: now });
    while (cache.size > 20) cache.delete(cache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'hentaiera',
    name: 'HentaiEra',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'doujin',
    color: '#DC2626',
    description: 'HentaiEra 同人志与本子图库，支持最新、热门、中文/分类浏览、搜索与高速原图直链',
    homepage: BASE,
    domains: ['hentaiera.com'],
    linkPatterns: ['hentaiera\\.com/(?:gallery|view)/(\\d+)'],
    idPattern: '^(\\d{1,12})$',
    imageHeaders: { Referer: BASE + '/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'popular', label: '热门' },
      { key: 'chinese', label: '中文' },
      { key: 'doujinshi', label: '同人志' },
      { key: 'manga', label: '单行本' },
    ],
    i18n: {
      'zh-Hant': { '最新': '最新', '热门': '熱門', '中文': '中文', '同人志': '同人誌', '单行本': '單行本' },
      'en': { '最新': 'Latest', '热门': 'Popular', '中文': 'Chinese', '同人志': 'Doujinshi', '单行本': 'Manga' },
    },

    async feed(key, { page = 1 } = {}) {
      const n = pageOf(page);
      const map = {
        latest: BASE + '/?page=' + n,
        popular: BASE + '/search/?key=&pp=1&page=' + n,
        chinese: BASE + '/language/chinese/?page=' + n,
        doujinshi: BASE + '/category/doujinshi/?page=' + n,
        manga: BASE + '/category/manga/?page=' + n,
      };
      const url = map[key];
      if (!url) throw Park.error('CONFIG', '未知列表');
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const url = BASE + '/search/?key=' + encodeURIComponent(term) + '&page=' + n;
      const doc = Park.html.parse(await loadHtml(this, url));
      return { items: parseList(doc), page: n, hasNext: hasNextPage(doc, n) };
    },

    async detail(id) {
      const entry = await loadDetail(this, id);
      return {
        id: entry.id,
        title: entry.title,
        cover: entry.cover,
        pages: entry.pages.length,
        url: entry.url,
        description: '',
        authors: entry.authors,
        tags: entry.tags,
        chapters: null,
        singleChapterId: '_',
        thumbnails: entry.pages.slice(0, 6).map(function (p) { return p.url; }),
      };
    },

    async chapter(id) {
      const entry = await loadDetail(this, id);
      if (!entry.pages.length) throw Park.error('PARSE', '未解析到本子页面');
      return { pages: entry.pages };
    },
  });
})();
