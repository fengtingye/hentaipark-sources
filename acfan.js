/* ACFAN（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 接口全部实测于 2026-12-08：列表 POST /api/comics/base/public/findListPc， */
/* 详情 GET /api/comics/base/public/info，章节 GET /api/comics/base/public/chapterInfo， */
/* 搜索 GET /api/search/public/keyWord?searchType=2。图片地址 = 同次响应里的 domain + 相对路径。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */
/* 图片：图片 CDN 对无 UA 请求返回 403，App 原生图片请求拿不到图；imageNetwork 声明后原生失败走浏览器重试。 */
/* 图片 CDN 域名（kgjci.com / dfgwsx.com / kufogu.com）会新增，出现新域名时补进 imageNetwork.domains。 */
/* 图片请求默认加浏览器 UA：CDN 挡空 UA 与 okhttp UA，只认浏览器 UA；imageNetwork 保留作兜底。 */

(function () {
  'use strict';

  const BASE = 'https://rtt5.l24occ7t.work';
  const PAGE_SIZE = 20;

  const wait = Park.utils.rateLimiter(300);

  function joinUrl(domain, path) {
    const raw = String(path || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    const base = String(domain || '').trim().replace(/\/+$/, '');
    if (!base) return raw;
    return base + '/' + raw.replace(/^\/+/, '');
  }

  function parseData(response) {
    let payload;
    try {
      payload = JSON.parse(response.body || '');
    } catch (_) {
      throw Park.error('PARSE', '站点返回数据无法解析');
    }
    if (!payload || payload.code !== 200 || !payload.data) {
      if (payload && payload.code === 404) throw Park.error('NOT_FOUND', '作品不存在');
      throw Park.error('PARSE', '站点返回数据异常');
    }
    return payload.data;
  }

  async function getJson(source, url, params) {
    await wait();
    const response = await source.http.get(url, params ? { params: params } : {});
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return parseData(response);
  }

  async function postJson(source, url, body) {
    await wait();
    const response = await source.http.request({ url: url, method: 'POST', json: body });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return parseData(response);
  }

  function toItem(raw, domain) {
    const id = String(raw.comicsId || '');
    if (!id) return null;
    const title = String(raw.comicsTitle || '').trim();
    if (!title) return null;
    const item = {
      id: id,
      title: title,
      cover: joinUrl(domain, raw.coverImg || ''),
    };
    const n = Number(raw.chapterNewNum || 0);
    if (n > 0) item.subtitle = '更新至第' + n + '话';
    if (raw.isEnd === true) item.badge = '完结';
    else if (raw.isEnd === false) item.badge = '连载';
    return item;
  }

  function pageOf(items, total, page) {
    const n = Number(total || 0);
    return {
      items: items,
      page: page,
      hasNext: n > 0 ? page * PAGE_SIZE < n : items.length >= PAGE_SIZE,
    };
  }

  Park.register({
    key: 'acfan',
    name: 'ACFAN',
    version: '0.0.3',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'doujin',
    color: '#F5114C',
    description: 'ACFAN 禁漫漫画，支持最新、连载/完结分类与搜索',
    homepage: BASE,
    domains: ['rtt5.l24occ7t.work', 'acfan.pro'],
    linkPatterns: [
      'rtt5\\.l24occ7t\\.work/mobile/comics/(\\d+)',
      'acfan\\.pro/(?:mobile/)?comics/(\\d+)',
    ],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: 'https://rtt5.l24occ7t.work/', 'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
    imageNetwork: { mode: 'browser', origin: 'https://rtt5.l24occ7t.work', domains: ['kgjci.com', 'dfgwsx.com', 'kufogu.com'] },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'ongoing', label: '连载' },
      { key: 'completed', label: '完结' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const body = { restricted: 0, page: n, pageSize: PAGE_SIZE };
      if (key === 'completed') body.isEnd = true;
      else if (key === 'ongoing') body.isEnd = false;
      const data = await postJson(this, BASE + '/api/comics/base/public/findListPc', body);
      const items = [];
      const seen = new Set();
      for (const raw of (data.data || [])) {
        const item = toItem(raw, data.domain);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return pageOf(items, data.total, n);
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const data = await getJson(this, BASE + '/api/search/public/keyWord', {
        searchWord: term, page: n, pageSize: PAGE_SIZE, searchType: 2,
      });
      const items = [];
      const seen = new Set();
      for (const raw of (data.comicsList || [])) {
        const item = toItem(raw, data.domain);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return pageOf(items, data.count, n);
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const data = await getJson(this, BASE + '/api/comics/base/public/info', { comicsId: key });
      const title = String(data.comicsTitle || '').trim();
      if (!title) throw Park.error('NOT_FOUND', '作品不存在');
      const chapters = [];
      for (const ch of (data.chapterList || [])) {
        const cid = String(ch.chapterId || '');
        if (!cid) continue;
        chapters.push({
          id: cid,
          title: String(ch.chapterTitle || '').trim() || ('第' + ch.chapterNum + '话'),
        });
      }
      const tags = [];
      for (const c of (data.classList || [])) {
        const name = String(c.title || '').trim();
        if (name) tags.push({ name: name, keyword: name });
      }
      const n = Number(data.chapterNewNum || 0);
      return {
        id: key,
        title: title,
        cover: joinUrl(data.domain, data.coverImg || ''),
        url: BASE + '/mobile/comics/' + key,
        description: '',
        authors: data.authorName ? [String(data.authorName)] : [],
        subtitle: (data.isEnd ? '已完结' : '连载中') + (n > 0 ? ' · 更新至第' + n + '话' : ''),
        badge: data.isEnd ? '完结' : '连载',
        tags: tags.length ? [{ namespace: 'tag', label: '分类', tags: tags }] : [],
        chapters: chapters.length ? chapters : null,
      };
    },

    async chapter(id, chapterId) {
      const key = String(id || '').trim();
      const cid = String(chapterId || '').trim();
      if (!/^\d+$/.test(key) || !/^\d+$/.test(cid)) throw Park.error('NOT_FOUND', '章节不存在');
      const data = await getJson(this, BASE + '/api/comics/base/public/chapterInfo', {
        chapterId: cid, comicsId: key,
      });
      let list = data.imgList || data.imageList || data.images || [];
      if (typeof list === 'string') {
        list = list.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      }
      const auth = Array.isArray(data.authImgList) ? data.authImgList : [];
      const pages = [];
      for (let i = 0; i < list.length; i++) {
        const url = joinUrl(data.domain, list[i]);
        if (!url) continue;
        const page = { url: url };
        const fallback = joinUrl(data.domain, auth[i] || '');
        if (fallback && fallback !== url) page.fallbacks = [fallback];
        pages.push(page);
      }
      if (!pages.length) throw Park.error('PARSE', '未解析到章节图片');
      return { pages: pages };
    },

  });
})();
