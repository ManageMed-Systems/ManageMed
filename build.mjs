import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
const landing = read('worker/landing.html');
const dashboard = read('worker/dashboard.html')
  .replace('<span class="muted">本机试用</span>', '<a href="/">项目首页</a><a href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a>')
  .replace('<div class="side-foot">ManageMed Systems</div>', '<div class="account-links"><a href="/">项目首页</a> · <a href="/signout-with-chatgpt?return_to=%2F" target="_top">退出登录</a></div><div class="side-foot">ManageMed Systems</div>')
  .replace('</style>', '.account-links{font-size:.875rem;padding:12px;color:inherit}@media(min-width:761px){.account-links{display:none}}</style>')
  .replace("const key = 'managemed-v1';", "const key = '__STORAGE_KEY__';");
mkdirSync('dist/server', {recursive:true});
writeFileSync('dist/server/index.js', [
  'const landing = '+JSON.stringify(landing)+';',
  'const dashboard = '+JSON.stringify(dashboard)+';',
  read('worker/routes.mjs')
].join('\n'));
