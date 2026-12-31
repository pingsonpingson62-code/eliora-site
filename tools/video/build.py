"""Régénère docs/assets/eliora.mp4. Le site doit tourner sur :8080.
   uv run --with numpy --with playwright --with imageio-ffmpeg tools/video/build.py"""
import json, pathlib, shutil, subprocess, sys, tempfile, urllib.request
import imageio_ffmpeg
from playwright.sync_api import sync_playwright
here=pathlib.Path(__file__).parent; root=here.parent.parent
FPS,DUR=25,68
work=pathlib.Path(tempfile.mkdtemp())
products=json.loads((root/'docs/products.json').read_text())
for i,p in enumerate(products):
    (work/f'p{i}.jpg').write_bytes(urllib.request.urlopen(p['image_url'].replace('w=900','w=1400'),timeout=30).read())
    p['price']=f"{p['price_xof']:,}".replace(',',' ')+' FCFA'
subprocess.run([sys.executable,here/'shots.py',work],check=True)
subprocess.run([sys.executable,here/'music.py',work/'music.wav'],check=True)
(work/'scene.html').write_text((here/'scene.html').read_text().replace('<div id="root"></div>',
    f'<div id="root"></div><script>window.ASSETS={json.dumps({"products":products})}</script>'))
ff=imageio_ffmpeg.get_ffmpeg_exe()
out=root/'docs/assets/eliora.mp4'
enc=subprocess.Popen([ff,'-y','-loglevel','error','-f','image2pipe','-framerate',str(FPS),'-i','-','-i',work/'music.wav',
    '-c:v','libx264','-crf','24','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-movflags','+faststart','-shortest',out],stdin=subprocess.PIPE)
with sync_playwright() as p:
    b=p.chromium.launch(); g=b.new_page(viewport={'width':1280,'height':720})
    g.goto((work/'scene.html').as_uri(),wait_until='networkidle')
    g.evaluate("async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))}")
    for n in range(FPS*DUR):
        g.evaluate(f"render({n/FPS})"); frame=g.screenshot(type='jpeg',quality=92); enc.stdin.write(frame)
        if n==FPS*4: (root/'docs/assets/eliora-poster.jpg').write_bytes(frame)
    b.close()
enc.stdin.close(); assert enc.wait()==0
shutil.rmtree(work); print(out, out.stat().st_size)
