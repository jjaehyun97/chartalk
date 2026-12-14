import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type()==='warning') errors.push(m.type()+': '+m.text()); });
page.on('pageerror', e => errors.push('pageerror ' + e.message));
// host page served from a real-ish url
await page.route('https://host.example/**', r => r.fulfill({ contentType: 'text/html', body: '<html><body style="margin:0"><h1 id=host>HOST PAGE</h1><iframe id=f sandbox="allow-scripts" style="width:390px;height:800px"></iframe></body></html>' }));
await page.goto('https://host.example/artifact');
await page.$eval('#f', (f, h) => { f.srcdoc = h; }, html);
await page.waitForTimeout(1500);
const frame = page.frames().find(f => f !== page.mainFrame());
console.log('frame url', frame.url());
console.log('cards', await frame.locator('[data-testid="char-card"]').count());
console.log('persistent', await frame.evaluate(() => window.CT.storage.persistent));
console.log('hash', await frame.evaluate(() => location.href));
// click a card (anchor href="#/char/..")
await frame.locator('[data-testid="char-card"]').first().click();
await page.waitForTimeout(1200);
const fr2 = page.frames().find(f => f !== page.mainFrame());
console.log('after card click frame url', fr2.url());
console.log('has start-chat', await fr2.locator('[data-testid="start-chat"]').count().catch(e=>'ERR '+e.message));
console.log('host h1 inside frame?', await fr2.locator('#host').count().catch(e=>'ERR'));
// tab click
const fr3 = page.frames().find(f => f !== page.mainFrame());
try {
  await fr3.locator('[data-testid="tab-me"]').click({ timeout: 3000 });
  await page.waitForTimeout(800);
  const fr4 = page.frames().find(f => f !== page.mainFrame());
  console.log('after tab-me url', fr4.url(), 'persona', await fr4.locator('[data-testid="persona-name"]').count());
} catch (e) { console.log('tab click err', e.message.split('\n')[0]); }
console.log(errors.join('\n'));
await browser.close();
