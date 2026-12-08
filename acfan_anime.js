/* ACFAN动漫（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 接口全部实测于 2026-12-09：列表 GET /api/video/public/newGetByClassify?classifyTitle=动漫， */
/* 详情 GET /api/video/public/getVideoById，搜索 GET /api/search/public/keyWord?searchType=1， */
/* 播放 GET /api/m3u8/public/decode/authPath?path=&auth_key=（直接返回 m3u8 清单文本）。 */
/* 直链 m3u8 必须带 auth_key 解码，直接请求 playPath 会 403；封面地址 = 同次响应的 domain + 相对路径， */
/* 详情封面用 authImageCdn + authCoverImg（带 auth_key，直接拼 coverImg 会 403）。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */
/* 图片：图片 CDN 对无 UA 请求返回 403，App 原生图片请求拿不到图；imageNetwork 声明后原生失败走浏览器重试。 */
/* 图片 CDN 域名（kgjci.com / dfgwsx.com / kufogu.com）会新增，出现新域名时补进 imageNetwork.domains。 */
/* 图片请求默认加浏览器 UA：CDN 挡空 UA 与 okhttp UA，只认浏览器 UA；imageNetwork 保留作兜底。 */

(function () {
  'use strict';

  const BASE = 'https://rtt5.l24occ7t.work';
  const PAGE_SIZE = 30;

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

  function toVideoItem(raw, domain) {
    const id = String(raw.videoId || '');
    if (!id) return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const coverList = Array.isArray(raw.coverImg) ? raw.coverImg : [];
    const item = {
      id: id,
      title: title,
      cover: joinUrl(domain, coverList[0] || ''),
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

  Park.register({
    key: 'acfan-anime',
    name: 'ACFAN动漫',
    version: '0.0.2',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'anime',
    color: '#F5114C',
    description: 'ACFAN 动漫视频，支持最新、最多播放、最多点赞与搜索',
    homepage: BASE,
    domains: ['rtt5.l24occ7t.work', 'acfan.pro'],
    linkPatterns: [
      'rtt5\\.l24occ7t\\.work/mobile/play/(\\d+)',
      'acfan\\.pro/(?:mobile/)?play/(\\d+)',
    ],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: 'https://rtt5.l24occ7t.work/', 'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
    imageNetwork: { mode: 'browser', origin: 'https://rtt5.l24occ7t.work', domains: ['kgjci.com', 'dfgwsx.com', 'kufogu.com'] },
    network: { mode: 'auto', vpnHint: true },
    media: { mode: 'browser', origin: BASE },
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
      const items = [];
      const seen = new Set();
      for (const raw of (data.data || [])) {
        const item = toVideoItem(raw, data.domain);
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
      const items = [];
      const seen = new Set();
      for (const raw of (data.videoList || [])) {
        const item = toVideoItem(raw, data.domain);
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
        ? joinUrl(data.authImageCdn, authCoverList[0])
        : joinUrl(data.authImageCdn, coverList[0] || '');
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
      const sources = [];
      const seen = new Set();
      function push(url) {
        if (!url || seen.has(url)) return;
        seen.add(url);
        const entry = { url: url, format: 'hls' };
        if (quality.quality) entry.quality = quality.quality;
        entry.label = quality.label;
        sources.push(entry);
      }
      push(decodeUrl(playPath, authKey, ''));
      const videoUrl = String(data.videoUrl || '').trim();
      for (const cdn of (data.cdnList || [])) {
        if (!cdn || cdn.status === false) continue;
        const domain = String(cdn.domain || '').trim();
        if (!domain) continue;
        push(decodeUrl(videoUrl, authKey, domain));
      }
      if (!sources.length) throw Park.error('PARSE', '未解析到播放地址');
      return sources;
    },

  });
})();
