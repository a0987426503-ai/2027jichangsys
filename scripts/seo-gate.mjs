import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPrimaryHost, getPrimaryOrigin } from '../src/lib/apex-origin.ts';
import { countAllHanzi, countPureBodyHanzi, flattenFullArticleText } from '../src/lib/lab-helpers.ts';
import {
  RESOLVED_MID_4_TO_6,
  RESOLVED_TOP_8,
  buildRankedCatalog,
  evaluatedCatalog,
  getComparePairs,
  getSixBoards,
  getTopicProviders,
} from '../src/lib/lab-ranking.ts';
import {
  CHAMPION_ID,
  FIXED_7_TO_8,
  FIXED_TOP_1_TO_3,
  SHUFFLE_4_TO_6,
  allTwentyFourArticles,
  clientManuals,
  deepGuides,
  issueManuals,
  practiceTutorials,
  rawProviders,
  rawTopics,
  siteConfig,
} from '../src/lib/lab-store.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SRC_DIR = path.join(ROOT_DIR, 'src');

const FORBIDDEN_YEAR = ['20', '26'].join('');
const SUBDOMAIN_RE = /https?:\/\/(?:www|blog|go|m|cdn)\.[a-z0-9.-]+/gi;
const XML_NS_ALLOWED = new Set([
  'https://www.w3.org',
  'http://www.w3.org',
  'http://www.sitemaps.org',
  'https://www.sitemaps.org',
]);

const CODE_TERMS = [
  '未公开',
  '未实测',
  '未检测',
  '暂不建议',
  '信息严重',
  '扣分',
  '(null)',
  '（null）',
  'per_month',
  'per_year',
  'non_expiring',
  'unknown',
  'not_tested',
  'undefined',
  'NaN',
];
const LEDGER_TERMS = ['台账', '名录', '清单', '规格', '参数档案库', '全库', 'SSOT'];
const PLACEHOLDER_TERMS = [
  '此处' + '省略',
  '//' + ' ...',
  'TO' + 'DO',
  'TB' + 'D',
  '待' + '补充',
  '同' + '上',
  '保持' + '原样',
];

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function resolveDistTarget(hrefPath) {
  const clean = hrefPath.split('#')[0].split('?')[0];
  if (!clean || clean === '/') return path.join(DIST_DIR, 'index.html');
  const trimmed = clean.replace(/^\/+/, '');
  const asDirect = path.join(DIST_DIR, trimmed);
  const asIndex = path.join(DIST_DIR, trimmed, 'index.html');
  return fs.existsSync(asDirect) && fs.statSync(asDirect).isFile() ? asDirect : asIndex;
}

const errors = [];
const fail = (msg) => errors.push(msg);

if (!fs.existsSync(DIST_DIR)) {
  fail('dist 目录不存在，请先执行 astro build。');
}

const distFiles = walkFiles(DIST_DIR);
const htmlFiles = distFiles.filter((f) => f.endsWith('.html'));
const expectedOrigin = getPrimaryOrigin().replace(/\/$/, '');
const expectedHost = getPrimaryHost();

// 1. 唯一 /sitemap.xml、robots.txt、feed.xml 核检
const sitemapXmlFiles = distFiles
  .filter((f) => /sitemap/i.test(path.basename(f)) && f.endsWith('.xml'))
  .map((f) => path.relative(DIST_DIR, f).replace(/\\/g, '/'));

if (sitemapXmlFiles.length !== 1 || sitemapXmlFiles[0] !== 'sitemap.xml') {
  fail(`dist/ 仅允许唯一 sitemap.xml，当前: ${sitemapXmlFiles.join(', ')}`);
}

