import { cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { contentSecurityPolicy } from '../src/security.js';

const [backend, destination = 'dist-pages'] = process.argv.slice(2);
if (!backend) throw new Error('Pass the deployed HTTPS Worker URL.');
const url = new URL(backend);
if (url.protocol !== 'https:' || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) throw new Error('Use the HTTPS Worker origin.');
const output = resolve(destination);
if (output === resolve('public') || output === resolve('.')) throw new Error('Use a separate output folder.');
await cp('public', output, { recursive: true });
const index = resolve(output, 'index.html');
const html = await readFile(index, 'utf8');
await writeFile(index, html.replace('<base href="/">',
  `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(url.origin)}">\n<base href="./">`)
  .replace('<meta name="poker-api" content="">', `<meta name="poker-api" content="${url.origin}">`));
await writeFile(resolve(output, '.nojekyll'), '');
