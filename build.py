#!/usr/bin/env python3
"""Puts all source files into one HTML file: dist/pehdj.html works offline, dist/index.html is the web page."""
import pathlib
here = pathlib.Path(__file__).parent; src = here / 'src'; dist = here / 'dist'; dist.mkdir(exist_ok=True)
r = lambda n: (src / n).read_text()
tag = lambda n, i='': f'<script{i}>\n{r(n)}</script>\n'
js = tag('engine.js', ' id="src-engine"') + tag('worker.js', ' id="src-worker"') + ''.join(tag(n) for n in ['i18n.js', 'formats.js', 'audio.js', 'deck.js', 'library.js', 'app.js'])
page = r('index.src.html').replace('<!--STYLE-->', '<style>\n' + r('style.css') + '</style>').replace('<!--SCRIPTS-->', js)
(dist / 'index.html').write_text(page)
(dist / 'pehdj.html').write_text(page)
(dist / 'engine.js').write_text(r('engine.js'))
print(len(page) // 1024, 'KB')
