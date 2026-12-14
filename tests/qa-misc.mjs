import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
const URL_BASE = pathToFileURL(new URL('../dist/index.html', import.meta.url).pathname).href;
const tid = id => `[data-testid="${id}"]`;
mkdirSync('/root/workspace/chartalk/tests/.tmp', { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('pageerror ' + e.message));
await page.goto(URL_BASE + '#/home');
await page.evaluate(() => CT.offline.setSpeed(0));
// hash nonexistent
for (const h of ['#/char/nope', '#/chat/nope', '#/edit/nope', '#/edit/seed-seoha', '#/zzz/1', '#/char/%E0%A4%A']) {
  await page.evaluate(h => location.hash = h, h); await page.waitForTimeout(200);
  console.log(h, '=>', (await page.locator('#view').innerText()).slice(0, 40).replace(/\n/g,' | '));
}
// a11y: buttons/inputs w/o accessible names across pages
async function a11y(where) {
  const bad = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('button, a[href], input:not([type=hidden]), textarea, select').forEach(el => {
      if (el.hidden || el.closest('[hidden]')) return;
      const name = (el.getAttribute('aria-label') || el.innerText || el.title || '').trim();
      let lbl = el.labels && el.labels.length ? [...el.labels].map(l => l.innerText).join('').trim() : '';
      if (!name && !lbl && !el.getAttribute('aria-labelledby')) out.push(el.outerHTML.slice(0, 110));
      else if (!lbl && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') && !el.getAttribute('aria-label')) out.push('placeholder-only: ' + el.outerHTML.slice(0, 110));
    });
    return out;
  });
  console.log('A11Y', where, bad.length, bad.slice(0, 6));
}
for (const h of ['#/home', '#/char/seed-seoha', '#/create', '#/me', '#/chats']) { await page.evaluate(h => location.hash = h, h); await page.waitForTimeout(200); await a11y(h); }
await page.evaluate(() => location.hash = '#/char/seed-seoha'); await page.waitForTimeout(200);
await page.click(tid('start-chat')); await page.waitForSelector(tid('chat-input'));
await a11y('chat');
await page.click(tid('chat-menu')); await page.click(tid('memory-btn')); await page.waitForTimeout(300); await a11y('memory modal');
await page.keyboard.press('Escape');
// long input / emoji
await page.waitForTimeout(300);
const long = 'ㅋ'.repeat(10) + 'a'.repeat(3990);
await page.fill(tid('chat-input'), long); await page.click(tid('send-btn'));
await page.waitForSelector('#stream-bubble', { state: 'detached' }); await page.waitForTimeout(300);
for (const w of [320, 375, 768, 1280]) {
  await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(200);
  const r = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.getElementById('chat-scroll').scrollWidth, document.getElementById('chat-scroll').clientWidth]);
  console.log('chat long w', w, r);
}
await page.setViewportSize({ width: 375, height: 812 });
// whitespace-only / emoji
await page.fill(tid('chat-input'), '   \n  '); await page.click(tid('send-btn'));
console.log('user msgs after blank', await page.locator(tid('msg-user')).count());
await page.fill(tid('chat-input'), '😀😀🔥 👩‍👩‍👧'); await page.click(tid('send-btn'));
await page.waitForSelector('#stream-bubble', { state: 'detached' });
console.log('emoji reply', (await page.locator(tid('msg-assistant')).last().innerText()).slice(0, 120));
// IME composing Enter
await page.fill(tid('chat-input'), '한글');
const before = await page.locator(tid('msg-user')).count();
await page.$eval(tid('chat-input'), el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
await page.waitForTimeout(200);
console.log('IME enter sent?', (await page.locator(tid('msg-user')).count()) !== before);
// layouts: each page at 320/768/1280
for (const w of [320, 768, 1280]) {
  await page.setViewportSize({ width: w, height: 800 });
  for (const h of ['#/home', '#/char/seed-karden', '#/create', '#/me', '#/chats']) {
    await page.evaluate(h => location.hash = h, h); await page.waitForTimeout(250);
    const r = await page.evaluate(() => { const els = [document.documentElement, document.body, document.getElementById('view')]; return els.map(e => e.scrollWidth - e.clientWidth); });
    const wide = await page.evaluate(() => [...document.querySelectorAll('#view *')].filter(e => { const b = e.getBoundingClientRect(); const app = document.getElementById('app').getBoundingClientRect(); return b.width > 0 && (b.right > app.right + 1) && getComputedStyle(e).position !== 'fixed' && !e.closest('.banner-track, .chips'); }).slice(0,3).map(e => e.className + ' ' + Math.round(e.getBoundingClientRect().right)));
    if (r.some(x => x > 0) || wide.length) console.log('LAYOUT', w, h, r, wide);
  }
  await page.screenshot({ path: `/root/workspace/chartalk/tests/.tmp/qa-me-${w}.png` });
}
console.log('errors', errors);
await browser.close();
