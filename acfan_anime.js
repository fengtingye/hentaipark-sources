/* ACFAN动漫（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 接口全部实测于 2026-12-09：列表 GET /api/video/public/newGetByClassify?classifyTitle=动漫， */
/* 详情 GET /api/video/public/getVideoById，搜索 GET /api/search/public/keyWord?searchType=1， */
/* 播放 GET /api/m3u8/public/decode/authPath?path=&auth_key=（直接返回 m3u8 清单文本）。 */
/* 直链 m3u8 必须带 auth_key 解码，直接请求 playPath 会 403；封面地址 = 同次响应的 domain + 相对路径， */
/* 详情封面用 authImageCdn + authCoverImg（带 auth_key，直接拼 coverImg 会 403）。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */
/* 图片：封面是异或加密的（前 100 字节，key 2020-zq3-888），直连拿到的不是合法图片， */
/*   须经 settings.imageProxy 指定的 Worker 解密后才能显示，见 acfan.js 0.0.6。 */
/* 视频：流本身是标准 AES-128 HLS（密钥 16 字节、IV 全零，分片 AES 加密），不是异或加密， */
/*   内容没问题。问题在传输：密钥和分片所在的视频 CDN 对 okhttp UA 返回 403，App 播放器 */
/*   拿不到密钥/分片就报“流媒体无效”。 */
/*   旧做法（已废弃）：videos() 拼内联 manifest + keys 表，依赖 Worker 的 ?b64=1 把密钥 */
/*   转 Base64；但线上 Worker 一直是旧版、没有 b64，keys 表恒为空，App 校验不过就报 */
/*   “媒体数据无效”；且旧做法把 url 填成分片目录，不是可取的清单地址。 */
/*   新做法（2026-12-09 晚，对齐官方内置源的常规 HLS 做法）：videos() 先用解码接口取回 */
/*   清单验真（主线路失败换 cdnList 镜像），再把“取清单”交给 Worker：url 是 Worker 的 */
/*   ?manifest=1&url=<解码接口地址>，Worker 取回清单、把密钥 URI 和分片地址全部改走 */
/*   Worker 后返回；播放器按清单自己取密钥/分片（二进制直通，不用经过插件的字符串 */
/*   body，也就不用 Base64）。Worker 必须用含 ?manifest=1 的新版，旧版没有这个入口。 */
/*   media 补上 scope: 'session'（官方内置源一致写法）。 */
/* 图片 CDN 域名（kgjci.com / dfgwsx.com / kufogu.com）会新增，出现新域名时补进 imageNetwork.domains。 */
/* 注意：不要在 imageHeaders 里加 User-Agent，App 会报“流媒体请求包含不允许的请求头”；图片走 imageNetwork 浏览器兜底。 */

