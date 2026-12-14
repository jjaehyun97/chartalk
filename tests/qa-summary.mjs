import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const URL_BASE = pathToFileURL(new URL('../dist/index.html', import.meta.url).pathname).href;
const tid = id => `[data-testid="${id}"]`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL_BASE + '#/home');
const id = await page.evaluate(async () => {
  CT.offline.setSpeed(0);
  const chat = CT.store.createChat('seed-bom');
  const lines = ['배고파', '김치볶음밥 맛있다', '내일 시험이야 ㅠ', '*숟가락을 든다*', '고양이 키워?', '비 온다'];
  for (let i = 0; i < 22; i++) { CT.chat.sendUser(chat.id, lines[i % lines.length] + ' ' + i); await CT.chat.generate(chat.id, {}); }
  return chat.id;
});
const c = await page.evaluate(id => CT.store.getChat(id), id);
console.log('len', c.messages.length, 'summarizedUpTo', c.summarizedUpTo);
console.log('summary:\n' + c.summary);
const sys = await page.evaluate(id => { const c = CT.store.getChat(id); return CT.prompt.buildSystem(CT.store.getCharacter(c.charId), CT.store.getSettings(), c); }, id);
console.log('system has summary', sys.includes('요약'));
await page.goto(URL_BASE + '#/chat/' + id);
await page.waitForSelector(tid('msg-assistant'));
console.log('sys-note', await page.locator('.sys-note').count(), 'rendered msgs', await page.locator('.msg').count());
// rewind into the summarized range
const r = await page.evaluate(id => { const c = CT.store.getChat(id); CT.chat.rewindFrom(id, c.messages[30].id); const d = CT.store.getChat(id); return [d.messages.length, d.summarizedUpTo, d.summary.length]; }, id);
console.log('after rewind to 30', r);
console.log(errors);
await browser.close();