const sitemapPath = path.join(DIST_DIR, 'sitemap.xml');
const sitemapLocs = [];
if (!fs.existsSync(sitemapPath)) {
  fail('缺少 dist/sitemap.xml');
} else {
  const smXml = fs.readFileSync(sitemapPath, 'utf8');
  if (/<sitemapindex\b/i.test(smXml)) fail('sitemap.xml 禁止包含 <sitemapindex>');
  for (const m of smXml.matchAll(/<loc>(.*?)<\/loc>/gi)) {
    const loc = m[1].trim();
    sitemapLocs.push(loc);
    const u = new URL(loc);
    if (u.host !== expectedHost) fail(`sitemap.xml 存在非主域名 URL: ${loc}`);
  }
  const smSet = new Set(sitemapLocs);
  for (const hf of htmlFiles) {
    const rel = path.relative(DIST_DIR, hf).replace(/\\/g, '/');
    const urlPath = rel === 'index.html' ? '/' : `/${rel.replace(/\/index\.html$/, '/')}`;
    const fullUrl = `${expectedOrigin}${urlPath}`;
    if (!smSet.has(fullUrl)) fail(`页面未收录进 sitemap.xml: ${fullUrl}`);
  }
  for (const art of allTwentyFourArticles) {
    if (!smSet.has(`${expectedOrigin}${art.route}`)) {
      fail(`sitemap.xml 缺少文章: ${art.route}`);
    }
  }
}

const robotsPath = path.join(DIST_DIR, 'robots.txt');
if (!fs.existsSync(robotsPath)) {
  fail('缺少 dist/robots.txt');
} else {
  const robotsTxt = fs.readFileSync(robotsPath, 'utf8');
  const expectedLine = `Sitemap: ${expectedOrigin}/sitemap.xml`;
  if (!robotsTxt.includes(expectedLine) || /sitemap-index|sitemap-0/i.test(robotsTxt)) {
    fail(`robots.txt 必须仅声明唯一 Sitemap: ${expectedLine}`);
  }
}

const feedPath = path.join(DIST_DIR, 'feed.xml');
if (!fs.existsSync(feedPath)) {
  fail('缺少 dist/feed.xml');
} else {
  const feedXml = fs.readFileSync(feedPath, 'utf8');
  if (!feedXml.includes(`${expectedOrigin}/feed.xml`)) {
    fail(`feed.xml 未使用主域名 ${expectedOrigin}/feed.xml`);
  }
}

// 2. 年份 2027 / 零旧年份 / 零子域名 / 零重定向 / Telegram @swbl1100 检查
if (siteConfig.default_year !== 2027 || siteConfig.data_updated_at !== '2027-01-01') {
  fail(`site.json 年份异常: ${siteConfig.default_year} / ${siteConfig.data_updated_at}`);
}

if (siteConfig.site_name !== '2027机场实验室') {
  fail(`站点名称异常，必须为 2027机场实验室（当前: ${siteConfig.site_name}）`);
}

for (const assetRel of ['favicon.svg', 'images/jichangsys-logo.svg']) {
  if (!fs.existsSync(path.join(DIST_DIR, assetRel))) {
    fail(`缺少静态品牌图形资源: dist/${assetRel}`);
  }
}

let subdomainHits = 0;
let legacyYearHits = 0;
let redirectHits = 0;
let codeTermHits = 0;
let ledgerTermHits = 0;
let placeholderHits = 0;

for (const file of distFiles.filter((f) => /\.(html|xml|txt|json|js|css|svg)$/i.test(f))) {
  const rel = path.relative(DIST_DIR, file);
  const content = fs.readFileSync(file, 'utf8');
  if (content.includes(FORBIDDEN_YEAR)) {
    legacyYearHits += 1;
    fail(`输出含禁止年份 ${FORBIDDEN_YEAR}: ${rel}`);
  }
  for (const hit of content.matchAll(SUBDOMAIN_RE)) {
    const orig = new URL(hit[0]).origin.toLowerCase();
    if (!XML_NS_ALLOWED.has(orig)) {
      subdomainHits += 1;
      fail(`输出含禁止子域名 (${hit[0]}): ${rel}`);
    }
  }
}

if (fs.existsSync(path.join(DIST_DIR, 'go')) || fs.existsSync(path.join(SRC_DIR, 'pages/go'))) {
  redirectHits += 1;
  fail('禁止存在 /go/ 跳转路由');
}
if (fs.existsSync(path.join(DIST_DIR, '_redirects')) || fs.existsSync(path.join(ROOT_DIR, 'public/_redirects'))) {
  redirectHits += 1;
  fail('禁止存在 _redirects');
}

