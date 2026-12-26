/* 第一版主（m.05banzhu.com / m.diyibanzhu.me）站点插件 —— HentaiPark source */
(function () {
  'use strict';

  const HOSTS = {
    '05': 'https://m.05banzhu.com',
    main: 'https://m.diyibanzhu.me',
  };
  const wait = Park.utils.rateLimiter(300);

  function baseOf(source) {
    const key = String((source && source.config && source.config.mirror) || '05');
    return HOSTS[key] || HOSTS['05'];
  }

  function validId(value) {
    const id = String(value || '').trim();
    if (!/^[1-9]\d{0,11}$/.test(id)) throw Park.error('NOT_FOUND', '小说编号无效');
    return id;
  }

  function pageOf(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function textOf(node) {
    return node ? Park.html.text(node).replace(/\s+/g, ' ').trim() : '';
  }

  function safePath(raw, base) {
    const text = String(raw || '').trim();
    if (!text) return '';
    try {
      const u = new URL(text, base + '/');
      if (u.origin !== base) return '';
      return u.pathname + u.search;
    } catch (_) { return ''; }
  }

  async function requestHtml(source, path, form) {
    await wait();
    const base = baseOf(source);
    const url = new URL(path, base + '/').href;
    const opts = {
      url: url,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: base + '/',
      },
      timeout: 20000,
    };
    if (form) {
      opts.method = 'POST';
      opts.readOnly = true;
      opts.form = form;
    }
    const res = await source.http.request(opts);
    if (!res || !res.ok) {
      const status = res ? res.status : 0;
      throw Park.error(status === 404 ? 'NOT_FOUND' : 'HTTP', '站点返回 HTTP {status}',
        { params: { status: status }, status: status });
    }
    return String(res.body || '');
  }

  function parseBookList(doc, base) {
    const items = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/list/"], a[href*="action=list"]')) {
      if (a.closest && a.closest('nav, header, .nav, .sort, .menu, .category, .top')) continue;
      const href = String(a.getAttribute('href') || '').trim();
      const m = /\/list\/([1-9]\d{0,11})(?:_\d+_\d+)?\.html/.exec(href) || /[?&]id=([1-9]\d{0,11})(?:&|$)/.exec(href);
      if (!m || seen.has(m[1])) continue;
      if (Number(m[1]) < 100) continue;
      const title = textOf(a).replace(/^《|》$/g, '').trim();
      if (!title || title.length < 2 || /章节目录$/.test(title)) continue;
      const row = a.closest('li, .column-2, .book-item, .bd, p, div') || a.parentElement;
      const rowText = row ? textOf(row) : '';
      const authorMatch = /作者[：:]\s*([^\s/|·]+)/.exec(rowText);
      const wordMatch = /字数[：:]\s*([\d.]+万?)/.exec(rowText);
      const dateMatch = /(\d{2,4}-\d{2}-\d{2})/.exec(rowText);
      seen.add(m[1]);
      items.push({
        id: m[1],
        title: title,
        subtitle: wordMatch ? ('字数：' + wordMatch[1]) : '',
        cover: '',
        mediaKind: 'novel',
        language: 'zh',
        authors: authorMatch ? [authorMatch[1]] : [],
        category: '',
        tags: [],
        uploaded: dateMatch ? dateMatch[1] : '',
      });
    }
    let nextCursor = null;
    for (const a of doc.querySelectorAll('a[href]')) {
      const label = textOf(a);
      if (label === '下页' || label === '下一页') {
        const p = safePath(a.getAttribute('href'), base);
        if (p) { nextCursor = p; break; }
      }
    }
    return { items: items, nextCursor: nextCursor };
  }

  function parseChaptersFromDoc(doc) {
    const chapters = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('a[href*="/view/"], a[href*="action=view"]')) {
      const href = String(a.getAttribute('href') || '').trim();
      const m = /\/view\/([1-9]\d{0,11})\.html/.exec(href) || /[?&]aid=([1-9]\d{0,11})(?:&|$)/.exec(href);
      if (!m || seen.has(m[1])) continue;
      const title = textOf(a);
      if (!title) continue;
      seen.add(m[1]);
      chapters.push({ id: m[1], title: title });
    }
    return chapters;
  }

  function cleanParagraphs(rawList) {
    return rawList.filter(function (line) {
      if (!line) return false;
      if (/^\d{2,4}-\d{2}-\d{2}$/.test(line)) return false;
      if (/拉倒底部可以下载安卓APP|APP网址部分手机无法打开|chrome浏览器输入网址打开|第一版主|05banzhu|diyibanzhu|请记住本站域名/i.test(line)) {
        return false;
      }
      return true;
    });
  }

  Park.register({
    key: 'diyibanzhu',
    name: '第一版主',
    version: '0.0.1',
    minAppVersion: '0.9.2',
    type: 'novel',
    category: 'novel',
    language: 'zh',
    color: '#D97706',
    description: '第一版主中文成人小说移动版，免登录阅读全本，支持书库、排行、搜索与分章正文',
    homepage: 'https://m.05banzhu.com',
    domains: ['05banzhu.com', 'diyibanzhu.me'],
    linkPatterns: ['(?:05banzhu\\.com|diyibanzhu\\.me)/list/([1-9]\\d*)'],
    idPattern: '^([1-9]\\d{0,11})$',
    network: { mode: 'auto', vpnHint: true },
    settings: [
      {
        key: 'mirror',
        label: '站点镜像',
        type: 'select',
        default: '05',
        values: [
          { value: '05', label: 'm.05banzhu.com（默认）' },
          { value: 'main', label: 'm.diyibanzhu.me' },
        ],
      },
    ],
    defaultFeed: 'latest',
    feeds: [
      { key: 'latest', label: '最新书库' },
      { key: 'rate1', label: '总人气榜' },
      { key: 'rate2', label: '月人气榜' },
      { key: 'rate3', label: '新书榜' },
      { key: 'rate4', label: '字数榜' },
    ],
    searchHint: '输入中文书名或关键词搜索',
    i18n: {
      'zh-Hant': { '第一版主': '第一版主', '最新书库': '最新書庫', '总人气榜': '總人氣榜', '月人气榜': '月人氣榜', '新书榜': '新書榜', '字数榜': '字數榜' },
      'en': { '第一版主': 'Diyibanzhu', '最新书库': 'Latest', '总人气榜': 'All-Time Top', '月人气榜': 'Monthly Top', '新书榜': 'New Books', '字数榜': 'Word Count' },
    },

    async feed(key, { page = 1, cursor = null } = {}) {
      const pathMap = {
        latest: '/book/index.html',
        rate1: '/book/rate_1.html',
        rate2: '/book/rate_2.html',
        rate3: '/book/rate_3.html',
        rate4: '/book/rate_4.html',
      };
      const basePath = pathMap[key];
      if (!basePath) throw Park.error('CONFIG', '未知列表');
      const n = pageOf(page);
      const base = baseOf(this);
      const reqPath = (n > 1 && cursor) ? safePath(cursor, base) || basePath : basePath;
      const html = await requestHtml(this, reqPath);
      const parsed = parseBookList(Park.html.parse(html), base);
      return {
        items: parsed.items,
        page: n,
        hasNext: !!parsed.nextCursor,
        cursor: parsed.nextCursor || null,
      };
    },

    async search({ keyword, page = 1, cursor = null } = {}) {
      const term = String(keyword || '').trim();
      if (!term) return { items: [], page: 1, hasNext: false };
      const n = pageOf(page);
      const base = baseOf(this);
      let html;
      if (n > 1 && cursor) {
        const nextPath = safePath(cursor, base);
        if (!nextPath) return { items: [], page: n, hasNext: false };
        html = await requestHtml(this, nextPath);
      } else {
        html = await requestHtml(this, '/wap.php?action=search', { objectType: '2', wd: term });
      }
      const parsed = parseBookList(Park.html.parse(html), base);
      return {
        items: parsed.items,
        page: n,
        hasNext: !!parsed.nextCursor,
        cursor: parsed.nextCursor || null,
      };
    },

    async detail(id) {
      const bookId = validId(id);
      const base = baseOf(this);
      const html = await requestHtml(this, '/list/' + bookId + '.html');
      const doc = Park.html.parse(html);
      const title = textOf(doc.querySelector('h1, .name, .book-title')) || ('小说 #' + bookId);
      const infoText = textOf(doc.querySelector('.info, .book-info, .detail, .bd'));
      const authorMatch = /作者[：:]\s*([^\s/|·]+)/.exec(infoText);
      const desc = textOf(doc.querySelector('.intro, .book-intro, .desc, .description'));

      // 优先取正序章节目录（跳过顶部“最新章节”倒序预览）
      const allLists = doc.querySelectorAll('ul.list, .chapter-list, .mod.block');
      let chapters = [];
      if (allLists.length >= 2) {
        chapters = parseChaptersFromDoc(allLists[allLists.length - 1]);
      }
      if (!chapters.length) chapters = parseChaptersFromDoc(doc);
      // 如果书页有更多目录分页，顺取前 5 页
      let nextToc = null;
      for (const a of doc.querySelectorAll('a[href]')) {
        if (textOf(a) === '下页' || textOf(a) === '下一页') {
          nextToc = safePath(a.getAttribute('href'), base);
          break;
        }
      }
      const seenIds = new Set(chapters.map(function (c) { return c.id; }));
      let guard = 0;
      while (nextToc && guard < 4) {
        guard += 1;
        try {
          const nextHtml = await requestHtml(this, nextToc);
          const nextDoc = Park.html.parse(nextHtml);
          for (const ch of parseChaptersFromDoc(nextDoc)) {
            if (!seenIds.has(ch.id)) {
              seenIds.add(ch.id);
              chapters.push(ch);
            }
          }
          nextToc = null;
          for (const a of nextDoc.querySelectorAll('a[href]')) {
            if (textOf(a) === '下页' || textOf(a) === '下一页') {
              nextToc = safePath(a.getAttribute('href'), base);
              break;
            }
          }
        } catch (_) { break; }
      }
      if (!chapters.length) throw Park.error('PARSE', '小说目录为空或受限');

      return {
        id: bookId,
        title: title,
        subtitle: desc ? desc.slice(0, 120) : '',
        cover: '',
        url: base + '/list/' + bookId + '.html',
        description: desc,
        authors: authorMatch ? [authorMatch[1]] : [],
        language: 'zh',
        mediaKind: 'novel',
        tags: [],
        chapters: chapters,
      };
    },

    async textChapter(id, chapterId) {
      validId(id);
      const cid = validId(chapterId);
      const base = baseOf(this);
      const firstHtml = await requestHtml(this, '/view/' + cid + '.html');
      const firstDoc = Park.html.parse(firstHtml);
      const title = textOf(firstDoc.querySelector('h1, .title, .chapter-title')) || ('第 ' + cid + ' 章');
      const bodyEl = firstDoc.querySelector('#nr1, .page-content, #chaptercontent, .chaptercontent, #content');
      let paragraphs = cleanParagraphs(bodyEl ? Park.html.paragraphs(bodyEl) : []);

      // 合并章节内分页（如 /view/808197_2.html）
      const subLinks = [];
      const seenSub = new Set();
      const subRe = new RegExp('/view/' + cid + '_(\\d+)\\.html');
      for (const a of firstDoc.querySelectorAll('.chapterPages a[href], .page a[href], a[href]')) {
        const href = String(a.getAttribute('href') || '');
        const m = subRe.exec(href);
        if (!m || Number(m[1]) <= 1 || seenSub.has(m[1])) continue;
        seenSub.add(m[1]);
        subLinks.push({ num: Number(m[1]), path: '/view/' + cid + '_' + m[1] + '.html' });
      }
      subLinks.sort(function (a, b) { return a.num - b.num; });
      for (const sub of subLinks.slice(0, 10)) {
        try {
          const subHtml = await requestHtml(this, sub.path);
          const subDoc = Park.html.parse(subHtml);
          const subBody = subDoc.querySelector('#nr1, .page-content, #chaptercontent, .chaptercontent, #content');
          if (subBody) paragraphs = paragraphs.concat(cleanParagraphs(Park.html.paragraphs(subBody)));
        } catch (_) { break; }
      }

      if (!paragraphs.length) throw Park.error('PARSE', '小说正文为空或受限');
      return { title: title, paragraphs: paragraphs };
    },
  });
})();
