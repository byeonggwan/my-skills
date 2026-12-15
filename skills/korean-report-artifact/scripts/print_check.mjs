#!/usr/bin/env node
// 보고서 HTML을 브라우저 인쇄와 같은 방식으로 A4 PDF로 만들고, 쪽마다 미리보기 그림과 채움 정도를 낸다.
// 사용: node print_check.mjs <report.html> [--out=<폴더>]
//   PLAYWRIGHT_CORE=<playwright-core 모듈 경로>  (없으면 require로 찾음)
//   CHROME_PATH=<chromium 실행 파일>             (없으면 playwright 기본 브라우저)
//   PDFJS_DIST=<pdfjs-dist 폴더>                 (없으면 require로 찾음. 없으면 미리보기 그림 없이 PDF와 쪽수만)
// 결과: <폴더>/<이름>.pdf, <폴더>/<이름>-preview/page-N.png. 쪽마다 채움 비율, 첫 줄, 끝 줄을 표준 출력에 쓴다.
// 400px과 720px 화면에서 가로 넘침, 본문 글꼴이 Pretendard로 읽혔는지도 본다. 문제가 있으면 종료 코드 1.
// 보고서 폴더를 127.0.0.1의 임시 포트로 띄워 읽으므로 fonts/가 보고서 옆에 있어야 한다.
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
if (!file) { console.error('사용: node print_check.mjs <report.html> [--out=<폴더>]'); process.exit(2); }
const opt = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => a.replace(/^--/, '').split('=')));
const abs = path.resolve(file);
const root = path.dirname(abs);
const name = path.basename(abs, path.extname(abs));
const out = path.resolve(opt.out || root);
fs.mkdirSync(out, { recursive: true });

let pw;
for (const m of [process.env.PLAYWRIGHT_CORE, 'playwright-core', 'playwright'].filter(Boolean)) { try { pw = require(m); break; } catch {} }
if (!pw) { console.error('playwright-core를 찾지 못했다. PLAYWRIGHT_CORE에 모듈 경로를 준다'); process.exit(2); }
let pdfjsDir = process.env.PDFJS_DIST;
if (!pdfjsDir) { try { pdfjsDir = path.dirname(require.resolve('pdfjs-dist/package.json')); } catch {} }

const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const virtual = new Map();
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let body = virtual.get(url);
  if (body === undefined) {
    const p = path.join(root, url);
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    body = fs.readFileSync(p);
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(url)] || 'application/octet-stream' });
  res.end(body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let bad = 0;

// 1. 화면 폭 검사와 글꼴
for (const w of [400, 720]) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 } });
  page.on('pageerror', e => { bad++; console.log(`[${w}px] 스크립트 오류: ${e.message}`); });
  await page.goto(`${base}/${path.basename(abs)}`);
  await page.evaluate(() => document.fonts.ready);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 0) { bad++; console.log(`[${w}px] 가로 넘침 ${over}px`); }
  if (w === 400) {
    const font = await page.evaluate(() => [...document.fonts].map(f => `${f.family}:${f.status}`).join(', ') || '없음');
    const ok = /Pretendard Variable"?:loaded/.test(font);
    if (!ok) bad++;
    console.log(`글꼴: ${ok ? 'Pretendard Variable 읽음' : 'Pretendard Variable을 읽지 못함. 보고서 옆 fonts/를 확인'} (${font})`);
  }
  await page.close();
}

// 2. 인쇄 PDF
const page = await browser.newPage();
await page.goto(`${base}/${path.basename(abs)}`);
await page.evaluate(() => document.fonts.ready);
const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
const pdfPath = path.join(out, `${name}.pdf`);
fs.writeFileSync(pdfPath, pdf);
const pageCount = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
console.log(`PDF: ${pdfPath} (${pageCount}쪽)`);
await page.close();

// 3. 쪽 미리보기와 채움 정도
if (!pdfjsDir) {
  console.log('pdfjs-dist를 찾지 못해 미리보기 그림을 만들지 않았다. PDFJS_DIST에 폴더를 준다');
} else {
  const build = fs.existsSync(path.join(pdfjsDir, 'legacy/build/pdf.min.mjs')) ? 'legacy/build' : 'build';
  virtual.set('/__check/pdf.min.mjs', fs.readFileSync(path.join(pdfjsDir, build, 'pdf.min.mjs')));
  virtual.set('/__check/pdf.worker.min.mjs', fs.readFileSync(path.join(pdfjsDir, build, 'pdf.worker.min.mjs')));
  virtual.set('/__check/report.pdf', pdf);
  virtual.set('/__check/view.html', `<!DOCTYPE html><meta charset="utf-8"><body style="margin:0;background:#888">
<script type="module">
import * as pdfjs from './pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';
const mm = 72 / 25.4, TOP = 15 * mm, BOTTOM = 18 * mm;
const doc = await pdfjs.getDocument('./report.pdf').promise;
const info = [];
for (let i = 1; i <= doc.numPages; i++) {
  const p = await doc.getPage(i);
  const vp = p.getViewport({ scale: 1.4 });
  const c = document.createElement('canvas');
  c.id = 'p' + i; c.width = vp.width; c.height = vp.height; c.style.display = 'block'; c.style.marginBottom = '8px';
  document.body.append(c);
  await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  const h = p.view[3];
  // 아래 여백의 쪽 번호는 뺀다.
  const items = (await p.getTextContent()).items.filter(t => t.str.trim() && t.transform[5] > BOTTOM * 0.8);
  const rows = new Map();
  for (const t of items) { const y = Math.round(t.transform[5]); if (!rows.has(y)) rows.set(y, []); rows.get(y).push(t); }
  const lines = new Map();
  for (const [y, ts] of rows) {
    ts.sort((a, b) => a.transform[4] - b.transform[4]);
    let s = '', end = null;
    for (const t of ts) { if (end !== null && t.transform[4] - end > 1.5) s += ' '; s += t.str; end = t.transform[4] + t.width; }
    lines.set(y, s.replace(/\\s+/g, ' '));
  }
  const ys = [...lines.keys()].sort((a, b) => b - a);
  const low = ys.length ? ys[ys.length - 1] : h - TOP;
  info.push({ n: i, fill: Math.round(100 * (h - TOP - low) / (h - TOP - BOTTOM)),
    first: ys.length ? lines.get(ys[0]).trim() : '', last: ys.length ? lines.get(low).trim() : '' });
}
window.__info = info;
</script>`);
  const view = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
  await view.goto(`${base}/__check/view.html`);
  await view.waitForFunction(() => window.__info, null, { timeout: 60000 });
  const info = await view.evaluate(() => window.__info);
  const dir = path.join(out, `${name}-preview`);
  fs.mkdirSync(dir, { recursive: true });
  for (const p of info) {
    await view.locator(`#p${p.n}`).screenshot({ path: path.join(dir, `page-${p.n}.png`) });
    const cut = s => (s.length > 40 ? s.slice(0, 40) + '…' : s);
    console.log(`${p.n}쪽: 채움 ${p.fill}% | 첫 줄 "${cut(p.first)}" | 끝 줄 "${cut(p.last)}"`);
  }
  console.log(`미리보기: ${dir}/page-N.png`);
}

await browser.close();
server.close();
process.exit(bad ? 1 : 0);
