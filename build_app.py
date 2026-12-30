#!/usr/bin/env python3
"""Builds the installable app into docs/: the page from build.py plus manifest, icons and offline worker. Run build.py first."""
import hashlib, json, pathlib, subprocess
here = pathlib.Path(__file__).parent; out = here / 'docs'; out.mkdir(exist_ok=True)
page = (here / 'dist/index.html').read_text()
head = '<meta name="robots" content="noindex,nofollow">\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="theme-color" content="#1b1d20">\n<link rel="apple-touch-icon" href="icon-192.png">\n</head>'
assert page.count('</head>') == 1 and page.count('</body>') == 1
page = page.replace('</head>', head).replace('</body>', "<script>if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js'); navigator.storage?.persist?.();</script>\n</body>")
(out / 'index.html').write_text(page)
(out / 'engine.js').write_text((here / 'dist/engine.js').read_text())
(out / 'manifest.webmanifest').write_text(json.dumps({
    'id': './', 'name': 'PehDJ', 'short_name': 'PehDJ', 'description': 'DJ & Karaoke', 'start_url': './', 'scope': './', 'display': 'standalone',
    'background_color': '#1b1d20', 'theme_color': '#1b1d20', 'categories': ['music'],
    'icons': [{'src': 'icon-192.png', 'sizes': '192x192', 'type': 'image/png'}, {'src': 'icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
              {'src': 'icon-mask.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]}, indent=1))
(out / '.nojekyll').write_text('')
subprocess.run(['node', str(here / 'tools/icons.js'), str(out)], check=True)
h = hashlib.sha256(b''.join((out / f).read_bytes() for f in ['index.html', 'engine.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-mask.png'])).hexdigest()[:12]
(out / 'sw.js').write_text((here / 'app_sw.js').read_text().replace('@HASH@', h))
print('app', h)