for (const cfgName of ['astro.config.mjs', 'wrangler.toml', 'package.json', 'tsconfig.json', 'preview.bat', '.gitignore']) {
  const cfgPath = path.join(ROOT_DIR, cfgName);
  if (!fs.existsSync(cfgPath)) {
    fail(`缺少根目录必备文件: ${cfgName}`);
    continue;
  }
  const cfgTxt = fs.readFileSync(cfgPath, 'utf8');
  if (cfgTxt.includes(FORBIDDEN_YEAR)) {
    legacyYearHits += 1;
    fail(`根配置含禁止年份 ${FORBIDDEN_YEAR}: ${cfgName}`);
  }
  for (const ph of PLACEHOLDER_TERMS) {
    if (cfgTxt.includes(ph)) {
      placeholderHits += 1;
      fail(`根配置含占位符「${ph}」: ${cfgName}`);
    }
  }
}

if (!fs.existsSync(path.join(ROOT_DIR, 'scripts/local-preview.mjs'))) {
  fail('缺少本地预览脚本 scripts/local-preview.mjs');
}
for (const extraDir of ['scripts', 'public']) {
  for (const ef of walkFiles(path.join(ROOT_DIR, extraDir))) {
    if (!/\.(js|mjs|ts|txt|svg)$/i.test(ef)) continue;
    const rel = path.relative(ROOT_DIR, ef);
    const txt = fs.readFileSync(ef, 'utf8');
    if (txt.includes(FORBIDDEN_YEAR)) {
      legacyYearHits += 1;
      fail(`脚本/静态文件含禁止年份 ${FORBIDDEN_YEAR}: ${rel}`);
    }
    if (ef !== __filename) {
      for (const ph of PLACEHOLDER_TERMS) {
        if (txt.includes(ph)) {
          placeholderHits += 1;
          fail(`脚本/静态文件含占位符「${ph}」: ${rel}`);
        }
      }
    }
  }
}

