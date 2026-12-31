"""Régénère docs/assets/eliora.mp4. Le site doit tourner sur :8080.
   uv run --with numpy --with playwright --with imageio-ffmpeg tools/video/build.py"""
import json, pathlib, shutil, subprocess, sys, tempfile, urllib.request
from render import render
here=pathlib.Path(__file__).parent; root=here.parent.parent
FPS,DUR=25,68
work=pathlib.Path(tempfile.mkdtemp())
shutil.copy(root/'docs/assets/logo.svg',work/'logo.svg')
products=json.loads((root/'docs/products.json').read_text())
for i,p in enumerate(products):
    (work/f'p{i}.jpg').write_bytes(urllib.request.urlopen(p['image_url'].replace('w=900','w=1400'),timeout=30).read())
    p['price']=f"{p['price_xof']:,}".replace(',',' ')+' FCFA'
subprocess.run([sys.executable,here/'shots.py',work],check=True)
subprocess.run([sys.executable,here/'music.py',work/'music.wav'],check=True)
(work/'scene.html').write_text((here/'scene.html').read_text().replace('<div id="root"></div>',
    f'<div id="root"></div><script>window.ASSETS={json.dumps({"products":products})}</script>'))
render((work/'scene.html'),DUR,root/'docs/assets/eliora.mp4',work/'music.wav',root/'docs/assets/eliora-poster.jpg',4)
shutil.rmtree(work)
