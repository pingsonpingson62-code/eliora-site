"""Parcourt toute l'application (test de bout en bout) et capture chaque étape pour la vidéo.
   Lancer d'abord un serveur vide : PORT=8090 DATA_DIR=/tmp/demo node server.js"""
import sys, pathlib
from playwright.sync_api import sync_playwright
out=pathlib.Path(sys.argv[1]); base='http://localhost:8090/'
IOS='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
AND='Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'
errors=[]
with sync_playwright() as p:
    b=p.chromium.launch()
    def phone(ua=IOS):
        c=b.new_context(viewport={'width':390,'height':780},device_scale_factor=2,user_agent=ua,has_touch=True,locale='fr-FR')
        g=c.new_page(); g.on('pageerror',lambda e:errors.append(str(e))); return g
    def shot(g,n): g.wait_for_timeout(500); g.screenshot(path=out/f'{n}.jpg',quality=88)
    a=phone(); a.goto(base+'admin.html')
    a.fill('[name=email]','boutique.test@gmail.com'); a.fill('[name=password]','motdepasse-essai'); a.fill('[name=code]','code-essai'); a.click('#auth .cta'); a.wait_for_selector('#settings')
    for k,v in dict(num_orange='07 00 00 00 01',num_mtn='05 00 00 00 02',num_moov='01 00 00 00 03',num_wave='07 00 00 00 04').items(): a.fill(f'[name={k}]',v)
    a.click('#settings [type=submit]'); a.wait_for_selector('text=Réglages enregistrés')
    g=phone(); g.goto(base,wait_until='networkidle'); shot(g,'accueil')
    g.click('.tabbar [data-view=parametres]'); g.click('.menu [data-view="compte:register"]')
    g.fill('[name=last_name]','Koné'); g.fill('[name=first_name]','Awa'); g.fill('[name=birth]','1996-04-12'); g.dispatch_event('[name=birth]','change'); g.fill('[name=phone]','0700000000'); g.fill('[name=email]','awa.kone@gmail.com'); g.fill('[name=password]','motdepasse1'); shot(g,'inscription')
    g.click('#auth .cta'); g.wait_for_selector('#test-code'); code=g.inner_text('#test-code'); g.evaluate("document.querySelector('#sheet-body p').textContent='Un code à 6 chiffres est envoyé à votre adresse Gmail.'"); g.fill('[name=code]',code); g.evaluate("document.querySelector('#sheet-body p').textContent='Un code à 6 chiffres est envoyé à votre adresse Gmail.'") if False else None; shot(g,'code'); g.click('#confirm .cta'); g.wait_for_selector('#logout')
    dup=g.evaluate("async()=>{try{await api('register',{last_name:'Bis',first_name:'Bis',birth:'1990-01-01',age:36,phone:'0700000000',email:'a.w.a.kone+2@googlemail.com',password:'motdepasse1'});return 'créé'}catch(e){return e.message}}")
    print('double compte :',dup); assert 'existe déjà' in dup
    g.click('#sheet [data-close]'); g.click('.add-button >> nth=0'); g.click('.tabbar [data-view=panier]')
    g.fill('[name=address]','Cocody, Abidjan'); g.click('.operator.wave'); g.fill('[name=phone]','0700000000'); g.fill('[name=ref]','TX-CMD-001')
    g.eval_on_selector('.operators',"e=>e.scrollIntoView({block:'center'})"); shot(g,'paiement')
    g.click('#order .cta'); g.wait_for_selector('text=Commande envoyée')
    img=str(out/'article.jpg')
    def ad(title,desc):
        return g.evaluate("""async([t,d])=>{const f=new FormData();const blob=await (await fetch('https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=900&h=900&fit=crop&fm=jpg')).blob();
          for(const [k,v] of Object.entries({title:t,description:d,price:'15000',contact:'0700000000',days:'7',operator:'mtn',phone:'0500000000',ref:'TX-'+Math.random().toString(36).slice(2,10),accept:'on'}))f.append(k,v);
          f.append('image',blob,'a.jpg');try{await api('ads',f);return 'reçue'}catch(e){return e.message}}""",[title,desc])
    for t in ['Pistolet à vendre','P o r n o gratuit']:
        r=ad(t,'Article disponible immédiatement, très bon état.'); print(t,'->',r); assert 'refusée' in r
    g.click('#sheet [data-close]'); g.click('.tabbar [data-view=parametres]'); g.click('.menu [data-view=publicite]'); shot(g,'conditions')
    r=ad('Lampe de bureau élégante','Lampe en métal, lumière douce, très bon état, disponible à Cocody.'); print('lampe ->',r); assert r=='reçue'
    a.reload(); a.wait_for_selector('[data-ok]'); a.eval_on_selector('article.row',"e=>e.scrollIntoView()"); a.wait_for_load_state('networkidle'); shot(a,'validation')
    a.click('[data-ad][data-ok]'); a.wait_for_selector('text=Retirer')
    v=phone(AND); v.goto(base,wait_until='networkidle'); v.eval_on_selector('#sponsored',"e=>e.scrollIntoView({block:'center'})"); v.wait_for_timeout(1500); shot(v,'sponsorise')
    v.click('.ad-card'); shot(v,'annonce')
    g.reload(wait_until='networkidle'); g.click('.tabbar [data-view=parametres]'); g.click('.menu [data-view=mespubs]'); g.wait_for_selector('.stats'); print('stats :',g.inner_text('.stats').replace('\n',' ')); shot(g,'stats')
    for name,ua in [('ios',IOS),('android',AND)]:
        q=phone(ua); q.goto(base,wait_until='networkidle'); q.eval_on_selector('.shop-tools',"e=>e.scrollIntoView()"); q.wait_for_load_state('networkidle'); q.wait_for_timeout(1200); shot(q,name)
    q.evaluate("setTheme('dark');scrollTo(0,0)"); shot(q,'sombre')
    g.click('#sheet [data-close]'); g.evaluate("async()=>{await api('reviews',{rating:5,text:'Essai automatique du parcours.'})}")
    a.reload(); a.wait_for_selector('#banner'); a.set_input_files('#banner [name=media]',str(out/'accueil.jpg')); a.fill('#banner [name=title]','Annonce d’essai'); a.click('#banner .cta'); a.wait_for_selector('text=Bande d\'annonce publiée')
    a.click('[data-review][data-ok]'); a.wait_for_selector('.badge >> text=publié')
    a.fill('#own-ad [name=title]','Publicité boutique'); a.fill('#own-ad [name=description]','Une publicité ajoutée par la boutique.'); a.fill('#own-ad [name=price]','9000'); a.fill('#own-ad [name=contact]','0700000000'); a.set_input_files('#own-ad [name=image]',str(out/'accueil.jpg')); a.click('#own-ad .cta'); a.wait_for_selector('text=Publicité publiée')
    k=phone(); k.goto(base,wait_until='networkidle'); k.wait_for_timeout(1000); assert k.locator('.slide').count()==2 and k.locator('.ad-card').count()==2 and k.locator('#review-list figure').count()==1
    d=b.new_page(viewport={'width':1280,'height':800}); d.on('pageerror',lambda e:errors.append(str(e))); d.goto(base,wait_until='networkidle'); shot(d,'bureau')
    b.close()
print('erreurs JavaScript :',errors); assert not errors