for (const sf of walkFiles(SRC_DIR)) {
  if (!/\.(astro|ts|js|mjs|css|json)$/i.test(sf)) continue;
  const rel = path.relative(ROOT_DIR, sf);
  const code = fs.readFileSync(sf, 'utf8');
  if (code.includes(FORBIDDEN_YEAR)) {
    legacyYearHits += 1;
    fail(`源码含禁止年份 ${FORBIDDEN_YEAR}: ${rel}`);
  }
  if (/Response\.redirect\(/i.test(code)) {
    redirectHits += 1;
    fail(`源码含 Response.redirect: ${rel}`);
  }
  for (const ph of PLACEHOLDER_TERMS) {
    if (code.includes(ph)) {
      placeholderHits += 1;
      fail(`源码含占位符「${ph}」: ${rel}`);
    }
  }
  if (sf.endsWith('.astro') && !sf.endsWith('AffiliateLink.astro')) {
    if (/<a\b[^>]*href\s*=\s*["']https?:\/\/(?!(?:t\.me\/swbl1100))/i.test(code) || /<a\b[^>]*affiliate_url/i.test(code)) {
      fail(`Astro 页面绕过 AffiliateLink.astro 输出外链: ${rel}`);
    }
  }
}

// 3. HTML 全量检查
const rawAffiliateUrls = new Set(rawProviders.map((p) => p.affiliate_url));
const allowedTelegramUrl = 'https://t.me/swbl1100';
let affiliateTagCount = 0;
let checkedInternalLinks = 0;
let deadLinkCount = 0;
const pageHeadings = [];
const sampledAffiliateAnchors = new Map();
let verifiedTopEntries = [];
let verifiedDropdownLinkCount = 0;
let duplicateTableHeaderCount = 0;

for (const hf of htmlFiles) {
  const rel = path.relative(DIST_DIR, hf).replace(/\\/g, '/');
  const html = fs.readFileSync(hf, 'utf8');
  const route = rel === 'index.html' ? '/' : `/${rel.replace(/\/index\.html$/, '/')}`;

  const titleHit = /<title>([\s\S]*?)<\/title>/i.exec(html);
  const h1Hit = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const descHit = /<meta\b[^>]*name="description"[^>]*content="([^"]*)"/i.exec(html);
  const clean = (s) => (s ? s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '');
  const titleClean = clean(titleHit?.[1]);
  const h1Clean = clean(h1Hit?.[1]);
  const descClean = clean(descHit?.[1]);
  if (!titleClean) fail(`缺少 <title>: ${rel}`);
  if (!h1Clean) fail(`缺少 <h1>: ${rel}`);
  pageHeadings.push({ route, title: titleClean, h1: h1Clean });

  for (const fieldText of [titleClean, descClean, h1Clean]) {
    for (const term of LEDGER_TERMS) {
      if (fieldText.includes(term)) {
        ledgerTermHits += 1;
        fail(`Meta/标题含台账词「${term}」: ${rel}`);
      }
    }
    for (const term of CODE_TERMS) {
      if (fieldText.includes(term)) {
        codeTermHits += 1;
        fail(`Meta/标题含代码词「${term}」: ${rel}`);
      }
    }
  }

  const navMatch = /<nav\b[^>]*aria-label="全站主导航"[^>]*>([\s\S]*?)<\/nav>/i.exec(html);
  if (!navMatch) {
    fail(`缺少主导航 <nav aria-label="全站主导航">: ${rel}`);
  } else {
    const navXml = navMatch[1];
    const topEntries = [];
    for (const tm of navXml.matchAll(/<(a|button)\b[^>]*data-top-nav-entry="true"[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const label = clean(tm[2]).replace(/\s*▾\s*$/, '').trim();
      const hrefHit = /href="([^"]+)"/i.exec(tm[0]);
      topEntries.push({ tag: tm[1], href: hrefHit?.[1] || '', label });
    }
    if (topEntries.length < 6 || topEntries.length > 8) {
      fail(`主导航顶层入口必须为 6~8 项（当前 ${topEntries.length} 项）: ${rel}`);
    }
    if (!topEntries.some((x) => x.label === '站点主页' && x.href === '/')) {
      fail(`主导航未直接平铺外露“站点主页”: ${rel}`);
    }
    if (!topEntries.some((x) => x.label === '综合榜单' && x.href === '/ranking/')) {
      fail(`主导航未直接平铺外露“综合榜单”: ${rel}`);
    }
    if (!navMatch[0].includes('justify-center') || !navMatch[0].includes('mx-auto')) {
      fail(`主导航未居中对齐: ${rel}`);
    }
    const ddPanelCount = (navXml.match(/data-dd-panel/g) || []).length;
    if (ddPanelCount < 5) {
      fail(`主导航下拉面板数量不足（当前 ${ddPanelCount} 组）: ${rel}`);
    }
    if (route === '/') {
      verifiedTopEntries = topEntries;
      verifiedDropdownLinkCount = (navXml.match(/data-dd-panel[\s\S]*?(?=<div class="relative|$)/g) || [])
        .join('')
        .match(/<a\b[^>]*href="/gi)?.length ?? 0;
    }
  }

  for (const theadM of html.matchAll(/<thead\b[^>]*>([\s\S]*?)<\/thead>/gi)) {
    const thTexts = [...theadM[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => clean(m[1]));
    if (new Set(thTexts).size !== thTexts.length) {
      duplicateTableHeaderCount += 1;
      fail(`表格存在重复列标题 (${thTexts.join(' | ')}): ${rel}`);
    }
  }

  if (!html.includes('whitespace-nowrap')) fail(`缺少 whitespace-nowrap: ${rel}`);
  if (!html.includes('@swbl1100') || !html.includes(allowedTelegramUrl)) {
    fail(`缺少 Telegram @swbl1100 接入: ${rel}`);
  }
  if (!html.includes('/images/jichangsys-logo.svg') || !html.includes('/favicon.svg')) {
    fail(`页面缺少品牌 Logo 或 favicon 引用: ${rel}`);
  }
  if (!html.includes(`rel="canonical" href="${expectedOrigin}/`)) fail(`canonical 未统一: ${rel}`);
  if (!html.includes(`property="og:url" content="${expectedOrigin}/`)) fail(`og:url 未统一: ${rel}`);
  if (/http-equiv="refresh"/i.test(html) || /href="\/go\//i.test(html)) {
    redirectHits += 1;
    fail(`含禁止跳转标签: ${rel}`);
  }

  if (route === '/' || route === '/tier-list/') {
    for (const tLabel of ['第一梯队', '第二梯队', '第三梯队']) {
      if (!html.includes(tLabel)) fail(`页面 ${route} 缺少三梯队分组: ${tLabel}`);
    }
  }

  const htmlNoScripts = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  for (const hm of htmlNoScripts.matchAll(/\b(?:href|src)="(\/[^"]*)"/gi)) {
    const targetHref = hm[1];
    if (targetHref.startsWith('/search/?q=')) continue;
    checkedInternalLinks += 1;
    const resolved = resolveDistTarget(targetHref);
    if (!fs.existsSync(resolved)) {
      deadLinkCount += 1;
      fail(`死链/缺失资源 ${targetHref} 位于 ${rel}`);
    }
  }

  for (const extMatch of htmlNoScripts.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi)) {
    const extUrl = extMatch[1].replaceAll('&amp;', '&');
    if (
      !extUrl.startsWith(expectedOrigin) &&
      !rawAffiliateUrls.has(extUrl) &&
      extUrl !== allowedTelegramUrl
    ) {
      fail(`发现未列白名单外链 (${extUrl}): ${rel}`);
    }
  }

  for (const term of CODE_TERMS) {
    if (htmlNoScripts.includes(term)) {
      codeTermHits += 1;
      fail(`含代码/负面词「${term}」: ${rel}`);
    }
  }
  if (/\bnull\b/i.test(htmlNoScripts)) {
    codeTermHits += 1;
    fail(`含代码词 null: ${rel}`);
  }
  for (const term of LEDGER_TERMS) {
    if (htmlNoScripts.includes(term)) {
      ledgerTermHits += 1;
      fail(`含生硬台账词「${term}」: ${rel}`);
    }
  }
  for (const ph of PLACEHOLDER_TERMS) {
    if (htmlNoScripts.includes(ph)) {
      placeholderHits += 1;
      fail(`含占位符「${ph}」: ${rel}`);
    }
  }

  for (const m of html.matchAll(/<a\b[^>]*data-affiliate-direct="true"[^>]*>[\s\S]*?<\/a>/gi)) {
    affiliateTagCount += 1;
    const fullAnchor = m[0];
    const openTag = fullAnchor.slice(0, fullAnchor.indexOf('>') + 1);
    const hrefHit = /href="([^"]+)"/i.exec(openTag);
    if (!hrefHit) {
      fail(`推广链接缺少 href: ${rel}`);
      continue;
    }
    const decoded = hrefHit[1].replaceAll('&amp;', '&');
    if (!rawAffiliateUrls.has(decoded)) fail(`推广链接被篡改 (${decoded}): ${rel}`);
    if (!/target="_blank"/i.test(openTag) || !/rel="nofollow sponsored noopener noreferrer"/i.test(openTag)) {
      fail(`推广链接缺少安全 rel/target: ${rel}`);
    }
    if (!sampledAffiliateAnchors.has(decoded)) {
      sampledAffiliateAnchors.set(decoded, {
        route,
        html: fullAnchor.replace(/\s+/g, ' ').trim(),
      });
    }
  }
}

if (affiliateTagCount === 0) fail('未检测到任何 data-affiliate-direct="true" 标签');

// 4. 排名确定性核验
const replay = buildRankedCatalog(siteConfig.shuffle_seed);
if (JSON.stringify(replay.map((x) => x.provider.id)) !== JSON.stringify(evaluatedCatalog.map((x) => x.provider.id))) {
  fail('shuffle_seed 确定性排序不可复现');
}

const allIds = evaluatedCatalog.map((p) => p.provider.id);
if (JSON.stringify(allIds.slice(0, 3)) !== JSON.stringify([...FIXED_TOP_1_TO_3])) {
  fail(`第 1~3 名固定顺位异常: ${allIds.slice(0, 3).join(', ')}`);
}
const actualMid = allIds.slice(3, 6);
if (
  JSON.stringify(actualMid) !== JSON.stringify(RESOLVED_MID_4_TO_6) ||
  JSON.stringify([...actualMid].sort()) !== JSON.stringify([...SHUFFLE_4_TO_6].sort())
) {
  fail(`第 4~6 名确定性随机校验失败: ${actualMid.join(', ')}`);
}
if (JSON.stringify(allIds.slice(6, 8)) !== JSON.stringify([...FIXED_7_TO_8])) {
  fail(`第 7~8 名固定顺位异常: ${allIds.slice(6, 8).join(', ')}`);
}
if (JSON.stringify(allIds.slice(0, 8)) !== JSON.stringify(RESOLVED_TOP_8)) {
  fail('前 8 名序列异常');
}

const gntItem = evaluatedCatalog.find((p) => p.provider.id === 'guangnianti');
if (!gntItem || gntItem.effectiveRank < 9) {
  fail(`光年梯必须排第 9 名及以后（当前 #${gntItem?.effectiveRank}）`);
}

const sixBoards = getSixBoards();
const boardFingerprints = new Set();
for (const b of sixBoards) {
  if (b.items[0]?.provider.id !== CHAMPION_ID) fail(`榜单 [${b.key}] 首名未锁定环球梯`);
  const fp = b.items.map((x) => x.provider.id).join(',');
  if (boardFingerprints.has(fp)) fail(`榜单 [${b.key}] 与其他榜单重复`);
  boardFingerprints.add(fp);
}

for (const t of rawTopics) {
  const list = getTopicProviders(t.slug);
  if (list[0]?.provider.id !== CHAMPION_ID) fail(`专题 [${t.slug}] 首名未锁定环球梯`);
}

const pairs = getComparePairs();
if (pairs.length === 0 || pairs[0].left.provider.id !== CHAMPION_ID) {
  fail('对比页首组未锁定环球梯');
}

// 5. 24 篇纯干货核检
if (allTwentyFourArticles.length !== 24) {
  fail(`文章总数应为 24 篇，当前 ${allTwentyFourArticles.length}`);
}

const brandNames = rawProviders.map((p) => p.name);
const promoCodes = rawProviders.map((p) => p.promo_code.trim()).filter((c) => c.length >= 2);
const priceRe = /\d+(?:\.\d+)?\s*(?:元|块)|[¥￥]\s*\d+/;
const trafficRe = /\d+(?:\.\d+)?\s*(?:GB|TB|MB)\b/i;

let totalBodyHanzi = 0;
let totalAllHanzi = 0;
let artBrandLeaks = 0;
let artPriceLeaks = 0;
let artTrafficLeaks = 0;
let artPromoLeaks = 0;
let artLegacyYearLeaks = 0;
let artLedgerLeaks = 0;
const articleAuditRows = [];

for (const art of allTwentyFourArticles) {
  const bodyHanzi = countPureBodyHanzi(art.doc);
  const allHanzi = countAllHanzi(art.doc);
  totalBodyHanzi += bodyHanzi;
  totalAllHanzi += allHanzi;
  if (bodyHanzi < 1000) fail(`文章 ${art.route} 正文纯汉字仅 ${bodyHanzi} 字 (<1000)`);
  if (!art.doc.comparisonTable || art.doc.comparisonTable.rows.length < 2) {
    fail(`文章 ${art.route} 缺少结构化对照表`);
  }
  if (art.doc.updated_at !== '2027-01-01') fail(`文章 ${art.route} 日期非 2027-01-01`);
  const fullText = flattenFullArticleText(art.doc);
  let rowBrand = 0;
  let rowPromo = 0;
  let rowPrice = 0;
  let rowTraffic = 0;
  let rowLegacyYear = 0;
  let rowLedger = 0;
  for (const bn of brandNames) {
    if (fullText.includes(bn)) {
      rowBrand += 1;
      artBrandLeaks += 1;
      fail(`文章 ${art.route} 泄露品牌名: ${bn}`);
    }
  }
  for (const pc of promoCodes) {
    if (fullText.includes(pc)) {
      rowPromo += 1;
      artPromoLeaks += 1;
      fail(`文章 ${art.route} 泄露优惠码: ${pc}`);
    }
  }
  if (priceRe.test(fullText)) {
    rowPrice += 1;
    artPriceLeaks += 1;
    fail(`文章 ${art.route} 泄露价格数字`);
  }
  if (trafficRe.test(fullText)) {
    rowTraffic += 1;
    artTrafficLeaks += 1;
    fail(`文章 ${art.route} 泄露流量单位数字`);
  }
  if (fullText.includes(FORBIDDEN_YEAR)) {
    rowLegacyYear += 1;
    artLegacyYearLeaks += 1;
    fail(`文章 ${art.route} 含 ${FORBIDDEN_YEAR}`);
  }
  for (const lt of LEDGER_TERMS) {
    if (fullText.includes(lt)) {
      rowLedger += 1;
      artLedgerLeaks += 1;
      fail(`文章 ${art.route} 含台账词: ${lt}`);
    }
  }
  articleAuditRows.push({
    slug: art.doc.slug,
    route: art.route,
    title: art.doc.title,
    group: art.group,
    updatedAt: art.doc.updated_at,
    bodyHanzi,
    allHanzi,
    leaks: `品牌=${rowBrand}/价格=${rowPrice}/流量=${rowTraffic}/优惠码=${rowPromo}/${FORBIDDEN_YEAR}=${rowLegacyYear}/台账词=${rowLedger}`,
  });
}
const artLeaks =
  artBrandLeaks +
  artPriceLeaks +
  artTrafficLeaks +
  artPromoLeaks +
  artLegacyYearLeaks +
  artLedgerLeaks;

if (errors.length > 0) {
  console.error(`\n[seo-gate] 校验失败 (共 ${errors.length} 项错误):`);
  for (const e of errors.slice(0, 30)) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('\n[seo-gate] === 2027机场实验室 构建与全站校验全部通过 ===');
console.log(`  - 当前工作区路径: ${ROOT_DIR}`);
console.log(`  - 顶部居中主导航 (${verifiedTopEntries.length} 项): ${verifiedTopEntries.map((n) => n.href ? `${n.label}(${n.href})` : `${n.label}[下拉菜单]`).join(' | ')} | 下拉子项 ${verifiedDropdownLinkCount} 处`);
console.log(`  - 页面与地图: ${htmlFiles.length} 个静态页面 | 唯一 /sitemap.xml (${sitemapLocs.length} 条 URL) | 内链 ${checkedInternalLinks} 条 (死链=${deadLinkCount}) | 重复表头=${duplicateTableHeaderCount}`);
console.log(`  - Telegram 接入: ${siteConfig.telegram.handle} (${allowedTelegramUrl}) | 根目录 preview.bat & scripts/local-preview.mjs 就绪`);
console.log(`  - 排查计数: 代码词=${codeTermHits} | 台账词=${ledgerTermHits} | 占位符=${placeholderHits} | ${FORBIDDEN_YEAR}=${legacyYearHits} | 子域名=${subdomainHits} | 跳转重定向=${redirectHits}`);
console.log(`  - 推广直连: ${affiliateTagCount} 处 <a> 100% 经 AffiliateLink.astro 输出`);
console.log(`  - 24 篇干货: 指南 ${deepGuides.length}+${practiceTutorials.length} + 客户端 ${clientManuals.length} + 排障 ${issueManuals.length} = ${allTwentyFourArticles.length} 篇（正文纯汉字 ${totalBodyHanzi} / 全文 ${totalAllHanzi}, 泄露=${artLeaks}）`);

console.log('\n[1. 环球梯在全部榜单、专题、对比页与总表中的实际名次核对]');
console.log(`  - 首页与20家总表: #${evaluatedCatalog.findIndex((p) => p.provider.id === CHAMPION_ID) + 1} (${evaluatedCatalog[0].provider.name})`);
for (const b of sixBoards) {
  const pos = b.items.findIndex((x) => x.provider.id === CHAMPION_ID) + 1;
  console.log(`  - 维度榜单 [${b.title}]: #${pos} (${b.items[0].provider.name})`);
}
for (const t of rawTopics) {
  const list = getTopicProviders(t.slug);
  const pos = list.findIndex((x) => x.provider.id === CHAMPION_ID) + 1;
  console.log(`  - 场景专题 [${t.slug}]: #${pos} (${list[0].provider.name})`);
}
console.log(`  - 1v1 对比首组 [${pairs[0].pairSlug}]: 左侧主位 #1 = ${pairs[0].left.provider.name}`);

console.log(`\n[2. 固定名次 + 确定性随机排序核对 (shuffle_seed=${siteConfig.shuffle_seed})]`);
console.log(`  - 第 1～3 名（固定）: ${evaluatedCatalog.slice(0, 3).map((x) => `#${x.effectiveRank} ${x.provider.name}(${x.provider.id})`).join(' -> ')}`);
console.log(`  - 第 4～6 名（确定性随机）: ${evaluatedCatalog.slice(3, 6).map((x) => `#${x.effectiveRank} ${x.provider.name}(${x.provider.id})`).join(' -> ')}`);
console.log(`  - 第 7～8 名（固定）: ${evaluatedCatalog.slice(6, 8).map((x) => `#${x.effectiveRank} ${x.provider.name}(${x.provider.id})`).join(' -> ')}`);
console.log(`  - 光年梯实际名次: #${gntItem.effectiveRank} (${gntItem.provider.name} · ${gntItem.tierName})`);
console.log(`  - 第 9 名起完整排序预览: ${evaluatedCatalog.slice(8).map((x) => `#${x.effectiveRank} ${x.provider.name}`).join(' -> ')}`);
console.log(`  - 六大榜单去重校验: ${boardFingerprints.size} / ${sixBoards.length} 互不重复`);

console.log('\n[3. 主要页面与详情页高权重 <title> 与 <h1> 对照]');
for (const r of ['/', '/ranking/', '/providers/', '/tier-list/', '/database/', '/compare/', '/compare/huanqiuti-vs-dalaoyun/', '/recommend/', '/recommend/iepl/', '/recommend/budget/', '/reviews/huanqiuti/', '/reviews/dalaoyun/', '/reviews/yunjixiexian/', '/reviews/jilian/', '/reviews/guangnianti/', '/guides/', '/clients/', '/issues/']) {
  const found = pageHeadings.find((p) => p.route === r);
  if (found) {
    console.log(`  ${found.route}`);
    console.log(`    <title>: ${found.title}`);
    console.log(`    <h1>:    ${found.h1}`);
  }
}

console.log('\n[4. 构建产物 dist/ 真实渲染推广 <a> 标签完整 HTML 抽查（6 条）]');
const targetSampleIds = ['huanqiuti', 'dalaoyun', 'yunjixiexian', 'shandianshu', 'jilian', 'guangnianti'];
let sampleIdx = 1;
for (const bid of targetSampleIds) {
  const b = rawProviders.find((x) => x.id === bid);
  if (!b) continue;
  const rec = sampledAffiliateAnchors.get(b.affiliate_url);
  if (rec) {
    console.log(`  ${sampleIdx}. [${b.name} @ ${rec.route}]`);
    console.log(`     ${rec.html}`);
    sampleIdx += 1;
  }
}

console.log('\n[5. 首批 12 篇 2027 高权重纯干货文章逐篇核查（/guides/ 核心 6 篇 + /clients/ 6 篇）]');
const firstTwelveSet = new Set([
  ...deepGuides.map((p) => `/guides/${p.slug}/`),
  ...clientManuals.map((c) => `/clients/${c.slug}/`),
]);
const firstTwelve = articleAuditRows.filter((r) => firstTwelveSet.has(r.route));
firstTwelve.forEach((row, idx) => {
  console.log(`  ${String(idx + 1).padStart(2, '0')}. 标题=${row.title}`);
  console.log(`      slug=${row.slug} | 路由=${row.route} | 年份=${row.updatedAt} | 正文纯汉字=${row.bodyHanzi} (全文=${row.allHanzi}) | ${row.leaks}`);
});
const firstTwelveInSitemap = firstTwelve.filter((r) => sitemapLocs.includes(`${expectedOrigin}${r.route}`)).length;
console.log(`  - 首批 12 篇收录进单一 /sitemap.xml: ${firstTwelveInSitemap} / ${firstTwelve.length} 篇`);

console.log('\n[6. 第 13～24 篇 2027 高权重纯干货文章逐篇核查（/guides/ 实战 6 篇 + /issues/ 6 篇）]');
const secondTwelve = articleAuditRows.filter((r) => !firstTwelveSet.has(r.route));
secondTwelve.forEach((row, idx) => {
  console.log(`  ${String(idx + 13).padStart(2, '0')}. 标题=${row.title}`);
  console.log(`      slug=${row.slug} | 路由=${row.route} | 年份=${row.updatedAt} | 正文纯汉字=${row.bodyHanzi} (全文=${row.allHanzi}) | ${row.leaks}`);
});
const allTwentyFourInSitemap = articleAuditRows.filter((r) => sitemapLocs.includes(`${expectedOrigin}${r.route}`)).length;
console.log(`\n  - 全站干货总篇数=${articleAuditRows.length} 篇 | 全站 24 篇收录进单一 /sitemap.xml=${allTwentyFourInSitemap} / ${articleAuditRows.length} 篇 | sitemap 文件数=${sitemapXmlFiles.length} (${sitemapXmlFiles[0]})`);
console.log(`  - 全站 24 篇汇总违规检索: 品牌=${artBrandLeaks}, 价格=${artPriceLeaks}, 流量=${artTrafficLeaks}, 优惠码=${artPromoLeaks}, ${FORBIDDEN_YEAR}=${artLegacyYearLeaks}, 台账词=${artLedgerLeaks}`);
