/* ACFAN社区（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 类型按官方插件协议 SOURCE_API.md“吃瓜图文与域名解析”：type: 'article', category: 'feed'， */
/* 列表作品填 mediaKind: 'article'，详情用 blocks（text / image / video）。 */
/* 接口全部实测于 2026-12-09：列表 GET /api/community/dynamic/public/list?page=&pageSize=， */
/* 详情 GET /api/community/dynamic/public/dynamicInfo?dynamicId=， */
/* 评论 GET /api/community/dynamic/public/commentList?dynamicId=&page=&pageSize=， */
/* 搜索 GET /api/search/public/keyWord?searchType=3。图片地址 = 同次响应里的 domain + 相对路径。 */
/* 视频帖有 videos()：与动漫/视频模块同一路做法，解码接口取清单验真后交给 Worker */
/*   清单中转（?manifest=1），播放器按清单自己取密钥/分片。旧的内联 manifest + keys */
/*   表做法已废弃（依赖 Worker ?b64=1，但线上 Worker 一直是旧版，keys 表恒为空）。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */
/* 图片：帖子图、视频封面、评论头像都是异或加密的（前 100 字节，key 2020-zq3-888）， */
/*   直连拿到的不是合法图片，须经 settings.imageProxy 指定的 Worker 解密后才能显示，见 acfan.js 0.0.6。 */
/* 图片 CDN 域名（kgjci.com / dfgwsx.com / kufogu.com）会新增，出现新域名时补进 imageNetwork.domains。 */
/* 注意：不要在 imageHeaders 里加 User-Agent，App 会报“流媒体请求包含不允许的请求头”；图片走 imageNetwork 浏览器兜底。 */
/* 0.0.15 修复社区视频报“媒体地址不在站点声明的 HTTPS 域名内”的真正原因： */
/*   列表项带 media 数组且 presentation 不是 'work' 时，App 0.15.4 把它当订阅帖， */
/*   走 SubscriptionWorkPage → SubscriptionMediaPage，而不是文章 blocks 页。 */
/*   SubscriptionMediaPage 要求视频媒体项带 episodeId，否则把空 url 当媒体地址做 */
/*   静态校验，直接抛该错误，根本不会调用 videos()。所以 feed 的 media 里视频项 */
/*   必须写 { type:'video', episodeId, preview }；detail 的 blocks 仍用 id， */
/*   文章页会自己把 block.id 映射成 episodeId。0.0.13 及更早写的是 id，故必现。 */
/* 0.0.13 起设置为空、或仍指已失效的旧地址 acfa-img（少个 n）时，统一回落到内置 */
/*   新地址 https://acfan-img.fantingyang.workers.dev，设置里填了其他有效地址时仍以 */
/*   设置为准。videos() 同时补 quality（取 video.height），与动漫/视频模块一致； */
/*   无高度时仍只标“原画”。 */
/* 最热/视频/图文分区（0.0.12）：站点没有帖子最热接口，前端 Nuxt API 清单里只有 list， */
/*   且 sortType/sort/orderBy/isHot 等参数实测全部被忽略；站点“热门”是热门话题/UP主， */
/*   不是帖子榜。三个分区在插件内做：取列表前 5 页（100 条）去重后缓存 5 分钟，最热按 */
/*   点赞+评论排序，视频只留 dynamicType=2，图文只留 dynamicType=1。 */

