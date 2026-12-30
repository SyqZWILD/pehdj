// draws the app icons from the logo
const { chromium } = require('playwright'), out = process.argv[2];
const P = '<path d="M9.500 6v21" stroke="#2f9dff" stroke-width="4.500" fill="none"/><circle cx="17" cy="13" r="6.700" fill="none" stroke="#2f9dff" stroke-width="3.600"/><circle cx="17" cy="13" r="2.300" fill="#ff4638"/>';
const svg = (n, bg, k) => `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 32 32">${bg}<g transform="translate(${16 - 15.500 * k} ${16 - 16 * k}) scale(${k})">${P}</g></svg>`;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 512, height: 512 } });
  for (const [f, n, bg, k] of [['icon-192.png', 192, '<rect x="1" y="1" width="30" height="30" rx="7" fill="#17191b"/>', .9], ['icon-512.png', 512, '<rect x="1" y="1" width="30" height="30" rx="7" fill="#17191b"/>', .9], ['icon-mask.png', 512, '<rect width="32" height="32" fill="#17191b"/>', .68]]) {
    await p.setContent(`<style>body{margin:0}svg{display:block}</style>${svg(n, bg, k)}`); await p.screenshot({ path: `${out}/${f}`, clip: { x: 0, y: 0, width: n, height: n }, omitBackground: true });
  }
  await b.close();
})();
