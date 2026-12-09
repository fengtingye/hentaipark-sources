/* ACFAN（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 接口全部实测于 2026-12-08：列表 POST /api/comics/base/public/findListPc， */
/* 详情 GET /api/comics/base/public/info，章节 GET /api/comics/base/public/chapterInfo， */
/* 搜索 GET /api/search/public/keyWord?searchType=2。图片地址 = 同次响应里的 domain + 相对路径。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */
/* 图片：ACFAN 图片前 100 字节按 key「2020-zq3-888」循环异或加密，原图不是合法图片， */
/* App 原生和浏览器请求都拿不到可显示的图片（报错“服务器返回的不是图片”）；App 的 */
/* imageDecrypt 只支持 AES-CBC，解不了异或。解决办法：图片走 Cloudflare Worker 解密代理 */
/* （见 acfan-img-worker.js），地址填在下方 settings 的 imageProxy 里，留空则用原图地址。 */
/* 图片 CDN 域名（kgjci.com / dfgwsx.com / kufogu.com）会新增，出现新域名时补进 imageNetwork.domains。 */
/* 注意：不要在 imageHeaders 里加 User-Agent，App 会报“媒体请求包含不允许的请求头”。 */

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

  function proxyBase(source) {
    let base = '';
    try { base = String((source && source.config && source.config.imageProxy) || '').trim(); } catch (_) { base = ''; }
    if (!base) return '';
    // 设置里粘贴的地址可能带百分号编码。主机名里的 %2D 基本是复制时多出来的
    // 编码（真的连字符都是直接写 -），先去掉再解析，避免 App 的 Dart 侧因主机名含 % 报错。
    base = base.replace(/%2D/gi, '');
    // 只填了域名没写 https:// 时补上，否则拼出的地址没有协议头，App 无法请求。
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    // 复制时多带了一个句号会让主机名带尾点，App 握手失败；去掉末尾的点和斜杠。
    base = base.replace(/[\/.]+$/, '');
    // 归一化：去多余空白/斜杠，解析成标准 origin。
    try {
      const u = new URL(base);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    } catch (_) { /* 不是合法 URL 时走下面的解码 */ }
    try { base = decodeURIComponent(base); } catch (_) { /* 保持原值 */ }
    return base.replace(/\/+$/, '');
  }

  function proxied(base, url) {
    const raw = String(url || '').trim();
    if (!raw || !base) return raw;
    if (!/^https?:\/\//i.test(raw)) return raw;
    return base + '/?url=' + encodeURIComponent(raw);
  }

  function toItem(raw, domain, proxy) {
    const id = String(raw.comicsId || '');
    if (!id) return null;
    const title = String(raw.comicsTitle || '').trim();
    if (!title) return null;
    const item = {
      id: id,
      title: title,
      cover: proxied(proxy, joinUrl(domain, raw.coverImg || '')),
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
    version: '0.0.8',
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
    imageHeaders: { Referer: 'https://rtt5.l24occ7t.work/' },
    imageNetwork: { mode: 'browser', origin: 'https://rtt5.l24occ7t.work', domains: ['kgjci.com', 'dfgwsx.com', 'kufogu.com'] },
    network: { mode: 'auto', vpnHint: true },
    settings: [
      {
        key: 'imageProxy',
        type: 'text',
        label: '图片解密代理地址',
        description: 'ACFAN 图片经过异或加密，App 无法直接显示。部署随附的 Cloudflare Worker（acfan-img-worker.js）后，把它的地址填在这里，如 https://acfan-img.xxx.workers.dev；留空则使用原图地址，图片仍不显示。',
        default: '',
      },
    ],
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
      const proxy = proxyBase(this);
      for (const raw of (data.data || [])) {
        const item = toItem(raw, data.domain, proxy);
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
      const proxy = proxyBase(this);
      for (const raw of (data.comicsList || [])) {
        const item = toItem(raw, data.domain, proxy);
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
        cover: proxied(proxyBase(this), joinUrl(data.domain, data.coverImg || '')),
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
      const proxy = proxyBase(this);
      for (let i = 0; i < list.length; i++) {
        const url = proxied(proxy, joinUrl(data.domain, list[i]));
        if (!url) continue;
        const page = { url: url };
        const fallback = proxied(proxy, joinUrl(data.domain, auth[i] || ''));
        if (fallback && fallback !== url) page.fallbacks = [fallback];
        pages.push(page);
      }
      if (!pages.length) throw Park.error('PARSE', '未解析到章节图片');
      return { pages: pages };
    },

  });
})();
