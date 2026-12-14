import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const URL_BASE = pathToFileURL(new URL('../dist/index.html', import.meta.url).pathname).href;
const tid = id => `[data-testid="${id}"]`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('pageerror ' + e.message));
await page.goto(URL_BASE + '#/char/seed-dohyun');
await page.click(tid('start-chat'));
await page.waitForSelector(tid('chat-input'));
const done = async () => { await page.waitForSelector(tid('send-btn'), { state: 'visible' }); await page.waitForSelector('#stream-bubble', { state: 'detached' }); };
// turn 1 normal
await page.fill(tid('chat-input'), '안녕'); await page.click(tid('send-btn')); await done();
// turn 2: stop during typing pause
await page.fill(tid('chat-input'), '오늘 뭐 했어?'); await page.click(tid('send-btn'));
await page.click(tid('stop-btn'));
await done();
const st = await page.evaluate(() => { const id = location.hash.split('/')[2]; const c = CT.store.getChat(id); return c.messages.map(m => m.role); });
console.log('roles after stop', st);
console.log('user msgs', await page.locator(tid('msg-user')).count(), 'ai msgs', await page.locator(tid('msg-assistant')).count());
console.log('regen visible', await page.locator(tid('regen-btn')).count());
console.log('retry visible', await page.locator('[data-act="retry"]').count());
if (await page.locator(tid('regen-btn')).count()) {
  await page.click(tid('regen-btn'));
  await page.waitForTimeout(1500);
  console.log('after regen click: errors shown', await page.locator('.msg-error').allTextContents(), 'toasts', await page.locator(tid('toast')).allTextContents());
}
// rapid double send via Enter + click
await page.fill(tid('chat-input'), '빠른 연타');
await page.press(tid('chat-input'), 'Enter');
await page.click(tid('stop-btn')).catch(()=>{});
await page.fill(tid('chat-input'), '두번째');
await page.press(tid('chat-input'), 'Enter');
await page.waitForTimeout(100);
console.log('input after blocked send', await page.inputValue(tid('chat-input')));
await done();
console.log('roles end', await page.evaluate(() => { const id = location.hash.split('/')[2]; return CT.store.getChat(id).messages.map(m => m.role + ':' + m.variants[m.sel].slice(0,15)); }));
console.log('errors', errors);
await browser.close();
