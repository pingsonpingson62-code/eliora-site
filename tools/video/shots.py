import sys
from playwright.sync_api import sync_playwright
out=sys.argv[1]
with sync_playwright() as p:
    b=p.chromium.launch()
    for n,w,h,s in [("pc",1280,800,1),("tab",820,1100,1),("phone",390,800,2)]:
        g=b.new_page(viewport={"width":w,"height":h},device_scale_factor=s)
        g.goto("http://localhost:8080/",wait_until="networkidle")
        g.add_style_tag(content="#video,a[href='#video']{display:none!important}.showcase-track,.showcase-card img{animation:none!important}.site-header{position:static}")
        g.evaluate("""async()=>{for(const i of document.images){i.loading='eager'}await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))}""")
        g.wait_for_timeout(1500)
        g.screenshot(path=f"{out}/{n}.jpg",full_page=True,quality=88)
    b.close()
