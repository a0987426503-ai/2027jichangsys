import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPrimaryOrigin } from '../src/lib/apex-origin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const OUTPUT_FILE = path.join(ROOT_DIR, 'local-preview.html');

const MIME_TYPES = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function collectFiles(dir) {
  const result = [];
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...collectFiles(abs));
    else result.push(abs);
  }
  return result;
}

function unescapeEntities(raw) {
  return raw
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .trim();
}

function safeJsonEmbed(payload) {
  return JSON.stringify(payload)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function toRoutePath(filePath) {
  const rel = path.relative(DIST_DIR, filePath).replaceAll('\\', '/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel;
}

function fileToDataUri(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext];
  if (!mime || !fs.existsSync(filePath)) return null;
  const b64 = fs.readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${b64}`;
}

function rewriteImageRefs(markup, dataUriMap) {
  return markup.replace(/src="(\/images\/[^"]+)"/gi, (full, assetPath) => {
    const dataUri = dataUriMap.get(assetPath);
    return dataUri ? `src="${dataUri}"` : full;
  });
}

function ensureBuiltDist() {
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) return;
  console.log('[offline-preview] 未发现 dist/index.html，正在自动执行静态构建...');
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmBin, ['run', 'build'], { cwd: ROOT_DIR, stdio: 'inherit' });
  if (res.status !== 0 || !fs.existsSync(indexHtml)) {
    console.error('[offline-preview] 静态构建失败，终止生成单文件预览。');
    process.exit(res.status ?? 1);
  }
}

function main() {
  ensureBuiltDist();

  const siteOrigin = getPrimaryOrigin().replace(/\/$/, '');
  const distFiles = collectFiles(DIST_DIR);
  const inlineStyles = distFiles
    .filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(f, 'utf8').replace(/<\/style/gi, '<\\/style'))
    .join('\n');

  const assetUriMap = new Map();
  for (const file of distFiles) {
    const route = toRoutePath(file);
    if (route === '/favicon.svg' || route.startsWith('/images/')) {
      const uri = fileToDataUri(file);
      if (uri) assetUriMap.set(route, uri);
    }
  }
  const faviconUri = assetUriMap.get('/favicon.svg') || '';

  const pageMap = {};
  for (const file of distFiles) {
    if (!file.endsWith('.html')) continue;
    const html = fs.readFileSync(file, 'utf8');
    const route = toRoutePath(file);
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(html);
    const bodyMatch = /<body\b([^>]*)>([\s\S]*)<\/body>/i.exec(html);
    const classMatch = /class="([^"]*)"/i.exec(bodyMatch?.[1] || '');
    const bodyHtml = bodyMatch ? bodyMatch[2] : html;
    pageMap[route] = {
      title: titleMatch ? unescapeEntities(titleMatch[1]) : '2027机场实验室',
      body: rewriteImageRefs(bodyHtml, assetUriMap),
      bodyClass: classMatch
        ? classMatch[1]
        : 'flex min-h-screen flex-col bg-[#F5F3F7] text-[#1A1625]',
    };
  }

  const searchJsonPath = path.join(DIST_DIR, 'search-index.json');
  const searchRecords = fs.existsSync(searchJsonPath)
    ? JSON.parse(fs.readFileSync(searchJsonPath, 'utf8'))
    : [];

  const textResources = {};
  const txtFiles = fs
    .readdirSync(DIST_DIR)
    .filter((n) => n === 'sitemap.xml' || n === 'feed.xml' || n === 'robots.txt' || /^[0-9a-f]{32}\.txt$/i.test(n));
  for (const fname of txtFiles) {
    const absPath = path.join(DIST_DIR, fname);
    if (fs.existsSync(absPath)) {
      textResources['/' + fname] = fs.readFileSync(absPath, 'utf8');
    }
  }

  const totalPages = Object.keys(pageMap).length;
  const fallbackHome = pageMap['/'] || {
    title: '2027机场实验室',
    body: '',
    bodyClass: 'flex min-h-screen flex-col bg-[#F5F3F7] text-[#1A1625]',
  };

  const singleHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${fallbackHome.title}</title>
  ${faviconUri ? `<link rel="icon" type="image/svg+xml" href="${faviconUri}" />` : ''}
  <style>${inlineStyles}</style>
  <style>
    #sys-offline-bar {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 9999;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      border-radius: 12px;
      background: #1A1625;
      color: #F5F3F7;
      border: 1px solid #6E1E5B;
      padding: 8px 14px;
      font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      box-shadow: 0 12px 28px rgba(26, 22, 37, 0.34);
    }
    #sys-offline-bar a,
    #sys-offline-bar button {
      color: #E5C4DC;
      background: transparent;
      border: 0;
      padding: 0;
      cursor: pointer;
      font-weight: 700;
      text-decoration: none;
      white-space: nowrap;
    }
    #sys-offline-bar a:hover,
    #sys-offline-bar button:hover {
      color: #2DD4BF;
      text-decoration: underline;
    }
  </style>
</head>
<body class="${fallbackHome.bodyClass}">
  <div id="sys-offline-stage" class="flex min-h-screen flex-col"></div>

  <div id="sys-offline-bar" role="status" aria-label="单文件本地离线预览控制条">
    <span>2027机场实验室 · 本地离线预览 (${totalPages} 页)</span>
    <a href="/">站点主页</a>
    <a href="/ranking/">综合榜单</a>
    <a href="/providers/">严选品牌</a>
    <a href="/tier-list/">三梯队</a>
    <a href="/search/">检索</a>
    <button type="button" id="sys-offline-hide" aria-label="隐藏悬浮条">×</button>
  </div>

  <script>
    (function () {
      const PAGES = ${safeJsonEmbed(pageMap)};
      const SEARCH_INDEX = ${safeJsonEmbed(searchRecords)};
      const TEXT_FILES = ${safeJsonEmbed(textResources)};
      const SITE_ORIGIN = ${safeJsonEmbed(siteOrigin)};

      const stageEl = document.getElementById('sys-offline-stage');
      const barEl = document.getElementById('sys-offline-bar');
      const hideBtn = document.getElementById('sys-offline-hide');
      if (hideBtn && barEl) {
        hideBtn.addEventListener('click', function () {
          barEl.style.display = 'none';
        });
      }

      const origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
      window.fetch = function (input, init) {
        const reqUrl = typeof input === 'string' ? input : (input && input.url) || '';
        if (reqUrl === '/search-index.json' || reqUrl.endsWith('/search-index.json')) {
          return Promise.resolve(
            new Response(JSON.stringify(SEARCH_INDEX), {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            })
          );
        }
        if (origFetch) return origFetch(input, init);
        return Promise.reject(new Error('Offline standalone preview'));
      };

      function normalizeRoute(raw) {
        let p = (raw || '/').split('?')[0].split('#')[0];
        if (!p.startsWith('/')) p = '/' + p;
        const tail = p.split('/').pop() || '';
        if (p !== '/' && !p.endsWith('/') && !tail.includes('.')) {
          p += '/';
        }
        return p;
      }

      function parseTarget(rawTarget) {
        let s = rawTarget || '/';
        if (s.startsWith(SITE_ORIGIN)) {
          s = s.slice(SITE_ORIGIN.length) || '/';
        }
        let hash = '';
        const hIdx = s.indexOf('#');
        if (hIdx >= 0) {
          hash = s.slice(hIdx);
          s = s.slice(0, hIdx);
        }
        let search = '';
        const qIdx = s.indexOf('?');
        if (qIdx >= 0) {
          search = s.slice(qIdx);
          s = s.slice(0, qIdx);
        }
        return {
          path: normalizeRoute(s),
          search,
          hash,
        };
      }

      function escapeHtml(text) {
        return text
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;');
      }

      let trackedDocListeners = [];
      const nativeDocAdd = document.addEventListener.bind(document);
      const nativeDocRemove = document.removeEventListener.bind(document);

      function clearTrackedDocListeners() {
        for (const item of trackedDocListeners) {
          nativeDocRemove(item.type, item.listener, item.options);
        }
        trackedDocListeners = [];
      }

      function runScopedPageScripts(container) {
        const scripts = Array.from(container.querySelectorAll('script'));
        document.addEventListener = function (type, listener, options) {
          trackedDocListeners.push({ type, listener, options });
          return nativeDocAdd(type, listener, options);
        };
        try {
          for (const oldScript of scripts) {
            const stype = (oldScript.getAttribute('type') || '').toLowerCase();
            if (stype === 'application/ld+json') continue;
            const code = (oldScript.textContent || '').replaceAll(
              'window.location.search',
              '(window.__LAB_PREVIEW_SEARCH__ || "")'
            );
            const nextScript = document.createElement('script');
            nextScript.textContent = '(function(){\\n' + code + '\\n})();';
            oldScript.replaceWith(nextScript);
          }
        } finally {
          document.addEventListener = nativeDocAdd;
        }
      }

      let suppressHashEvent = false;

      function buildTextPreviewMarkup(filePath) {
        const home = PAGES['/'];
        const shellHtml = home ? home.body : '<main class="p-6"></main>';
        const tmp = document.createElement('div');
        tmp.innerHTML = shellHtml;
        const mainEl = tmp.querySelector('main');
        if (mainEl) {
          mainEl.innerHTML =
            '<div class="rounded-2xl border border-[#DAD4E3] bg-white p-6 shadow-xs space-y-4">' +
              '<div class="flex items-center justify-between border-b border-[#ECE8F1] pb-3">' +
                '<h1 class="text-lg font-extrabold text-[#1A1625]">静态文件本地预览：' + escapeHtml(filePath) + '</h1>' +
                '<a href="/" class="text-xs font-bold text-[#6E1E5B] hover:underline">返回站点主页 →</a>' +
              '</div>' +
              '<pre class="overflow-x-auto rounded-xl border border-[#DAD4E3] bg-[#FAF8FC] p-4 font-mono text-xs leading-relaxed text-[#433C54]">' +
                escapeHtml(TEXT_FILES[filePath] || '') +
              '</pre>' +
            '</div>';
        }
        return tmp.innerHTML;
      }

      function renderRawTextRoute(filePath) {
        clearTrackedDocListeners();
        document.title = filePath + ' · 2027机场实验室离线预览';
        stageEl.innerHTML = buildTextPreviewMarkup(filePath);
      }

      function navigateTo(rawTarget, pushHash) {
        const parsed = parseTarget(rawTarget);
        const routeWithQuery = parsed.path + parsed.search;

        if (pushHash) {
          const targetHash = '#' + routeWithQuery;
          if (window.location.hash !== targetHash) {
            suppressHashEvent = true;
            window.location.hash = targetHash;
            setTimeout(function () {
              suppressHashEvent = false;
            }, 0);
          }
        }

        if (Object.prototype.hasOwnProperty.call(TEXT_FILES, parsed.path)) {
          renderRawTextRoute(parsed.path);
          runScopedPageScripts(stageEl);
          return;
        }

        clearTrackedDocListeners();
        const page = PAGES[parsed.path] || PAGES['/'];
        document.title = page.title;
        document.body.className = page.bodyClass;
        window.__LAB_PREVIEW_SEARCH__ = parsed.search;

        stageEl.innerHTML = page.body;
        runScopedPageScripts(stageEl);

        if (parsed.hash && parsed.hash.length > 1) {
          const id = decodeURIComponent(parsed.hash.slice(1));
          const el = id ? document.getElementById(id) : null;
          if (el) {
            el.scrollIntoView({ behavior: 'smooth' });
            return;
          }
        }
        window.scrollTo(0, 0);
      }

      nativeDocAdd('click', function (e) {
        if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
          return;
        }
        const anchor = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!anchor || anchor.hasAttribute('download')) return;
        const targetAttr = anchor.getAttribute('target');
        if (targetAttr && targetAttr !== '_self') return;

        const href = anchor.getAttribute('href') || '';
        if (!href) return;

        if (href.startsWith('#')) {
          if (href.startsWith('#/')) {
            e.preventDefault();
            navigateTo(href.slice(1), true);
            return;
          }
          e.preventDefault();
          const id = decodeURIComponent(href.slice(1));
          const targetEl = id ? document.getElementById(id) : null;
          if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth' });
          return;
        }

        if (href.startsWith(SITE_ORIGIN + '/')) {
          e.preventDefault();
          navigateTo(href, true);
          return;
        }

        if (/^(?:https?:|mailto:|tel:|javascript:)/i.test(href)) return;

        if (href.startsWith('/')) {
          e.preventDefault();
          navigateTo(href, true);
        }
      });

      nativeDocAdd('submit', function (e) {
        const form = e.target;
        if (!form || form.tagName !== 'FORM') return;
        const action = form.getAttribute('action') || '';
        if (!action.startsWith('/')) return;
        e.preventDefault();
        const fd = new FormData(form);
        const params = new URLSearchParams();
        for (const [k, v] of fd.entries()) params.append(k, String(v));
        const qs = params.toString();
        navigateTo(action + (qs ? '?' + qs : ''), true);
      });

      window.addEventListener('hashchange', function () {
        if (suppressHashEvent) return;
        const h = window.location.hash || '';
        if (h.startsWith('#/')) navigateTo(h.slice(1), false);
        else if (!h || h === '#') navigateTo('/', false);
      });

      const initHash = window.location.hash || '';
      if (initHash.startsWith('#/')) navigateTo(initHash.slice(1), false);
      else navigateTo('/', false);
    })();
  </script>
</body>
</html>
`;

  fs.writeFileSync(OUTPUT_FILE, singleHtml, 'utf8');
  const sizeKb = (Buffer.byteLength(singleHtml, 'utf8') / 1024).toFixed(1);
  console.log(`[offline-preview] 已生成本地单文件可预览文件: ${OUTPUT_FILE}`);
  console.log(`[offline-preview] 内置页面总数=${totalPages} 页 | 文件体积=${sizeKb} KB | 静态文本资源=${Object.keys(textResources).length} 项 | 检索索引=${searchRecords.length} 条`);
}

main();