(function () {
  'use strict';

  const BASE = 'https://rtt5.l24occ7t.work';
  const PAGE_SIZE = 30;

  const wait = Park.utils.rateLimiter(300);

  // settings.imageProxy：Cloudflare Worker 地址（图片解密 + 视频中转共用）。
  // 归一化：去掉设置里粘贴时可能多出来的 %2D 编码和多余空白/斜杠（App 的 Dart 侧
  // 解析带 % 的主机名会直接报错），解析成标准 origin。
  function proxyBase(source) {
    let base = '';
    try { base = String((source && source.config && source.config.imageProxy) || '').trim(); } catch (_) { base = ''; }
    if (!base) return '';
    base = base.replace(/%2D/gi, '');
    // 只填了域名没写 https:// 时补上，否则拼出的地址没有协议头，App 无法请求。
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    // 复制时多带了一个句号会让主机名带尾点，App 握手失败；去掉末尾的点和斜杠。
    base = base.replace(/[\/.]+$/, '');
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

  function toVideoItem(raw, domain, proxy) {
    const id = String(raw.videoId || '');
    if (!id) return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const coverList = Array.isArray(raw.coverImg) ? raw.coverImg : [];
    const item = {
      id: id,
      title: title,
      cover: proxied(proxy, joinUrl(domain, coverList[0] || '')),
      coverAspect: 16 / 9,
    };
    const duration = Number(raw.playTime || 0);
    if (duration > 0) item.duration = duration;
    const views = Number(raw.fakeWatchNum || 0);
    if (views > 0) item.views = views;
    const likes = Number(raw.fakeLikes || 0);
    if (likes > 0) item.likes = likes;
    const uploaded = String(raw.createdAt || '').trim();
    if (uploaded) item.uploaded = uploaded;
    if (Array.isArray(raw.tagTitles) && raw.tagTitles.length) {
      item.tags = raw.tagTitles.map(function (t) { return String(t); });
    }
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

  function decodeUrl(path, authKey, domain) {
    let url = BASE + '/api/m3u8/public/decode/authPath?path=' + encodeURIComponent(path) +
      '&auth_key=' + encodeURIComponent(authKey);
    if (domain) url += '&domain=' + encodeURIComponent(domain);
    return url;
  }

  // 清单中转地址：播放器用它取清单，Worker 取回清单、把密钥 URI 和分片地址
  // 全部改走 Worker 后返回。代理为空时返回解码地址原文（尽力直连）。
  function manifestUrl(base, decodeUrlText) {
    if (!base) return decodeUrlText;
    // 路径带 playlist.m3u8：播放器按后缀认出这是清单；Worker 只认 ?manifest=1&url= 参数。
    return base + '/playlist.m3u8?manifest=1&url=' + encodeURIComponent(decodeUrlText);
  }
  Park.register({
    key: 'acfan-anime',
    name: 'ACFAN动漫',
    version: '0.0.11',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'anime',
    color: '#F5114C',
    description: 'ACFAN 动漫视频，支持最新、最多播放、最多点赞与搜索',
    homepage: BASE,
    domains: ['rtt5.l24occ7t.work', 'acfan.pro', 'acfa-img.fantingyang.workers.dev'],
    linkPatterns: [
      'rtt5\\.l24occ7t\\.work/mobile/play/(\\d+)',
      'acfan\\.pro/(?:mobile/)?play/(\\d+)',
    ],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: 'https://rtt5.l24occ7t.work/' },
    imageNetwork: { mode: 'browser', origin: 'https://rtt5.l24occ7t.work', domains: ['kgjci.com', 'dfgwsx.com', 'kufogu.com'] },
    network: { mode: 'auto', vpnHint: true },
    media: { mode: 'native', scope: 'session', origin: BASE, domains: ['acfa-img.fantingyang.workers.dev'] },
    settings: [
      {
        key: 'imageProxy',
        label: '代理地址',
        type: 'text',
        description: '图片解密与视频中转代理（Cloudflare Worker 地址，如 https://acfa-img.fantingyang.workers.dev），留空则直连；封面须经它解密，播放清单的密钥与分片须经它中转',
        default: '',
      },
    ],
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'mostPlayed', label: '最多播放' },
      { key: 'mostLiked', label: '最多点赞' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const sortType = key === 'mostPlayed' ? 2 : key === 'mostLiked' ? 3 : 1;
      const data = await getJson(this, BASE + '/api/video/public/newGetByClassify', {
        page: n, pageSize: PAGE_SIZE, sortType: sortType, classifyTitle: '动漫',
      });
      const proxy = proxyBase(this);
      const items = [];
      const seen = new Set();
      for (const raw of (data.data || [])) {
        const item = toVideoItem(raw, data.domain, proxy);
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
        searchWord: term, page: n, pageSize: PAGE_SIZE, searchType: 1,
      });
      const proxy = proxyBase(this);
      const items = [];
      const seen = new Set();
      for (const raw of (data.videoList || [])) {
        const item = toVideoItem(raw, data.domain, proxy);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return pageOf(items, data.count, n);
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const data = await getJson(this, BASE + '/api/video/public/getVideoById', { videoId: key });
      const title = String(data.title || '').trim();
      if (!title || !data.videoId) throw Park.error('NOT_FOUND', '作品不存在');
      const authCoverList = Array.isArray(data.authCoverImg) ? data.authCoverImg : [];
      const coverList = Array.isArray(data.coverImg) ? data.coverImg : [];
      const cover = authCoverList.length
        ? proxied(proxyBase(this), joinUrl(data.authImageCdn, authCoverList[0]))
        : proxied(proxyBase(this), joinUrl(data.authImageCdn, coverList[0] || ''));
      const tags = [];
      for (const t of (data.tagTitles || [])) {
        const name = String(t || '').trim();
        if (name) tags.push({ name: name, keyword: name });
      }
      const duration = Number(data.playTime || 0);
      const detail = {
        id: key,
        title: title,
        cover: cover,
        coverAspect: 16 / 9,
        url: BASE + '/mobile/play/' + key + '?from=anime',
        description: '',
        uploader: String(data.nickName || '').trim(),
        chapters: null,
      };
      if (duration > 0) detail.duration = duration;
      const views = Number(data.fakeWatchNum || 0);
      if (views > 0) detail.views = views;
      const likes = Number(data.fakeLikes || 0);
      if (likes > 0) detail.likes = likes;
      const uploaded = String(data.createdAt || '').trim();
      if (uploaded) detail.uploaded = uploaded;
      const size = Number(data.size || 0);
      if (size > 0) detail.size = size;
      if (tags.length) detail.tags = [{ namespace: 'tag', label: '标签', tags: tags }];
      return detail;
    },

    async videos(id, episodeId) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const data = await getJson(this, BASE + '/api/video/public/getVideoById', { videoId: key });
      if (!data || !data.videoId) throw Park.error('NOT_FOUND', '作品不存在');
      if (data.canWatch === false) throw Park.error('UNSUPPORTED', '该视频暂不支持播放');
      const playPath = String(data.playPath || '').trim();
      const authKey = String(data.authKey || '').trim();
      if (!playPath || !authKey) throw Park.error('PARSE', '未解析到播放地址');
      const height = Number(data.height || 0);
      const quality = height > 0
        ? { quality: height, label: height + 'P' }
        : { label: '原画' };
      // 依次试主线路和 cdnList 镜像线路：取回清单验真，通过的那条交给 Worker 中转。
      // 直接把解码地址给播放器会让它自己去取密钥/分片，视频 CDN 对 okhttp UA 返回 403，
      // 播放器拿不到数据就报“流媒体无效”。
      const attempts = [];
      attempts.push(decodeUrl(playPath, authKey, ''));
      const videoUrl = String(data.videoUrl || '').trim();
      for (const cdn of (data.cdnList || [])) {
        if (!cdn || cdn.status === false) continue;
        const domain = String(cdn.domain || '').trim();
        if (!domain) continue;
        attempts.push(decodeUrl(videoUrl, authKey, domain));
      }
      let lastError = null;
      for (const decodeUrlText of attempts) {
        try {
          await wait();
          const response = await this.http.get(decodeUrlText, {});
          if (!response || !response.ok) {
            lastError = new Error('HTTP ' + (response ? response.status : 0));
            continue;
          }
          const manifest = response.body || '';
          if (!/^#EXTM3U/m.test(manifest)) {
            lastError = new Error('no manifest');
            continue;
          }
          // 清单验真通过：把取清单交给 Worker，播放器按 Worker 返回的清单自己取密钥/分片。
          const entry = {
            url: manifestUrl(proxyBase(this), decodeUrlText),
            format: 'hls',
            label: quality.label,
            preferred: true,
            headers: { Referer: BASE + '/' },
          };
          if (quality.quality) entry.quality = quality.quality;
          return [entry];
        } catch (e) {
          lastError = e;
        }
      }
      throw Park.error('PARSE', '未解析到播放地址');
    },

  });
})();
