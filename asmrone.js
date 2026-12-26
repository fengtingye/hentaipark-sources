/* ASMR.ONE（asmr.one）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const MIRRORS = [
    'https://api.asmr-200.com',
    'https://api.asmr-100.com',
    'https://api.asmr.one',
  ];
  const PAGE_SIZE = 20;
  const wait = Park.utils.rateLimiter(250);
  const workCache = new Map();
  const trackCache = new Map();

  function mirrorsOf(source) {
    const pref = String((source && source.config && source.config.mirror) || '200');
    const first = pref === '100' ? MIRRORS[1] : pref === 'one' ? MIRRORS[2] : MIRRORS[0];
    return [first].concat(MIRRORS.filter(function (m) { return m !== first; }));
  }

  function validWorkId(value) {
    const raw = String(value || '').trim();
    const m = /^(?:RJ)?0*(\d{1,12})$/i.exec(raw);
    if (!m) throw Park.error('NOT_FOUND', '音声作品编号无效');
    return m[1];
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function safeUrl(raw, base) {
    const text = String(raw || '').trim();
    if (!text) return '';
    try {
      const u = new URL(text, base + '/');
      return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
    } catch (_) { return ''; }
  }

  function extOf(name, url) {
    const pick = function (str) {
      const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(String(str || ''));
      return m ? m[1].toLowerCase() : '';
    };
    return pick(name) || pick(url) || '';
  }

  function stemOf(name) {
    return String(name || '').replace(/\.[^.]+$/, '').toLowerCase();
  }

  async function apiGet(source, endpoint, params) {
    await wait();
    const list = mirrorsOf(source);
    let lastError = null;
    for (let i = 0; i < list.length; i += 1) {
      const base = list[i];
      try {
        const res = await source.http.get(base + endpoint, {
          params: params || {},
          headers: { Accept: 'application/json', Referer: 'https://asmr.one/' },
          timeout: 20000,
        });
        if (res && res.ok) {
          let data;
          try { data = JSON.parse(res.body || 'null'); } catch (_) {
            throw Park.error('PARSE', 'ASMR.ONE 返回数据无法解析');
          }
          return { base: base, data: data };
        }
        const status = res ? res.status : 0;
        if (status === 404) throw Park.error('NOT_FOUND', '音声作品不存在');
        lastError = Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: status }, status: status });
        if (status >= 400 && status < 500) break;
      } catch (err) {
        if (err && err.code === 'NOT_FOUND') throw err;
        lastError = err;
      }
    }
    throw lastError || Park.error('NETWORK', 'ASMR.ONE 连接失败，请尝试切换镜像或代理');
  }

  function itemOf(work, base) {
    if (!work || !work.id) return null;
    const id = String(work.id);
    const rj = String(work.source_id || ('RJ' + id));
    const vas = Array.isArray(work.vas) ? work.vas.map(function (v) { return String(v && v.name || '').trim(); }).filter(Boolean) : [];
    const circle = (work.circle && work.circle.name) ? String(work.circle.name).trim() : String(work.name || '').trim();
    const authors = vas.length ? vas : (circle ? [circle] : []);
    const cover = safeUrl(work.mainCoverUrl || (base + '/api/cover/' + id + '.jpg?type=main'), base);
    const hasSub = !!work.has_subtitle;
    const tags = Array.isArray(work.tags) ? work.tags.map(function (t) { return String(t && t.name || '').trim(); }).filter(Boolean) : [];
    const subParts = [rj, circle, hasSub ? '有字幕' : ''].filter(Boolean);
    const item = {
      id: id,
      title: String(work.title || rj).trim(),
      subtitle: subParts.join(' · '),
      cover: cover,
      coverAspect: 4 / 3,
      mediaKind: 'voice',
      workCode: rj,
      authors: authors,
      tags: tags.slice(0, 6),
      uploaded: String(work.release || ''),
      views: Number(work.dl_count) || 0,
      rating: Number(work.rate_average_2dp) || undefined,
      voiceLanguageStatus: hasSub ? 'chineseSubtitled' : 'foreignOriginal',
      voiceMediaForm: 'audioOnly',
    };
    if (Number(work.duration) > 0) item.duration = String(Math.round(Number(work.duration)));
    return item;
  }

  async function loadWork(source, id) {
    const now = Date.now();
    const hit = workCache.get(id);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit;
    const res = await apiGet(source, '/api/workInfo/' + id, {});
    if (!res.data || !res.data.id) throw Park.error('NOT_FOUND', '音声作品不存在');
    const entry = { base: res.base, work: res.data, time: now };
    workCache.set(id, entry);
    while (workCache.size > 20) workCache.delete(workCache.keys().next().value);
    return entry;
  }

  async function loadTracks(source, id) {
    const now = Date.now();
    const hit = trackCache.get(id);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit;
    const res = await apiGet(source, '/api/tracks/' + id, { v: 1 });
    if (!Array.isArray(res.data)) throw Park.error('PARSE', '音声目录数据无效');
    const flat = new Map();
    const dirs = new Map();

    function walk(dirId, children) {
      const list = Array.isArray(children) ? children : [];
      const subtitlesByStem = new Map();
      const rawNodes = [];

      for (let i = 0; i < list.length; i += 1) {
        const node = list[i];
        if (!node || !node.type) continue;
        const name = String(node.title || ('item_' + i)).trim();
        if (node.type === 'folder') {
          const subId = dirId + '/' + i;
          rawNodes.push({ kind: 'folder', id: subId, name: name });
          walk(subId, node.children);
          continue;
        }
        const hash = String(node.hash || (id + '/' + dirId + '/' + i));
        const url = safeUrl(node.mediaStreamUrl || node.mediaDownloadUrl || '', res.base);
        if (!url) continue;
        const ext = extOf(name, url);
        let mappedType = 'other';
        if (node.type === 'audio' || ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus'].includes(ext)) {
          mappedType = ['mp4', 'webm', 'mkv', 'mov'].includes(ext) ? 'video' : 'audio';
        } else if (['mp4', 'webm', 'mkv', 'mov'].includes(ext)) {
          mappedType = 'video';
        } else if (['lrc', 'vtt', 'srt'].includes(ext)) {
          mappedType = 'subtitle';
          const stem = stemOf(name);
          if (!subtitlesByStem.has(stem)) subtitlesByStem.set(stem, []);
          subtitlesByStem.get(stem).push(hash);
        } else if (node.type === 'image' || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext)) {
          mappedType = 'image';
        } else if (ext === 'txt') {
          mappedType = 'script';
        }
        flat.set(hash, {
          id: hash,
          name: name,
          type: mappedType,
          url: url,
          format: ext || (mappedType === 'audio' ? 'mp3' : mappedType === 'subtitle' ? 'lrc' : 'bin'),
          duration: Number(node.duration) || 0,
        });
        rawNodes.push({ kind: 'file', id: hash, name: name, type: mappedType, ext: ext, duration: Number(node.duration) || 0 });
      }

      const out = [];
      for (const n of rawNodes) {
        if (n.kind === 'folder') {
          out.push({ id: n.id, name: n.name, type: 'directory' });
        } else if (n.type === 'audio' || n.type === 'video') {
          const item = { id: n.id, name: n.name, type: n.type };
          const subs = subtitlesByStem.get(stemOf(n.name));
          if (subs && subs.length) item.subtitleIds = subs.slice(0, 50);
          out.push(item);
        } else if (n.type === 'subtitle') {
          const subItem = { id: n.id, name: n.name, type: 'subtitle' };
          if (/[\u4e00-\u9fff]|chs|cht|zh|cn/i.test(n.name)) subItem.subtitleLanguage = 'zh';
          out.push(subItem);
        } else {
          out.push({ id: n.id, name: n.name, type: n.type });
        }
      }
      dirs.set(dirId, out);
    }

    walk('root', res.data);
    const entry = { base: res.base, dirs: dirs, flat: flat, time: now };
    trackCache.set(id, entry);
    while (trackCache.size > 15) trackCache.delete(trackCache.keys().next().value);
    return entry;
  }

  const subOpt = {
    key: 'subtitle',
    label: '字幕',
    type: 'select',
    default: '0',
    values: [
      { value: '0', label: '全部作品' },
      { value: '1', label: '仅带字幕' },
    ],
  };

  const sortOpt = {
    key: 'order',
    label: '排序',
    type: 'select',
    default: 'dl_count',
    values: [
      { value: 'dl_count', label: '热门销量' },
      { value: 'release', label: '发售日期' },
      { value: 'rate_average_2dp', label: '最高评分' },
      { value: 'create_date', label: '最新入库' },
      { value: 'review_count', label: '最多评论' },
    ],
  };

  Park.register({
    key: 'asmrone',
    name: 'ASMR.ONE',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'voice',
    category: 'asmr',
    color: '#EC4899',
    description: 'ASMR.ONE 日本同人音声资料库，支持 RJ 号检索、字幕筛选、完整目录树与多音轨播放',
    homepage: 'https://asmr.one',
    domains: ['asmr-200.com', 'asmr-100.com', 'asmr.one'],
    linkPatterns: ['asmr(?:-\\d+)?\\.(?:one|com)/work/(?:RJ)?0*(\\d+)'],
    idPattern: '^(?:RJ)?0*(\\d{4,12})$',
    imageHeaders: { Referer: 'https://asmr.one/' },
    media: { mode: 'native', scope: 'session', origin: 'https://api.asmr-200.com' },
    network: { mode: 'native', vpnHint: true },
    settings: [
      {
        key: 'mirror',
        label: 'API 优先镜像',
        type: 'select',
        default: '200',
        values: [
          { value: '200', label: 'api.asmr-200.com（默认）' },
          { value: '100', label: 'api.asmr-100.com' },
          { value: 'one', label: 'api.asmr.one' },
        ],
      },
    ],
    defaultFeed: 'popular',
    feeds: [
      { key: 'popular', label: '热门', options: [subOpt] },
      { key: 'latest', label: '最新发售', options: [subOpt] },
      { key: 'subtitled', label: '带字幕' },
      { key: 'rating', label: '高分', options: [subOpt] },
    ],
    searchFilters: [sortOpt, subOpt],
    searchHint: '支持作品名、声优、社团、标签或直接输入 RJ 号检索',
    i18n: {
      'zh-Hant': { '最新发售': '最新發售', '带字幕': '帶字幕', '高分': '高分', '热门': '熱門' },
      'en': { '最新发售': 'Latest', '带字幕': 'Subtitled', '高分': 'Top Rated', '热门': 'Popular' },
    },

    async feed(key, { page = 1, options = {} } = {}) {
      const n = pageOf(page);
      const map = {
        popular: { order: 'dl_count', sort: 'desc' },
        latest: { order: 'release', sort: 'desc' },
        subtitled: { order: 'release', sort: 'desc', subtitle: 1 },
        rating: { order: 'rate_average_2dp', sort: 'desc' },
      };
      const cfg = map[key];
      if (!cfg) throw Park.error('CONFIG', '未知列表');
      const params = Object.assign({ page: n, subtitle: options.subtitle === '1' ? 1 : 0 }, cfg);
      const res = await apiGet(this, '/api/works', params);
      const works = Array.isArray(res.data && res.data.works) ? res.data.works : [];
      const pag = (res.data && res.data.pagination) || {};
      const total = Number(pag.totalCount) || 0;
      return {
        items: works.map(function (w) { return itemOf(w, res.base); }).filter(Boolean),
        page: n,
        total: total || undefined,
        hasNext: total ? n * (Number(pag.pageSize) || PAGE_SIZE) < total : works.length >= PAGE_SIZE,
      };
    },

    async search({ keyword, page = 1, filters = {} } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const rjMatch = /^RJ0*(\d{4,12})$/i.exec(term);
      if (rjMatch && pageOf(page) === 1) {
        try {
          const hit = await loadWork(this, rjMatch[1]);
          const single = itemOf(hit.work, hit.base);
          if (single) return { items: [single], page: 1, hasNext: false };
        } catch (_) { /* 走常规关键词搜索 */ }
      }
      const n = pageOf(page);
      const params = {
        order: String(filters.order || 'dl_count'),
        sort: 'desc',
        page: n,
        subtitle: filters.subtitle === '1' ? 1 : 0,
      };
      const res = await apiGet(this, '/api/search/' + encodeURIComponent(term), params);
      const works = Array.isArray(res.data && res.data.works) ? res.data.works : [];
      const pag = (res.data && res.data.pagination) || {};
      const total = Number(pag.totalCount) || 0;
      return {
        items: works.map(function (w) { return itemOf(w, res.base); }).filter(Boolean),
        page: n,
        total: total || undefined,
        hasNext: total ? n * (Number(pag.pageSize) || PAGE_SIZE) < total : works.length >= PAGE_SIZE,
      };
    },

    async detail(id) {
      const workId = validWorkId(id);
      const loaded = await loadWork(this, workId);
      const w = loaded.work;
      const item = itemOf(w, loaded.base);
      const tagGroups = [];
      const vas = Array.isArray(w.vas) ? w.vas.map(function (v) { return { name: String(v.name || ''), keyword: '$va:' + String(v.name || '') + '$' }; }).filter(function (t) { return t.name; }) : [];
      if (vas.length) tagGroups.push({ namespace: 'va', label: '声优', tags: vas });
      if (w.circle && w.circle.name) {
        tagGroups.push({ namespace: 'circle', label: '社团', tags: [{ name: String(w.circle.name), keyword: '$circle:' + String(w.circle.name) + '$' }] });
      }
      const tags = Array.isArray(w.tags) ? w.tags.map(function (t) { return { name: String(t.name || ''), keyword: '$tag:' + String(t.name || '') + '$' }; }).filter(function (t) { return t.name; }) : [];
      if (tags.length) tagGroups.push({ namespace: 'tag', label: '标签', tags: tags });
      const desc = [
        w.source_id ? '番号：' + w.source_id : '',
        w.release ? '发售日：' + w.release : '',
        w.dl_count ? '销量：' + w.dl_count : '',
        w.rate_average_2dp ? '评分：' + w.rate_average_2dp : '',
      ].filter(Boolean).join('\n');
      return Object.assign({}, item, {
        url: 'https://asmr.one/work/' + (w.source_id || ('RJ' + workId)),
        description: desc,
        tags: tagGroups,
        voiceRoot: { id: 'root', name: item.title, type: 'directory' },
      });
    },

    async voiceDirectory(workId, directoryId, { page = 1 } = {}) {
      const id = validWorkId(workId);
      const loaded = await loadTracks(this, id);
      const dirKey = String(directoryId || 'root');
      const items = loaded.dirs.get(dirKey);
      if (!items) throw Park.error('NOT_FOUND', '目录不存在');
      const n = pageOf(page);
      const slice = items.slice((n - 1) * 200, n * 200);
      return { items: slice, hasNext: n * 200 < items.length };
    },

    async voiceResource(workId, nodeId) {
      const id = validWorkId(workId);
      const loaded = await loadTracks(this, id);
      const node = loaded.flat.get(String(nodeId || ''));
      if (!node) throw Park.error('NOT_FOUND', '文件不存在');
      return { url: node.url, format: node.format };
    },

    async videos(workId, nodeId) {
      const id = validWorkId(workId);
      const loaded = await loadTracks(this, id);
      const node = loaded.flat.get(String(nodeId || ''));
      if (!node || (node.type !== 'audio' && node.type !== 'video')) {
        throw Park.error('NOT_FOUND', '音频轨道不存在');
      }
      return [{
        url: node.url,
        format: node.format === 'm3u8' ? 'hls' : node.format,
        label: '原音',
        preferred: true,
        headers: { Referer: 'https://asmr.one/' },
      }];
    },
  });
})();
