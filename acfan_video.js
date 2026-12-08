/* ACFAN 视频（rtt5.l24occ7t.work）站点插件 —— HentaiPark source */
/* 接口全部实测于 2026-12-09：列表 GET /api/video/public/newGetByClassify?classifyTitle=视频， */
/* 推荐 GET /api/video/public/getVideoRecommend，详情 GET /api/video/public/getVideoById， */
/* 搜索 GET /api/search/public/keyWord?searchType=1，播放 GET /api/m3u8/public/decode/authPath */
/* （path 用详情返回的 playPath 全地址，auth_key 用详情返回的 authKey，直接返回 m3u8 清单文本）。 */
/* 图片地址：列表封面 = 同次响应的 domain + coverImg[0]；详情封面必须用 authImageCdn + */
/* authCoverImg[0]（带 auth_key，明文 coverImg 返回 403）。图片 CDN 域名会轮换， */
/* 新域名出现时补进 imageNetwork.domains。 */
/* 图片请求默认加浏览器 UA：CDN 挡空 UA 与 okhttp UA，只认浏览器 UA；imageNetwork 保留作兜底。 */
/* 注意：rtt5.l24occ7t.work 是轮换镜像，失效时把 BASE 改成 acfan.pro 公布的最新大陆地址。 */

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

  function firstImage(value) {
    if (Array.isArray(value)) return String(value[0] || '').trim();
    return String(value || '').trim();
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + (s < 10 ? '0' + s : s);
  }

  function parseData(response) {
    let payload;
    try {
      payload = JSON.parse(response.body || '');
    } catch (_) {
      throw Park.error('PARSE', '站点返回数据无法解析');
    }
    if (!payload || payload.code !== 200 || !payload.data) {
      if (payload && payload.code === 404) throw Park.error('NOT_FOUND', '视频不存在');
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

  function toItem(raw, domain) {
    const id = String(raw.videoId || '');
    if (!id) return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const item = {
      id: id,
      title: title,
      cover: joinUrl(domain, firstImage(raw.coverImg)),
      duration: Math.max(0, Math.floor(Number(raw.playTime) || 0)),
      views: Math.max(0, Math.floor(Number(raw.fakeWatchNum) || 0)),
      likes: Math.max(0, Math.floor(Number(raw.fakeLikes) || 0)),
    };
    if (item.duration > 0) item.subtitle = formatDuration(item.duration);
    const tags = Array.isArray(raw.tagTitles) ? raw.tagTitles.map(function (t) {
      return String(t || '').trim();
    }).filter(Boolean) : [];
    if (tags.length) item.tags = tags;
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

  async function videoDetail(source, key) {
    return getJson(source, BASE + '/api/video/public/getVideoById', { videoId: key });
  }

  Park.register({
    key: 'acfan-video',
    name: 'ACFAN视频',
    version: '0.0.2',
    minAppVersion: '0.9.2',
    type: 'video',
    category: 'anime',
    color: '#F5114C',
    description: 'ACFAN 视频，支持最新、最多播放、最多点赞、推荐与搜索',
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
      { key: 'recommend', label: '推荐' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      if (key === 'recommend') {
        const data = await getJson(this, BASE + '/api/video/public/getVideoRecommend', {
          page: 1, pageSize: PAGE_SIZE,
        });
        const items = [];
        const seen = new Set();
        for (const raw of (data.data || [])) {
          const item = toItem(raw, data.domain);
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          items.push(item);
        }
        return { items: items, page: 1, hasNext: false };
      }
      const sortType = key === 'mostPlayed' ? 2 : key === 'mostLiked' ? 3 : 0;
      const data = await getJson(this, BASE + '/api/video/public/newGetByClassify', {
        page: n, pageSize: PAGE_SIZE, sortType: sortType, classifyTitle: '视频',
      });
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
        searchWord: term, page: n, pageSize: PAGE_SIZE, searchType: 1,
      });
      const items = [];
      const seen = new Set();
      for (const raw of (data.videoList || [])) {
        const item = toItem(raw, data.domain);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      return pageOf(items, data.count, n);
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '视频不存在');
      const data = await videoDetail(this, key);
      const title = String(data.title || '').trim();
      if (!title) throw Park.error('NOT_FOUND', '视频不存在');
      const tags = [];
      for (const name of (Array.isArray(data.tagTitles) ? data.tagTitles : [])) {
        const t = String(name || '').trim();
        if (t) tags.push({ name: t, keyword: t });
      }
      const duration = Math.max(0, Math.floor(Number(data.playTime) || 0));
      const views = Math.max(0, Math.floor(Number(data.fakeWatchNum) || 0));
      const detail = {
        id: key,
        title: title,
        cover: joinUrl(data.authImageCdn, firstImage(data.authCoverImg)),
        url: BASE + '/mobile/play/' + key + '?from=video',
        description: '',
        authors: [],
        uploader: data.nickName ? String(data.nickName) : '',
        subtitle: (duration > 0 ? formatDuration(duration) : '') + (views > 0 ? ' · ' + views + '次播放' : ''),
        badge: data.classify && data.classify.classifyTitle ? String(data.classify.classifyTitle) : '',
        tags: tags.length ? [{ namespace: 'tag', label: '标签', tags: tags }] : [],
        chapters: null,
        duration: duration,
        views: views,
        likes: Math.max(0, Math.floor(Number(data.fakeLikes) || 0)),
        uploaded: data.createdAt ? String(data.createdAt) : '',
      };
      try {
        const rec = await getJson(this, BASE + '/api/video/public/guessLikePc', {
          videoId: key, page: 1, pageSize: 10,
        });
        const related = [];
        const seen = new Set();
        for (const raw of (rec.data || [])) {
          const item = toItem(raw, rec.domain);
          if (!item || seen.has(item.id) || item.id === key) continue;
          seen.add(item.id);
          related.push(item);
        }
        if (related.length) detail.related = related;
      } catch (_) { /* 猜你喜欢失败不影响详情 */ }
      return detail;
    },

    async videos(id, episodeId) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '视频不存在');
      const data = await videoDetail(this, key);
      const playPath = String(data.playPath || '').trim();
      const authKey = String(data.authKey || '').trim();
      if (!playPath || !authKey) throw Park.error('UNSUPPORTED', '该视频暂不支持播放');
      const decodeUrl = BASE + '/api/m3u8/public/decode/authPath?path=' +
        encodeURIComponent(playPath) + '&auth_key=' + encodeURIComponent(authKey);
      await wait();
      const response = await this.http.get(decodeUrl, {});
      if (!response || !response.ok) {
        const status = response ? response.status : 0;
        throw Park.error('HTTP', '站点返回 HTTP {status}',
          { params: { status: status }, status: status });
      }
      const manifest = response.body || '';
      if (!/^#EXTM3U/m.test(manifest)) throw Park.error('PARSE', '未解析到播放清单');
      return [{
        quality: 0,
        label: '原画',
        url: decodeUrl,
        format: 'hls',
        hls: { manifest: manifest },
      }];
    },

  });
})();
