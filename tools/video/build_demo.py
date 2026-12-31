"""Régénère la bande d'annonce (docs/assets/bande.mp4) et la démonstration (docs/assets/demo.mp4).
   uv run --with numpy --with playwright --with imageio-ffmpeg tools/video/build_demo.py"""
import json, pathlib, shutil, subprocess, sys, tempfile, time, os, urllib.request
from render import render
here=pathlib.Path(__file__).parent.resolve(); root=here.parent.parent
work=pathlib.Path(tempfile.mkdtemp())
shutil.copy(root/'docs/assets/logo.svg',work/'logo.svg')
products=json.loads((root/'docs/products.json').read_text())
for i,p in enumerate(products):
    (work/f'p{i}.jpg').write_bytes(urllib.request.urlopen(p['image_url'].replace('w=900','w=1400'),timeout=30).read())
    p['price']=f"{p['price_xof']:,}".replace(',',' ')+' FCFA'
def page(name):
    f=work/f'{name}.html'; f.write_text((here/f'{name}.html').read_text().replace('<div id="root"></div>',
        f'<div id="root"></div><script>window.ASSETS={json.dumps({"products":products})}</script>')); return f
render(page('bande'),15,root/'docs/assets/bande.mp4',None,root/'docs/assets/bande-poster.jpg',2)
# Serveur jetable, avec des données d'essai, pour capturer le parcours.
env={k:v for k,v in os.environ.items() if not k.startswith(('GMAIL_','RAILWAY_'))}
server=subprocess.Popen(['node','server.js'],cwd=root,env={**env,'PORT':'8090','DATA_DIR':str(work/'data'),'SETUP_CODE':'code-essai'})
try:
    time.sleep(3); subprocess.run([sys.executable,here/'parcours.py',work],check=True)
finally: server.terminate()
subprocess.run([sys.executable,here/'music.py',work/'music.wav','46'],check=True)
render(page('demo'),46,root/'docs/assets/demo.mp4',work/'music.wav',root/'docs/assets/demo-poster.jpg',8)
shutil.rmtree(work)
