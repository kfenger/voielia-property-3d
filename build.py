#!/usr/bin/env python3
"""Build dist/app-<hash>.js from src/ and point index.html at it.

A new file name per build means no browser (iOS Safari especially) can keep running an old
cached script after an update. The short hash is also shown in the page footer."""
import hashlib, pathlib, re, subprocess
root = pathlib.Path(__file__).parent
subprocess.run(['npx', 'esbuild', 'src/app.js', '--bundle', '--format=esm', '--minify', '--target=es2022',
                '--outfile=dist/build.js', '--log-level=warning'], cwd=root, check=True)
code = (root / 'dist/build.js').read_bytes()
h = hashlib.sha256(code).hexdigest()[:8]
for f in (root / 'dist').glob('app*.js'): f.unlink()
(root / 'dist/build.js').rename(root / f'dist/app-{h}.js')
html = (root / 'index.html').read_text()
html = re.sub(r'dist/app[^"]*\.js', f'dist/app-{h}.js', html)
html = re.sub(r'(<div id="build"[^>]*>)[^<]*(</div>)', lambda m: f'{m.group(1)}v2 · {h}{m.group(2)}', html)
(root / 'index.html').write_text(html)
print('built dist/app-%s.js' % h)
