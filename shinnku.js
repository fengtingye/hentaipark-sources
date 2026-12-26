/* 真红小站（www.shinnku.com）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const BASE = 'https://www.shinnku.com';
  const PAGE_SIZE = 30;
  const wait = Park.utils.rateLimiter(250);
  const dirCache = new Map();
  const fileCache = new Map();

  const FEEDS = [
    { key: 'zd', label: '新Win汉化', root: '/files/shinnku/zd' },
    { key: 'win', label: '前Win汉化', root: '/files/shinnku/0/win' },
    { key: 'apk', label: 'APK 集合', root: '/files/shinnku/0/apk' },
    { key: 'ons', label: 'ONS 集合', root: '/files/shinnku/0/ons' },
    { key: 'krkr', label: 'KRKR 集合', root: '/files/shinnku/0/krkr' },
    { key: 'raw', label: '生肉集合', root: '/files/galgame0' },
  ];

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function validId(value) {
    const id = String(value || '').trim().replace(/^\/+/, '');
    if (!id || id.length > 500 || !/^files\/(?:shinnku|galgame0)\//.test(id) || id.includes('..') || /[?#\r\n]/.test(id)) {
      throw Park.error('NOT_FOUND', '游戏路径无效');
    }
    return id;
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function cleanTitle(filename) {
    return String(filename || '').replace(/\.(?:rar|7z|zip|apk|exe|tar|iso|gz)$/i, '').trim() || String(filename || '');
  }

  async function loadHtml(source, path) {
    await wait();
    const res = await source.http.get(BASE + path, {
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

  function parseEntriesFromPage(html, basePath) {
    const doc = Park.html.parse(html);
    const files = [];
    const folders = [];
    const seen = new Set();
    const prefix = basePath.replace(/\/+$/, '') + '/';

    for (const a of doc.querySelectorAll('a[href]')) {
      const rawHref = String(a.getAttribute('href') || '').trim();
      if (!rawHref.startsWith(prefix) || rawHref === basePath) continue;
      if (seen.has(rawHref)) continue;
      seen.add(rawHref);
      const rawText = textOf(a);
      const isFolder = /文件夹$/.test(rawText) || !/\.(?:rar|7z|zip|apk|exe|tar|iso|gz|txt|pdf|png|jpg)$/i.test(decodeURIComponent(rawHref));
      if (isFolder) {
        folders.push({ path: rawHref, name: rawText.replace(/文件夹$/, '').trim() });
      } else {
        const sizeMatch = /size:\s*([\d.]+\s*(?:GB|MB|KB|B))/i.exec(rawText);
        const size = sizeMatch ? sizeMatch[1] : '';
        let decodedName = '';
        try { decodedName = decodeURIComponent(rawHref.split('/').pop() || ''); } catch (_) { decodedName = rawHref.split('/').pop() || ''; }
        const name = decodedName || rawText.replace(/size:.*$/i, '').trim();
        files.push({
          id: rawHref.replace(/^\/+/, ''),
          name: name,
          title: cleanTitle(name),
          size: size,
          url: BASE + rawHref,
        });
      }
    }
    return { files: files, folders: folders };
  }

  async function loadFeedFiles(source, feedKey) {
    const cfg = FEEDS.find(function (f) { return f.key === feedKey; });
    if (!cfg) throw Park.error('CONFIG', '未知分区');
    const now = Date.now();
    const hit = dirCache.get(feedKey);
    if (hit && now - hit.time < 15 * 60 * 1000) return hit.files;

    const rootHtml = await loadHtml(source, cfg.root);
    const parsed = parseEntriesFromPage(rootHtml, cfg.root);
    let allFiles = parsed.files.slice();

    // 对于分桶目录（如 /files/shinnku/zd/0001-0500 或两级目录 /files/galgame0/5/2020年8月），逐级展开
    if (parsed.folders.length) {
      const sortedFolders = parsed.folders.slice().sort(function (a, b) {
        return String(b.path || '').localeCompare(String(a.path || ''));
      });
      const targets = sortedFolders.slice(0, 6);
      const subFolders = [];
      const subResults = await Park.utils.mapLimit(targets, 3, async function (folder) {
        try {
          const subHtml = await loadHtml(source, folder.path);
          return parseEntriesFromPage(subHtml, folder.path);
        } catch (_) {
          return { files: [], folders: [] };
        }
      });
      for (const r of subResults) {
        allFiles = allFiles.concat(r.files);
        if (r.folders.length) subFolders.push.apply(subFolders, r.folders);
      }
      if (!allFiles.length && subFolders.length) {
        const deepTargets = subFolders.slice(0, 6);
        const deepResults = await Park.utils.mapLimit(deepTargets, 3, async function (folder) {
          try {
            const subHtml = await loadHtml(source, folder.path);
            return parseEntriesFromPage(subHtml, folder.path).files;
          } catch (_) {
            return [];
          }
        });
        for (const list of deepResults) allFiles = allFiles.concat(list);
      }
    }

    dirCache.set(feedKey, { files: allFiles, time: now });
    return allFiles;
  }

  function itemOf(file, categoryLabel) {
    return {
      id: file.id,
      title: file.title,
      subtitle: [categoryLabel, file.size].filter(Boolean).join(' · '),
      cover: '',
      category: categoryLabel || '',
      mediaKind: 'game',
      contentDomain: 'game',
      language: 'chinese',
    };
  }

  async function loadFileDownload(source, id) {
    const key = validId(id);
    const now = Date.now();
    const hit = fileCache.get(key);
    if (hit && now - hit.time < 10 * 60 * 1000) return hit.value;

    const pagePath = '/' + key;
    const html = await loadHtml(source, pagePath);
    const matches = html.match(/https:\/\/[a-z0-9.-]+\.shinnku\.(?:top|com)\/file\/[^"'\s\\<>]+/gi) || [];
    const seen = new Set();
    const urls = [];
    for (const raw of matches) {
      const cleaned = raw.replace(/\\u0026/g, '&').replace(/\\+$/, '');
      if (seen.has(cleaned)) continue;
      seen.add(cleaned);
      urls.push(cleaned);
    }
    const sizeMatch = /\\"file_size\\":(\d+)/.exec(html) || /size:\s*([\d.]+\s*(?:GB|MB|KB|B))/i.exec(html);
    let size = '';
    if (sizeMatch) size = /^\d+$/.test(sizeMatch[1]) ? formatSize(sizeMatch[1]) : sizeMatch[1];

    let filename = key.split('/').pop() || 'game.7z';
    try { filename = decodeURIComponent(filename); } catch (_) {}

    const entry = {
      id: key,
      filename: filename,
      title: cleanTitle(filename),
      size: size,
      pageUrl: BASE + pagePath,
      urls: urls,
    };
    fileCache.set(key, { value: entry, time: now });
    while (fileCache.size > 30) fileCache.delete(fileCache.keys().next().value);
    return entry;
  }

  Park.register({
    key: 'shinnku',
    name: '真红小站',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'game',
    category: 'game',
    language: 'chinese',
    color: '#E11D48',
    description: '真红小站（失落小站）Galgame 汉化与移植直链资源库，支持 Win/APK/ONS/KRKR 分区与搜索',
    homepage: BASE,
    domains: ['shinnku.com', 'shinnku.top'],
    linkPatterns: ['shinnku\\.com/(files/(?:shinnku|galgame0)/[^?#]+)'],
    media: { mode: 'native', origin: BASE, domains: ['shinnku.top', 'shinnku.com'] },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'list',
    defaultFeed: 'zd',
    feeds: FEEDS.map(function (f) { return { key: f.key, label: f.label }; }),
    searchHint: '支持按中文或日文游戏名搜索（检索真红小站汉化与移植目录）',
    i18n: {
      'zh-Hant': { '真红小站': '真紅小站', '新Win汉化': '新Win漢化', '前Win汉化': '前Win漢化', '生肉集合': '生肉集合', '直链下载': '直鏈下載' },
      'en': { '真红小站': 'Shinnku Galgame', '新Win汉化': 'New Win CN', '前Win汉化': 'Legacy Win CN', '生肉集合': 'Raw JP', '直链下载': 'Direct Download' },
    },

    async feed(key, { page = 1 } = {}) {
      const cfg = FEEDS.find(function (f) { return f.key === key; });
      if (!cfg) throw Park.error('CONFIG', '未知分区');
      const files = await loadFeedFiles(this, key);
      const n = pageOf(page);
      const slice = files.slice((n - 1) * PAGE_SIZE, n * PAGE_SIZE);
      return {
        items: slice.map(function (f) { return itemOf(f, cfg.label); }),
        page: n,
        total: files.length,
        hasNext: n * PAGE_SIZE < files.length,
      };
    },

    async search({ keyword, page = 1 } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const html = await loadHtml(this, '/search?q=' + encodeURIComponent(term));
      const doc = Park.html.parse(html);
      const matched = [];
      const seen = new Set();
      for (const a of doc.querySelectorAll('a[href^="/files/"]')) {
        const rawHref = String(a.getAttribute('href') || '').trim();
        if (!rawHref || seen.has(rawHref)) continue;
        const id = rawHref.replace(/^\/+/, '');
        if (!/^files\/(?:shinnku|galgame0)\//.test(id)) continue;
        let name = '';
        try { name = decodeURIComponent(rawHref.split('/').pop() || ''); } catch (_) { name = rawHref.split('/').pop() || ''; }
        if (!/\.(?:rar|7z|zip|apk|exe|tar|iso|gz)$/i.test(name)) continue;
        seen.add(rawHref);
        const cat = id.indexOf('/0/apk/') >= 0 ? 'APK 集合'
          : id.indexOf('/0/ons/') >= 0 ? 'ONS 集合'
          : id.indexOf('/0/krkr/') >= 0 ? 'KRKR 集合'
          : id.indexOf('/zd/') >= 0 ? '新Win汉化'
          : id.indexOf('/0/win/') >= 0 ? '前Win汉化'
          : '生肉集合';
        matched.push(itemOf({ id: id, name: name, title: cleanTitle(name), size: '' }, cat));
      }
      const n = pageOf(page);
      return {
        items: matched.slice((n - 1) * PAGE_SIZE, n * PAGE_SIZE),
        page: n,
        total: matched.length,
        hasNext: n * PAGE_SIZE < matched.length,
      };
    },

    async detail(id) {
      const entry = await loadFileDownload(this, id);
      return {
        id: entry.id,
        title: entry.title,
        subtitle: entry.size,
        cover: '',
        url: entry.pageUrl,
        size: entry.size,
        description: '文件名：' + entry.filename + (entry.size ? '\n大小：' + entry.size : ''),
        authors: [],
        mediaKind: 'game',
        contentDomain: 'game',
        language: 'chinese',
        tags: [],
      };
    },

    async gameResources(id) {
      const entry = await loadFileDownload(this, id);
      const channels = [];
      if (entry.urls.length) {
        channels.push({ id: 'direct', kind: 'direct', label: '直链下载（' + entry.filename + '）', size: entry.size });
      }
      channels.push({ id: 'page', kind: 'external', label: '前往真红小站文件页' });
      return [{
        id: 'file',
        title: entry.filename,
        version: '',
        size: entry.size,
        status: 'valid',
        testStatus: 'unknown',
        channels: channels,
      }];
    },

    async resolveGameResource(id, resourceId, channelId) {
      const entry = await loadFileDownload(this, id);
      if (channelId === 'direct' && entry.urls.length) {
        return {
          kind: 'direct',
          url: entry.urls[0],
          filename: entry.filename,
          extractionCode: '',
          archivePassword: '',
        };
      }
      return {
        kind: 'external',
        url: entry.pageUrl,
        urls: [entry.pageUrl],
      };
    },
  });
})();
