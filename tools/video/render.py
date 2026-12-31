"""Rend une page animée (window.render(t)) en MP4, image par image."""
import subprocess
import imageio_ffmpeg
from playwright.sync_api import sync_playwright
FPS=25
def render(page,seconds,out,music,poster,poster_at,crf=22):
    audio=['-i',music,'-c:a','aac','-b:a','128k','-shortest'] if music else []
    enc=subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(),'-y','-loglevel','error','-f','image2pipe','-framerate',str(FPS),'-i','-',*audio,
        '-c:v','libx264','-crf',str(crf),'-pix_fmt','yuv420p','-movflags','+faststart',out],stdin=subprocess.PIPE)
    with sync_playwright() as p:
        b=p.chromium.launch(); g=b.new_page(viewport={'width':1280,'height':720},device_scale_factor=1.5)
        g.goto(page.as_uri(),wait_until='networkidle')
        g.evaluate("async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode()))}")
        for n in range(FPS*seconds):
            g.evaluate(f"render({n/FPS})"); frame=g.screenshot(type='jpeg',quality=92); enc.stdin.write(frame)
            if n==FPS*poster_at: poster.write_bytes(frame)
        b.close()
    enc.stdin.close(); assert enc.wait()==0
    print(out,out.stat().st_size)
