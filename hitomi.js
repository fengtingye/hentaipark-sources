/* Hitomi.la —— HentaiPark source */
(function () {
  'use strict';

  const SITE = 'https://hitomi.la';
  const STATIC = 'https://ltn.gold-usergeneratedcontent.net';
  const PAGE_SIZE = 25;
  const wait = Park.utils.rateLimiter(280);
  const blockCache = new Map();
  const infoCache = new Map();
  let ggCache = null;

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function absolute(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    try { return new URL(raw, SITE + '/').href; } catch (_) { return ''; }
  }

  function headerValue(headers, name) {
    const target = String(name || '').toLowerCase();
    for (const key of Object.keys(headers || {})) {
      if (key.toLowerCase() === target) return String(headers[key] == null ? '' : headers[key]);
    }
    return '';
  }

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function bytesFromBase64(input) {
    const text = String(input || '');
    const lookup = new Int16Array(128);
    for (let i = 0; i < 128; i += 1) lookup[i] = -1;
    for (let i = 0; i < B64.length; i += 1) lookup[B64.charCodeAt(i)] = i;
    const out = new Uint8Array((text.length * 3) >> 2);
    let buf = 0;
    let bits = 0;
    let pos = 0;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code >= 128) continue;
      const value = lookup[code];
      if (value < 0) continue;
      buf = (buf << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out[pos] = (buf >> bits) & 0xff;
        pos += 1;
      }
    }
    return out.subarray(0, pos);
  }

  function utf8Bytes(value) {
    const text = String(value || '');
    const out = [];
    for (let i = 0; i < text.length; i += 1) {
      let code = text.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
          i += 1;
        } else {
          out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
        }
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      }
    }
    return out;
  }

  async function requestRange(source, url, start, end) {
    await wait();
    const response = await source.http.request({
      url: url,
      headers: {
        'Referer': SITE + '/',
        'Accept-Encoding': 'identity',
        'Range': 'bytes=' + start + '-' + end,
      },
      responseType: 'base64',
      timeout: 30000,
    });
    if (!response) throw Park.error('NETWORK', '网络连接失败');
    if (response.status === 416) {
      return { bytes: new Uint8Array(0), total: 0, status: 416 };
    }
    if (!(response.status >= 200 && response.status < 300)) {
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: response.status }, status: response.status });
    }
    const bytes = bytesFromBase64(response.body || '');
    let total = 0;
    const match = /\/(\d+)\s*$/.exec(headerValue(response.headers, 'content-range'));
    if (match) total = Number(match[1]);
    else if (response.status === 200) total = start + bytes.length;
    return { bytes: bytes, total: total, status: response.status };
  }

  function decodeIds(bytes) {
    if (!bytes || bytes.length < 4) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getInt32(0, false);
    if (!(count > 0) || count > 3000000 || bytes.length < 4 + count * 4) return [];
    const ids = [];
    for (let i = 0; i < count; i += 1) ids.push(view.getInt32(4 + i * 4, false));
    return ids;
  }

  function decodeInt32Array(bytes) {
    if (!bytes || bytes.length < 4) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.floor(bytes.length / 4);
    const ids = [];
    for (let i = 0; i < count; i += 1) ids.push(view.getInt32(i * 4, false));
    return ids;
  }

  function feedPath(key) {
    if (key === 'today') return '/n/popular/today-all.nozomi';
    if (key === 'week') return '/n/popular/week-all.nozomi';
    if (key === 'month') return '/n/popular/month-all.nozomi';
    return '/n/index-all.nozomi';
  }

  async function loadNozomiPage(source, path, page) {
    const start = (page - 1) * PAGE_SIZE * 4;
    const end = start + PAGE_SIZE * 4 - 1;
    const slice = await requestRange(source, STATIC + path, start, end);
    let ids;
    let hasNext;
    if (slice.status === 200) {
      const all = decodeInt32Array(slice.bytes);
      ids = all.slice(start / 4, start / 4 + PAGE_SIZE);
      hasNext = all.length > start / 4 + PAGE_SIZE;
    } else {
      ids = decodeInt32Array(slice.bytes);
      hasNext = slice.total ? end + 1 < slice.total : ids.length > PAGE_SIZE;
      ids = ids.slice(0, PAGE_SIZE);
    }
    return { ids: ids, hasNext: hasNext };
  }

  function parseBlock(doc, id) {
    const link = doc.querySelector('h1.lillie a');
    const title = textOf(link);
    if (!title) return null;
    const artists = [];
    for (const node of doc.querySelectorAll('.artist-list a')) {
      const name = textOf(node);
      if (name) artists.push(name);
    }
    if (!artists.length) {
      const plain = textOf(doc.querySelector('.artist-list'));
      if (plain && plain !== 'N/A') {
        for (const name of plain.split(',')) {
          const value = name.trim();
          if (value) artists.push(value);
        }
      }
    }
    const info = { type: '', language: '', tags: [] };
    for (const row of doc.querySelectorAll('table.dj-desc tr')) {
      const cells = row.querySelectorAll('td');
      if (cells.length < 2) continue;
      const label = textOf(cells[0]);
      if (label === 'Type') info.type = textOf(cells[1]);
      else if (label === 'Language') info.language = textOf(cells[1]);
      else if (label === 'Tags') {
        for (const tag of cells[1].querySelectorAll('a')) {
          const name = textOf(tag);
          if (name) info.tags.push(name);
        }
      }
    }
    let cover = '';
    const source = doc.querySelector('.dj-img1 source[data-srcset]');
    if (source) {
      const raw = String(source.getAttribute('data-srcset') || '').trim().split(/\s+/)[0];
      cover = absolute(raw);
    }
    if (!cover) {
      const img = doc.querySelector('.dj-img1 img[data-src]') || doc.querySelector('.dj-img1 img[src]');
      cover = img ? absolute(img.getAttribute('data-src') || img.getAttribute('src')) : '';
    }
    let uploaded = '';
    const date = textOf(doc.querySelector('.acg-date'));
    const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(date);
    if (dateMatch) uploaded = dateMatch[1];
    return {
      id: id,
      title: title,
      cover: cover,
      url: link ? absolute(link.getAttribute('href')) : SITE + '/galleries/' + id + '.html',
      artists: artists,
      type: info.type,
      language: info.language,
      tags: info.tags,
      uploaded: uploaded,
    };
  }

  async function loadBlock(source, id) {
    const cached = blockCache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 10 * 60 * 1000) {
      blockCache.delete(id);
      blockCache.set(id, cached);
      return cached.value;
    }
    let html;
    try {
      await wait();
      const response = await source.http.get(STATIC + '/galleryblock/' + id + '.html', {
        headers: { 'Referer': SITE + '/', 'Accept-Encoding': 'identity' },
        timeout: 20000,
      });
      if (!response.ok) {
        if (response.status === 404) return null;
        throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: response.status }, status: response.status });
      }
      html = String(response.body || '');
    } catch (error) {
      if (error && error.code === 'HTTP') throw error;
      return null;
    }
    const value = parseBlock(Park.html.parse(html), String(id));
    blockCache.set(id, { value: value, time: now });
    while (blockCache.size > 60) blockCache.delete(blockCache.keys().next().value);
    return value;
  }

  async function loadBlocks(source, ids) {
    const blocks = await Park.utils.mapLimit(ids, 6, function (id) {
      return loadBlock(source, id);
    });
    return blocks.filter(Boolean);
  }

  async function loadGalleryInfo(source, id) {
    const cached = infoCache.get(id);
    const now = Date.now();
    if (cached && now - cached.time < 10 * 60 * 1000) {
      infoCache.delete(id);
      infoCache.set(id, cached);
      return cached.value;
    }
    await wait();
    const response = await source.http.get(STATIC + '/galleries/' + id + '.js', {
      headers: { 'Referer': SITE + '/', 'Accept-Encoding': 'identity' },
      timeout: 20000,
    });
    if (!response.ok) {
      if (response.status === 404) throw Park.error('NOT_FOUND', '作品不存在');
      throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: response.status }, status: response.status });
    }
    const text = String(response.body || '');
    const at = text.indexOf('{');
    if (at < 0) throw Park.error('PARSE', '未解析到作品信息');
    let depth = 0;
    let inString = false;
    let escape = false;
    let end = -1;
    for (let i = at; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end < 0) throw Park.error('PARSE', '未解析到作品信息');
    let info;
    try { info = JSON.parse(text.slice(at, end + 1)); } catch (_) {
      throw Park.error('PARSE', '未解析到作品信息');
    }
    infoCache.set(id, { value: info, time: now });
    while (infoCache.size > 20) infoCache.delete(infoCache.keys().next().value);
    return info;
  }

  async function loadGG(source) {
    const now = Date.now();
    if (ggCache && now - ggCache.time < 30 * 60 * 1000) return ggCache.value;
    const response = await source.http.get(STATIC + '/gg.js?v=' + now, {
      headers: { 'Referer': SITE + '/', 'Accept-Encoding': 'identity' },
      timeout: 20000,
    });
    if (!response.ok) throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: response.status }, status: response.status });
    const text = String(response.body || '');
    const baseMatch = /b:\s*'([^']+)'/.exec(text);
    const cases = new Set();
    const re = /case\s+(\d+)\s*:/g;
    let match;
    while ((match = re.exec(text))) cases.add(Number(match[1]));
    if (!baseMatch || !cases.size) throw Park.error('PARSE', '未解析到图片规则');
    const value = { b: baseMatch[1], cases: cases };
    ggCache = { value: value, time: now };
    return value;
  }

  function imageUrl(gg, hash) {
    const variant = parseInt(hash.slice(-1) + hash.slice(-3, -1), 16);
    const sub = 1 + (gg.cases.has(variant) ? 1 : 0);
    return 'https://w' + sub + '.gold-usergeneratedcontent.net/' + gg.b + variant + '/' + hash + '.webp';
  }

  function thumbUrl(hash) {
    return 'https://tn.gold-usergeneratedcontent.net/webpbigtn/' + hash.slice(-1) + '/' +
      hash.slice(-3, -1) + '/' + hash + '.webp';
  }

  function artistNames(info) {
    const list = info && Array.isArray(info.artists) ? info.artists : [];
    const out = [];
    for (const entry of list) {
      const name = typeof entry === 'string' ? entry : entry && (entry.artist || entry.name);
      if (name) out.push(String(name).trim());
    }
    return out.filter(Boolean);
  }

  function compareBytes(left, right) {
    const top = Math.min(left.length, right.length);
    for (let i = 0; i < top; i += 1) {
      if (left[i] < right[i]) return -1;
      if (left[i] > right[i]) return 1;
    }
    return 0;
  }

  function readUint64(view, pos) {
    return view.getUint32(pos, false) * 0x100000000 + view.getUint32(pos + 4, false);
  }

  function decodeNode(bytes) {
    if (!bytes || bytes.length < 8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    const keyCount = view.getInt32(pos, false);
    pos += 4;
    if (keyCount < 0 || keyCount > 1000) return null;
    const keys = [];
    for (let i = 0; i < keyCount; i += 1) {
      if (pos + 4 > bytes.length) return null;
      const size = view.getInt32(pos, false);
      pos += 4;
      if (!(size > 0) || size > 32 || pos + size > bytes.length) return null;
      keys.push(bytes.slice(pos, pos + size));
      pos += size;
    }
    if (pos + 4 > bytes.length) return null;
    const dataCount = view.getInt32(pos, false);
    pos += 4;
    if (dataCount < 0 || dataCount > 1000) return null;
    const datas = [];
    for (let i = 0; i < dataCount; i += 1) {
      if (pos + 12 > bytes.length) return null;
      const offset = readUint64(view, pos);
      pos += 8;
      const length = view.getInt32(pos, false);
      pos += 4;
      datas.push([offset, length]);
    }
    if (pos + 17 * 8 > bytes.length) return null;
    const subnodes = [];
    let leaf = true;
    for (let i = 0; i < 17; i += 1) {
      const address = readUint64(view, pos);
      pos += 8;
      subnodes.push(address);
      if (address) leaf = false;
    }
    return { keys: keys, datas: datas, subnodes: subnodes, leaf: leaf };
  }

  async function nodeAt(source, url, address) {
    const slice = await requestRange(source, url, address, address + 463);
    if (!slice.bytes.length) return null;
    return decodeNode(slice.bytes);
  }

  async function searchIndexIds(source, term) {
    const digest = await Park.crypto.digestBytes('sha256', utf8Bytes(term));
    const key = digest.slice(0, 4);
    await wait();
    const versionResponse = await source.http.get(STATIC + '/galleriesindex/version', {
      headers: { 'Referer': SITE + '/', 'Accept-Encoding': 'identity' },
      timeout: 20000,
    });
    if (!versionResponse.ok) throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: versionResponse.status }, status: versionResponse.status });
    const version = String(versionResponse.body || '').trim();
    if (!version) throw Park.error('PARSE', '未解析到索引版本');
    const indexUrl = STATIC + '/galleriesindex/galleries.' + version + '.index';
    let address = 0;
    for (let depth = 0; depth < 16; depth += 1) {
      const node = await nodeAt(source, indexUrl, address);
      if (!node || !node.keys.length) return [];
      let where = 0;
      while (where < node.keys.length && compareBytes(key, node.keys[where]) > 0) where += 1;
      if (where < node.keys.length && compareBytes(key, node.keys[where]) === 0) {
        const data = node.datas[where];
        if (!data || !data[1]) return [];
        const payload = await requestRange(source, STATIC + '/galleriesindex/galleries.' + version + '.data',
          data[0], data[0] + data[1] - 1);
        return decodeIds(payload.bytes);
      }
      if (node.leaf) return [];
      address = node.subnodes[where];
      if (!address) return [];
    }
    return [];
  }

  function encodeSegment(value) {
    return encodeURIComponent(String(value || '').trim()).replace(/%3A/gi, ':');
  }

  function nozomiSearchPath(query) {
    const index = query.indexOf(':');
    const left = query.slice(0, index).trim().toLowerCase();
    const right = query.slice(index + 1).trim();
    if (left === 'language') return '/n/index-' + encodeSegment(right) + '.nozomi';
    if (left === 'female' || left === 'male') return '/n/tag/' + encodeSegment(left + ':' + right) + '-all.nozomi';
    return '/n/' + encodeSegment(left) + '/' + encodeSegment(right) + '-all.nozomi';
  }

  function itemFromBlock(block) {
    const item = {
      id: block.id,
      title: block.title,
      cover: block.cover,
      authors: block.artists,
    };
    if (block.artists.length) item.subtitle = block.artists.join(' · ');
    if (block.language) item.language = block.language;
    if (block.type) item.badge = block.type;
    if (block.uploaded) item.uploaded = block.uploaded;
    return item;
  }

  Park.register({
    key: 'hitomi',
    name: 'Hitomi',
    version: '0.0.2',
    minAppVersion: '0.9.2',
    type: 'comic',
    category: 'doujin',
    color: '#2B2B2B',
    description: 'Hitomi.la 同人志与图集，支持最新、今日/本周/本月热门与搜索',
    homepage: SITE,
    domains: ['hitomi.la', 'gold-usergeneratedcontent.net'],
    linkPatterns: ['hitomi\\.la/(?:galleries|reader|cg)/[^\\s]*?(\\d+)\\.html'],
    idPattern: '^(\\d+)$',
    imageHeaders: { Referer: SITE + '/' },
    network: { mode: 'auto', vpnHint: true },
    browseLayout: 'grid',
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新' },
      { key: 'today', label: '今日热门' },
      { key: 'week', label: '本周热门' },
      { key: 'month', label: '本月热门' },
    ],

    async feed(key, { page }) {
      const n = Math.max(1, Math.floor(Number(page) || 1));
      const result = await loadNozomiPage(this, feedPath(key), n);
      if (!result.ids.length) return { items: [], page: n, hasNext: false };
      const blocks = await loadBlocks(this, result.ids);
      return {
        items: blocks.map(itemFromBlock),
        page: n,
        hasNext: result.hasNext,
      };
    },

    async search({ keyword, page }) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = Math.max(1, Math.floor(Number(page) || 1));
      let ids;
      if (term.indexOf(':') >= 0) {
        const result = await loadNozomiPage(this, nozomiSearchPath(term), n);
        ids = result.ids;
        if (ids.length) {
          const blocks = await loadBlocks(this, ids);
          return { items: blocks.map(itemFromBlock), page: n, hasNext: result.hasNext };
        }
        return { items: [], page: n, hasNext: false };
      }
      ids = await searchIndexIds(this, term);
      if (!ids.length) return { items: [], page: n, hasNext: false };
      const start = (n - 1) * PAGE_SIZE;
      const slice = ids.slice(start, start + PAGE_SIZE);
      if (!slice.length) return { items: [], page: n, hasNext: false };
      const blocks = await loadBlocks(this, slice);
      return {
        items: blocks.map(itemFromBlock),
        page: n,
        hasNext: start + PAGE_SIZE < ids.length,
      };
    },

    async detail(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const results = await Promise.all([
        loadBlock(this, key),
        loadGalleryInfo(this, key).catch(function () { return null; }),
      ]);
      const block = results[0];
      const info = results[1];
      if (!block && !info) throw Park.error('NOT_FOUND', '作品不存在');
      const files = info && Array.isArray(info.files) ? info.files : [];
      const artists = block && block.artists.length ? block.artists : artistNames(info);
      const tags = [];
      if (artists.length) {
        tags.push({ namespace: 'artist', label: '作者', tags: artists.map(function (name) { return { name: name }; }) });
      }
      if (block && block.tags.length) {
        tags.push({ namespace: 'tag', label: '标签', tags: block.tags.map(function (name) { return { name: name }; }) });
      }
      const cover = block && block.cover ? block.cover : (files.length ? thumbUrl(files[0].hash) : '');
      return {
        id: key,
        title: (info && info.title) || (block && block.title) || ('Hitomi #' + key),
        cover: cover,
        pages: files.length,
        url: (block && block.url) || (SITE + '/galleries/' + key + '.html'),
        description: '',
        authors: artists,
        language: (block && block.language) || (info && (info.language_localname || info.language)) || '',
        badge: (block && block.type) || '',
        uploaded: (block && block.uploaded) || '',
        tags: tags,
        chapters: null,
        thumbnails: files.slice(0, 6).map(function (file) { return thumbUrl(file.hash); }),
      };
    },

    async chapter(id) {
      const key = String(id || '').trim();
      if (!/^\d+$/.test(key)) throw Park.error('NOT_FOUND', '作品不存在');
      const info = await loadGalleryInfo(this, key);
      const files = info && Array.isArray(info.files) ? info.files : [];
      if (!files.length) throw Park.error('UNSUPPORTED', '该作品不是图片图集');
      const gg = await loadGG(this);
      return {
        pages: files.map(function (file) {
          return { url: imageUrl(gg, file.hash) };
        }),
      };
    },
  });
})();
