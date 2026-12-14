// CharTalk build: inline src/* into a single dist/index.html (no dependencies)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = (f) => readFileSync(join(root, 'src', f), 'utf8');

const html = src('index.html');
const css = src('styles.css');
const engine = src('engine.js');
const app = src('app.js');

// Prevent premature closing of inline <script>/<style> blocks.
const safeJs = (s) => s.replace(/<\/script/gi, () => '<\\/script').replace(/<!--/g, () => '<\\!--');
const safeCss = (s) => s.replace(/<\/style/gi, () => '<\\/style');

if (!html.includes('<!-- @CSS -->') || !html.includes('<!-- @JS -->')) {
  console.error('build: placeholders <!-- @CSS --> / <!-- @JS --> missing in src/index.html');
  process.exit(1);
}

const styleTag = '<style>\n' + safeCss(css) + '\n</style>';
const scriptTag = '<script>\n' + safeJs(engine + '\n' + app) + '\n</script>';

// Functional replacers avoid '$&', '$1' etc. special patterns in the inlined code.
const out = html
  .replace('<!-- @CSS -->', () => styleTag)
  .replace('<!-- @JS -->', () => scriptTag);

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'index.html'), out, 'utf8');
console.log('build: dist/index.html written (' + Buffer.byteLength(out) + ' bytes)');
