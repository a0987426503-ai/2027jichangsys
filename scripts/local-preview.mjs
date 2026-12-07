import { exec, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function ensureDistReady() {
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) return;
  console.log('[preview] 未检测到 dist/index.html，正在执行静态构建...');
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmBin, ['run', 'build'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  if (res.status !== 0 || !fs.existsSync(indexHtml)) {
    console.error('[preview] 构建失败，无法启动本地预览服务。');
    process.exit(res.status ?? 1);
  }
}

function resolveFileTarget(reqUrl) {
  let cleanPath = '/';
  try {
    cleanPath = decodeURIComponent((reqUrl || '/').split('?')[0].split('#')[0]);
  } catch {
    cleanPath = '/';
  }
  const safeRel = path.posix.normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const trimmed = safeRel.replace(/^\/+/, '');
  const directPath = path.join(DIST_DIR, trimmed);
  if (trimmed && fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
    return directPath;
  }
  const indexTarget = path.join(DIST_DIR, trimmed, 'index.html');
  if (fs.existsSync(indexTarget) && fs.statSync(indexTarget).isFile()) {
    return indexTarget;
  }
  return null;
}

function createStaticServer() {
  return http.createServer((req, res) => {
    const filePath = resolveFileTarget(req.url);
    if (!filePath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
}

function startWithPortFallback(startPort, maxAttempts = 40) {
  return new Promise((resolve, reject) => {
    let attempt = 0;

    function tryPort(port) {
      const server = createStaticServer();
      server.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE' && attempt < maxAttempts) {
          attempt += 1;
          const nextPort = port + 1;
          console.log(`[preview] 端口 ${port} 已被占用，自动切换至端口 ${nextPort}...`);
          tryPort(nextPort);
          return;
        }
        if (err && err.code === 'EADDRINUSE') {
          tryPort(0);
          return;
        }
        reject(err);
      });

      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve({ server, port: actualPort });
      });
    }

    tryPort(startPort);
  });
}

ensureDistReady();

const initialPort = Number(process.env.PORT || 4321);
const shouldOpen = process.argv.includes('--open');

startWithPortFallback(initialPort)
  .then(({ port }) => {
    const url = `http://localhost:${port}/`;
    console.log(`[preview] 2027机场实验室 本地预览服务已就绪: ${url}`);
    console.log('[preview] 按 Ctrl+C 可随时停止本地预览服务。');
    if (shouldOpen) {
      if (process.platform === 'win32') exec(`start "" "${url}"`);
      else if (process.platform === 'darwin') exec(`open "${url}"`);
      else exec(`xdg-open "${url}"`);
    }
  })
  .catch((err) => {
    console.error('[preview] 启动失败:', err?.message || err);
    process.exit(1);
  });
