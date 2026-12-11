#!/usr/bin/env node
// 발행 전 화면 캡처: 넓은 화면(1440)·채팅 옆(720)·휴대폰(400)·다크 모드(1440) 네 장과 오류 검사.
// 사용: node capture.mjs <미리보기 URL> <출력 접두어(홈 아래 경로)> [--hash=<id>] [--time=<ISO>] [--wide=<px>]
//   --wide: 넓은 화면·다크 폭(기본 1440). 사용자 화면 폭을 알면 그 값으로
//   PLAYWRIGHT_CORE=<playwright-core 또는 playwright 모듈 경로>  (없으면 require로 찾음)
//   CHROME_PATH=<chromium 실행 파일>  (없으면 playwright 기본 브라우저)
// 결과: <접두어>-wide.png, -mid.png, -mobile.png, -dark.png. pageerror와 가로 넘침을 표준 출력에 적고, 있으면 종료 코드 1.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const [url, out, ...rest] = process.argv.slice(2);
if (!url || !out) { console.error('사용: node capture.mjs <URL> <출력 접두어> [--hash=id] [--time=ISO]'); process.exit(2); }
const opt = Object.fromEntries(rest.map(a => a.replace(/^--/, '').split('=')));
let pw;
for (const m of [process.env.PLAYWRIGHT_CORE, 'playwright-core', 'playwright'].filter(Boolean)) { try { pw = require(m); break; } catch {} }
if (!pw) { console.error('playwright-core를 찾지 못했습니다. PLAYWRIGHT_CORE에 모듈 경로를 주세요'); process.exit(2); }
const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const W = Number(opt.wide) || 1440;
const shots = [['wide', W, 1000, 'light', false], ['mid', 720, 900, 'light', true], ['mobile', 400, 860, 'light', true], ['dark', W, 1000, 'dark', false]];
let bad = 0;
for (const [name, w, h, scheme, full] of shots) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme });
  const page = await ctx.newPage();
  if (opt.time && page.clock) await page.clock.setFixedTime(new Date(opt.time));
  page.on('pageerror', e => { bad++; console.log(`[${name}] 스크립트 오류: ${e.message}`); });
  await page.goto(url + (opt.hash ? '#' + opt.hash : ''));
  await page.waitForTimeout(800);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 0) { bad++; console.log(`[${name}] 가로 넘침 ${over}px`); }
  await page.screenshot({ path: `${out}-${name}.png`, fullPage: full });
  await ctx.close();
}
await browser.close();
console.log(bad ? `문제 ${bad}건` : '오류 0, 가로 넘침 0');
process.exit(bad ? 1 : 0);