(function () {
  'use strict';

  const BASE = 'https://rtt5.l24occ7t.work';
  const PAGE_SIZE = 20;
  // 内置图片解密/清单中转 Worker（新地址，带 n）。设置为空或仍指已失效旧地址时回落到它。
  const DEFAULT_PROXY = 'https://acfan-img.fantingyang.workers.dev';
  const DEAD_PROXY_HOST = 'acfa-img.fantingyang.workers.dev';

  const wait = Park.utils.rateLimiter(300);

  // settings.imageProxy：Cloudflare Worker 地址（图片解密/清单中转）。
  // 归一化：去掉设置里粘贴时可能多出来的 %2D 编码和多余空白/斜杠（App 的 Dart 侧
  // 解析带 % 的主机名会直接报错），解析成标准 origin。设置为空、或仍指已失效的
  // 旧地址 acfa-img 时回落到内置新地址，否则留空会让视频走未声明的视频 CDN 直连。
  function proxyBase(source) {
    let base = '';
    try { base = String((source && source.config && source.config.imageProxy) || '').trim(); } catch (_) { base = ''; }
    if (!base) return DEFAULT_PROXY;
    base = base.replace(/%2D/gi, '');
    // 只填了域名没写 https:// 时补上，否则拼出的地址没有协议头，App 无法请求。
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    // 复制时多带了一个句号会让主机名带尾点，App 握手失败；去掉末尾的点和斜杠。
    base = base.replace(/[\/.]+$/, '');
    try {
      const u = new URL(base);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        if (u.hostname === DEAD_PROXY_HOST) return DEFAULT_PROXY;
        return u.origin;
      }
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

  function decodeUrl(path, authKey, domain) {
    let url = BASE + '/api/m3u8/public/decode/authPath?path=' + encodeURIComponent(path) +
      '&auth_key=' + encodeURIComponent(authKey);
    if (domain) url += '&domain=' + encodeURIComponent(domain);
    return url;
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
      if (payload && payload.code === 404) throw Park.error('NOT_FOUND', '帖子不存在');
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

  function excerpt(content, length) {
    const text = String(content || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return text.length > length ? text.slice(0, length) + '…' : text;
  }

  function textBlocks(content) {
    const blocks = [];
    for (const part of String(content || '').split('\n')) {
      const text = part.trim();
      if (text) blocks.push({ type: 'text', text: text });
    }
    return blocks;
  }

  function imageUrls(raw, domain, proxy) {
    const urls = [];
    for (const path of (raw.dynamicImg || [])) {
      const url = proxied(proxy, joinUrl(domain, path));
      if (url) urls.push(url);
    }
    return urls;
  }

  function videoOf(raw, domain, proxy) {
    if (raw.dynamicType !== 2 || !raw.video) return null;
    const video = raw.video;
    const id = String(video.id || '');
    if (!id) return null;
    const cover = video.coverImg && video.coverImg[0] ? proxied(proxy, joinUrl(domain, video.coverImg[0])) : '';
    return { id: id, preview: cover, playTime: Number(video.playTime || 0) };
  }

  function mediaOf(raw, domain, proxy) {
    const media = [];
    for (const url of imageUrls(raw, domain, proxy)) {
      media.push({ type: 'image', url: url, preview: url });
    }
    const video = videoOf(raw, domain, proxy);
    // 帖子带 media 数组时 App 当作订阅帖，点开走 SubscriptionMediaPage：
    // 视频项必须用 episodeId（不是 id），否则它把空 url 当媒体地址校验，
    // 直接报“媒体地址不在站点声明的 HTTPS 域名内”，不会调用 videos()。
    if (video) media.push({ type: 'video', episodeId: video.id, preview: video.preview });
    return media;
  }

  function toItem(raw, domain, proxy) {
    const id = String(raw.dynamicId || '');
    if (!id) return null;
    const content = String(raw.content || '').trim();
    if (!content) return null;
    const images = imageUrls(raw, domain, proxy);
    const video = videoOf(raw, domain, proxy);
    const author = String(raw.nickName || '').trim();
    const item = {
      id: id,
      title: excerpt(content, 40),
      text: content,
      presentation: 'post',
      date: String(raw.createdAt || ''),
      url: BASE + '/mobile/community/' + id,
      cover: images[0] || (video ? video.preview : ''),
      coverImages: images,
      mediaKind: 'article',
      authors: author ? [author] : [],
      uploader: author,
      likes: Number(raw.fakeLikes || 0),
      views: Number(raw.lookedNum || 0),
      commentsAvailable: true,
    };
    const media = mediaOf(raw, domain, proxy);
    if (media.length) item.media = media;
    if (video) item.badge = '视频';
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

  // 清单中转地址：播放器用它取清单，Worker 取回清单、把密钥 URI 和分片地址
  // 全部改走 Worker 后返回。base 恒为 Worker 地址（设置为空时已回落到内置地址）。
  function manifestUrl(base, decodeUrlText) {
    if (!base) return decodeUrlText;
    // 路径带 playlist.m3u8：播放器按后缀认出这是清单；Worker 只认 ?manifest=1&url= 参数。
    return base + '/playlist.m3u8?manifest=1&url=' + encodeURIComponent(decodeUrlText);
  }

  // 最热/视频/图文分区用的缓存：列表前 5 页（100 条）原始帖子，5 分钟有效。
  const HOT_PAGES = 5;
  const HOT_TTL_MS = 5 * 60 * 1000;
  let rankedCache = { at: 0, raws: [], domain: '' };

  function hotScore(raw) {
    return Number(raw.fakeLikes || 0) + Number(raw.commentNum || 0);
  }

  async function loadRanked(source) {
    const now = Date.now();
    if (rankedCache.raws.length && now - rankedCache.at < HOT_TTL_MS) return rankedCache;
    const raws = [];
    const seen = new Set();
    let domain = '';
    for (let p = 1; p <= HOT_PAGES; p++) {
      const data = await getJson(source, BASE + '/api/community/dynamic/public/list', {
        page: p, pageSize: PAGE_SIZE,
      });
      domain = data.domain || domain;
      for (const raw of (data.data || [])) {
        const id = String(raw.dynamicId || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        raws.push(raw);
      }
    }
    rankedCache = { at: now, raws: raws, domain: domain };
    return rankedCache;
  }

  function sliceFrom(raws, domain, proxy, n, pick) {
    const picked = pick ? raws.filter(pick) : raws;
    const total = picked.length;
    const start = (n - 1) * PAGE_SIZE;
    const items = [];
    const seen = new Set();
    for (const raw of picked.slice(start, start + PAGE_SIZE)) {
      const item = toItem(raw, domain, proxy);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    return { items: items, page: n, hasNext: start + PAGE_SIZE < total };
  }

  Park.register({
    key: 'acfan-community',
    name: 'ACFAN社区',
    version: '0.0.15',
    minAppVersion: '0.9.2',
    type: 'article',
    category: 'feed',
    color: '#F5114C',
    description: 'ACFAN 社区帖子，支持最新/最热/视频/图文分区、帖子搜索、详情与评论',
    homepage: BASE + '/mobile/community/list/1',
    domains: ['rtt5.l24occ7t.work', 'acfan.pro', 'acfa-img.fantingyang.workers.dev', 'acfan-img.fantingyang.workers.dev'],
    linkPatterns: [
      'rtt5\\.l24occ7t\\.work/mobile/community/(\\d+)',
      'acfan\\.pro/(?:mobile/)?community/(\\d+)',
    ],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: 'https://rtt5.l24occ7t.work/' },
    imageNetwork: { mode: 'browser', origin: 'https://rtt5.l24occ7t.work', domains: ['kgjci.com', 'dfgwsx.com', 'kufogu.com'] },
    network: { mode: 'auto', vpnHint: true },
    media: { mode: 'native', scope: 'session', origin: BASE, domains: ['acfa-img.fantingyang.workers.dev', 'acfan-img.fantingyang.workers.dev'] },
    settings: [
      {
        key: 'imageProxy',
        label: '代理地址',
        type: 'text',
        description: '图片解密代理（Cloudflare Worker 地址，如 https://acfan-img.fantingyang.workers.dev）；留空则使用内置代理地址，帖子图、视频封面、评论头像须经它解密',
        default: '',
      },
    ],
    browseLayout: 'list',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'hot', label: '最热' },
      { key: 'video', label: '视频' },
      { key: 'image', label: '图文' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const proxy = proxyBase(this);
      if (key === 'hot' || key === 'video' || key === 'image') {
        const cache = await loadRanked(this);
        const raws = key === 'hot'
          ? cache.raws.slice().sort((a, b) => (hotScore(b) - hotScore(a)) ||
              String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          : cache.raws;
        const pick = key === 'video' ? (r) => r.dynamicType === 2
          : key === 'image' ? (r) => r.dynamicType === 1 : null;
        return sliceFrom(raws, cache.domain, proxy, n, pick);
      }
      const data = await getJson(this, BASE + '/api/community/dynamic/public/list', {
        page: n, pageSize: PAGE_SIZE,
      });
      const items = [];
      const seen = new Set();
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
        searchWord: term, page: n, pageSize: PAGE_SIZE, searchType: 3,
      });
      const proxy = proxyBase(this);
      const items = [];
      const seen = new Set();
      for (const raw of (data.dynamicList || [])) {
        const item = toItem(raw, data.domain, proxy);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return pageOf(items, data.count, n);
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '帖子不存在');
      const envelope = await getJson(this, BASE + '/api/community/dynamic/public/dynamicInfo', {
        dynamicId: key,
      });
      const raw = envelope.data || {};
      const content = String(raw.content || '').trim();
      if (!content || String(raw.dynamicId || '') !== key) {
        throw Park.error('NOT_FOUND', '帖子不存在');
      }
      const domain = envelope.domain || '';
      const proxy = proxyBase(this);
      const author = String(raw.nickName || '').trim();
      const images = imageUrls(raw, domain, proxy);
      const video = videoOf(raw, domain, proxy);
      const blocks = textBlocks(content);
      for (const url of images) blocks.push({ type: 'image', url: url });
      if (video) blocks.push({ type: 'video', id: video.id, preview: video.preview });
      return {
        id: key,
        title: excerpt(content, 40),
        text: content,
        presentation: 'post',
        date: String(raw.createdAt || ''),
        url: BASE + '/mobile/community/' + key,
        cover: images[0] || (video ? video.preview : ''),
        coverImages: images,
        mediaKind: 'article',
        description: content,
        authors: author ? [author] : [],
        uploader: author,
        likes: Number(raw.fakeLikes || 0),
        views: Number(raw.lookedNum || 0),
        commentsAvailable: true,
        tags: [],
        chapters: null,
        blocks: blocks,
      };
    },

    async comments(workId, { page }) {
      const key = String(workId || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '帖子不存在');
      const n = Math.max(1, Math.floor(Number(page) || 1));
      // 实测：接口 page=1 与 page=2 返回同一批，page=3 起才是下一批；
      // 两帖（2380228、2173510）均如此。请求页按 page=1→1、page>=2→page+1 换算。
      const apiPage = n === 1 ? 1 : n + 1;
      const data = await getJson(this, BASE + '/api/community/dynamic/public/commentList', {
        dynamicId: key, page: apiPage, pageSize: PAGE_SIZE,
      });
      const proxy = proxyBase(this);
      const items = [];
      for (const raw of (data.data || [])) {
        const cid = String(raw.commentId || '');
        const text = String(raw.content || '').trim();
        if (!cid || !text) continue;
        const author = String(raw.nickName || '').trim();
        items.push({
          id: cid,
          author: {
            name: author,
            avatar: proxied(proxy, joinUrl(data.domain, raw.logo || '')),
          },
          body: [{ type: 'text', text: text }],
          date: String(raw.createdAt || ''),
          likes: Number(raw.fakeLikes || 0),
          replyCount: Number(raw.replyNum || 0),
          parentId: Number(raw.parentId || 0),
        });
      }
      const total = Number(data.total || 0);
      return {
        items: items,
        page: n,
        total: total,
        hasNext: total > 0 ? n * PAGE_SIZE < total : items.length >= PAGE_SIZE,
      };
    },

    async videos(id, episodeId) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '帖子不存在');
      const envelope = await getJson(this, BASE + '/api/community/dynamic/public/dynamicInfo', {
        dynamicId: key,
      });
      const raw = envelope.data || {};
      const video = raw.video || null;
      if (!video || raw.dynamicType !== 2) throw Park.error('NOT_FOUND', '该帖子没有视频');
      const videoUrl = String(video.videoUrl || '').trim();
      const authKey = String(video.authKey || '').trim();
      if (!videoUrl || !authKey) throw Park.error('UNSUPPORTED', '该视频暂不支持播放');
      // 依次试主线路和 cdnList 镜像线路：取回清单验真，通过的那条交给 Worker 中转。
      const attempts = [];
      attempts.push(decodeUrl(videoUrl, authKey, ''));
      for (const cdn of (video.cdnList || [])) {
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
          const height = Number(video.height || 0);
          const entry = {
            url: manifestUrl(proxyBase(this), decodeUrlText),
            format: 'hls',
            label: height > 0 ? height + 'P' : '原画',
            preferred: true,
            headers: { Referer: BASE + '/' },
          };
          if (height > 0) entry.quality = height;
          return [entry];
        } catch (e) {
          lastError = e;
        }
      }
      throw Park.error('PARSE', '未解析到播放地址');
    },

  });
})();
