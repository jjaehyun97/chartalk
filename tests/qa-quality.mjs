import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const URL_BASE = pathToFileURL(new URL('../dist/index.html', import.meta.url).pathname).href;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(URL_BASE + '#/home');
await page.evaluate(() => CT.offline.setSpeed(0));
const turns = ['안녕! 나 왔어', '오늘 회사에서 너무 힘들었어 ㅠㅠ', '너는 요즘 뭐 하면서 지내?', '*조용히 옆에 앉는다*', '고마워, 너 진짜 다정하다', '이제 가봐야겠다. 잘 있어'];
for (const id of ['seed-dohyun', 'seed-cheese', 'seed-noeul']) {
  const log = await page.evaluate(async ({ id, turns }) => {
    const chat = CT.store.createChat(id);
    const out = ['AI0: ' + CT.store.getChat(chat.id).messages[0].variants[0].replace(/\n/g,' / ')];
    for (const t of turns) {
      CT.chat.sendUser(chat.id, t);
      const r = await CT.chat.generate(chat.id, {});
      out.push('U: ' + t); out.push('AI: ' + r.text.replace(/\n/g, ' / '));
    }
    return out;
  }, { id, turns });
  console.log('==== ' + id); console.log(log.join('\n'));
}
// custom character
const log2 = await page.evaluate(async (turns) => {
  const c = CT.store.saveCharacter({ name: '미르', tagline: 't', greeting: '"어서 와."', personality: '장난기 많고 반말을 쓴다. 문장 끝에 "~지롱"을 붙인다.' });
  const chat = CT.store.createChat(c.id);
  const out = [];
  for (const t of turns) { CT.chat.sendUser(chat.id, t); const r = await CT.chat.generate(chat.id, {}); out.push('U: ' + t); out.push('AI: ' + r.text.replace(/\n/g, ' / ')); }
  return out;
}, turns);
console.log('==== custom'); console.log(log2.join('\n'));
await browser.close();
