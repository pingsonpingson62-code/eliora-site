const $ = s => document.querySelector(s);
const sheet = $("#sheet"), body = $("#sheet-body");
let me = null, config = null, cart = JSON.parse(localStorage.getItem("cart") || "[]"), catalogue = [], pendingEmail = "";

function open(title, html) {
  $("#sheet-title").textContent = title; body.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  body.scrollTop = 0;
}
const say = (text, ok) => { const m = $("#sheet-message"); m.textContent = text; m.className = ok ? "ok" : ""; if (text) m.scrollIntoView({ block: "nearest" }); };
const form = (id, action) => $(`#${id}`).addEventListener("submit", async event => {
  event.preventDefault(); say("");
  const button = event.target.querySelector("[type=submit]"); button.disabled = true;
  try { await action(event.target); } catch (error) { say(error.message); }
  button.disabled = false;
});
const fields = f => Object.fromEntries(new FormData(f));
async function refresh() {
  try { config = await api("me"); me = config.user; } catch { document.body.classList.add("static"); }
}

const payFields = () => {
  const active = config.operators.filter(o => o.number);
  return `<fieldset><legend>Moyen de paiement</legend><div class="operators">${config.operators.map(o => `
    <label class="operator ${o.id}"><input type="radio" name="operator" value="${o.id}" data-number="${esc(o.number)}" ${o.number ? "required" : "disabled"}><span>${o.name}${o.number ? "" : "<small>bientôt</small>"}</span></label>`).join("")}</div></fieldset>
    <p class="note" id="pay-help">${active.length ? "Choisissez un opérateur pour voir le numéro à payer." : "La boutique n'a pas encore activé de numéro de paiement."}</p>
    <label>Numéro qui a payé<input name="phone" type="tel" required minlength="8" maxlength="20"></label>
    <label>Référence de la transaction (reçue par SMS)<input name="ref" required minlength="5" maxlength="40"></label>`;
};

const views = {
  compte(mode = "login") {
    if (me) return views.parametres();
    const register = mode === "register";
    open(register ? "Créer un compte" : "Connexion", `
      <div class="tabs"><button data-view="compte:login" class="${register ? "" : "on"}">Connexion</button><button data-view="compte:register" class="${register ? "on" : ""}">Créer un compte</button></div>
      <form id="auth">
        ${register ? `<label>Nom<input name="last_name" required minlength="2" autocomplete="family-name"></label>
        <label>Prénom<input name="first_name" required minlength="2" autocomplete="given-name"></label>
        <label>Date de naissance<input name="birth" type="date" required autocomplete="bday" max="${new Date().toISOString().slice(0, 10)}"></label>
        <label>Âge<input name="age" type="number" required min="13" max="120" inputmode="numeric"></label>
        <label>Numéro de téléphone<input name="phone" type="tel" required minlength="8" maxlength="20" autocomplete="tel"></label>` : ""}
        <label>Adresse Gmail<input name="email" type="email" required autocomplete="email" placeholder="exemple@gmail.com"></label>
        <label>Mot de passe<input name="password" type="password" required minlength="${register ? 8 : 1}" autocomplete="${register ? "new-password" : "current-password"}"></label>
        <button class="cta" type="submit">${register ? "Recevoir mon code" : "Me connecter"}</button>
      </form>`);
    // L'âge se remplit tout seul à partir de la date de naissance.
    body.querySelector("[name=birth]")?.addEventListener("change", e => {
      const born = new Date(e.target.value), now = new Date();
      const age = now.getFullYear() - born.getFullYear() - (now < new Date(now.getFullYear(), born.getMonth(), born.getDate()) ? 1 : 0);
      body.querySelector("[name=age]").value = age > 0 ? age : "";
    });
    form("auth", async f => {
      const data = fields(f);
      if (!register) { await api("login", data); await refresh(); return views.parametres(); }
      const result = await api("register", data); pendingEmail = data.email; views.code(result.testCode);
    });
  },
  code(testCode) {
    open("Confirmation", `<p>${testCode ? `<b>Mode essai</b> : l'envoi d'e-mails n'est pas encore configuré. Votre code est <b id="test-code">${testCode}</b>.` : `Un code à 6 chiffres a été envoyé à <b>${esc(pendingEmail)}</b>. Pensez à regarder les spams.`}</p>
      <form id="confirm"><label>Code de confirmation<input name="code" inputmode="numeric" autocomplete="one-time-code" required pattern="\\d{6}" maxlength="6"></label><button class="cta" type="submit">Confirmer mon compte</button></form>`);
    form("confirm", async f => { await api("verify", { email: pendingEmail, ...fields(f) }); await refresh(); views.parametres(); say("Compte créé. Bienvenue chez ELIORA.", true); });
  },
  avis() {
    if (!me) return views.compte("register");
    open("Donner mon avis", `<form id="review"><label>Note<select name="rating"><option value="5">★★★★★ Excellent</option><option value="4">★★★★ Très bien</option><option value="3">★★★ Bien</option><option value="2">★★ Moyen</option><option value="1">★ Décevant</option></select></label>
      <label>Votre commentaire<textarea name="text" rows="4" required minlength="5" maxlength="300"></textarea></label><button class="cta" type="submit">Envoyer</button></form>`);
    form("review", async f => { await api("reviews", fields(f)); f.reset(); say("Merci. Votre avis paraîtra après validation.", true); });
  },
  creer() {
    open("Créer", `<div class="menu">${me ? "" : '<button data-view="compte:register">Créer un compte client</button>'}<button data-view="publicite">Créer une publicité payante</button><button data-view="panier">Créer une commande</button></div>`);
  },
  parametres() {
    const theme = localStorage.getItem("theme") || "auto";
    open("Paramètres", `
      <p>${me ? `Connecté : <b>${esc(me.name)}</b><br><small>${esc(me.email)}</small>` : "Vous n'êtes pas connecté."}</p>
      <fieldset><legend>Apparence</legend><div class="tabs">${[["auto", "Automatique"], ["light", "Clair"], ["dark", "Sombre"]].map(([v, t]) => `<button type="button" data-theme-choice="${v}" class="${v === theme ? "on" : ""}">${t}</button>`).join("")}</div></fieldset>
      <div class="menu">
        <button data-view="publicite">Publicité payante de mes articles</button>
        ${me ? '<button data-view="mespubs">Mes publicités et statistiques</button><button data-view="commandes">Mes commandes</button>' : '<button data-view="compte:login">Connexion</button><button data-view="compte:register">Créer un compte</button>'}
        ${me?.role === "admin" || config.needsSetup ? '<a href="admin.html">Espace administrateur</a>' : ""}
        ${me ? '<button id="logout">Se déconnecter</button>' : ""}
      </div>`);
    $("#logout")?.addEventListener("click", async () => { await api("logout", {}); await refresh(); views.parametres(); });
  },
  panier() {
    const total = cart.reduce((s, i) => s + i.qty * i.price, 0);
    open("Mon panier", !cart.length ? '<p>Votre panier est vide.</p><button class="cta" data-close>Voir la collection</button>' : `
      <ul class="lines">${cart.map((i, n) => `<li><span>${esc(i.name)}<small>${fcfa(i.price)}</small></span><span class="qty"><button data-qty="${n}:-1" aria-label="Retirer">−</button>${i.qty}<button data-qty="${n}:1" aria-label="Ajouter">+</button></span></li>`).join("")}</ul>
      <p class="total">Total <b>${fcfa(total)}</b></p>
      ${me ? `<form id="order"><label>Adresse de livraison ou de retrait<input name="address" required minlength="5" maxlength="200"></label>${payFields()}<button class="cta" type="submit">J'ai payé, envoyer la commande</button></form>` : '<button class="cta" data-view="compte:register">Créer un compte pour commander</button>'}`);
    if ($("#order")) form("order", async f => {
      await api("orders", { ...fields(f), items: cart.map(({ name, qty }) => ({ name, qty })) });
      cart = []; saveCart(); await views.commandes(); say("Commande envoyée. La boutique vérifie votre paiement.", true);
    });
  },
  async commandes() {
    const list = await api("orders");
    open("Mes commandes", list.length ? list.map(o => `<article class="row"><b>Commande n° ${o.id}</b> <em class="badge">${o.status}</em><br>${JSON.parse(o.items).map(i => `${i.qty} × ${esc(i.name)}`).join(", ")}<br>${fcfa(o.total)}</article>`).join("") : "<p>Aucune commande.</p>");
  },
  publicite() {
    if (!me) return views.compte("register");
    open("Publicité payante", `
      <p>Mettez votre article en avant sur ELIORA. Elle paraît seulement <b>après l'accord de l'administrateur</b>.</p>
      <details open><summary>Conditions</summary><ul>
        <li>Article légal, réel et vous appartenant, sans contrefaçon.</li>
        <li>Interdits : contenu sexuel, armes, drogues, violence, haine, arnaques.</li>
        <li>Photo nette JPG, PNG ou WebP, 600 × 600 minimum, 4 Mo maximum.</li>
        <li>Aucun lien ni numéro dans le titre ou la description.</li>
        <li>Paiement avant examen ; en cas de refus, la boutique vous recontacte pour le remboursement.</li></ul></details>
      <form id="ad">
        <label>Titre<input name="title" required minlength="5" maxlength="60"></label>
        <label>Description<textarea name="description" required minlength="20" maxlength="300" rows="3"></textarea></label>
        <label>Prix de l'article (FCFA)<input name="price" type="number" required min="1"></label>
        <label>Votre numéro de contact<input name="contact" type="tel" required minlength="8" maxlength="20"></label>
        <label>Photo de l'article<input name="image" type="file" required accept="image/jpeg,image/png,image/webp"></label>
        <label>Durée<select name="days">${Object.entries(config.fees).map(([d, f]) => `<option value="${d}">${d} jours : ${fcfa(f)}</option>`).join("")}</select></label>
        ${payFields()}
        <label class="check"><input type="checkbox" name="accept" required> J'accepte les conditions</label>
        <button class="cta" type="submit">Envoyer à l'administrateur</button>
      </form>`);
    form("ad", async f => { say("Contrôle du contenu en cours…", true); await api("ads", new FormData(f)); await views.mespubs(); say("Publicité envoyée. Elle attend l'accord de l'administrateur.", true); });
  },
  async mespubs() {
    const list = await api("ads");
    open("Mes publicités", list.length ? list.map(a => `<article class="row"><b>${esc(a.title)}</b> <em class="badge">${a.status === "approuvée" && a.ends < Date.now() ? "terminée" : a.status}</em>
      ${a.note ? `<p>Motif : ${esc(a.note)}</p>` : ""}${a.ends ? `<p><small>Jusqu'au ${new Date(a.ends).toLocaleDateString("fr-FR")}</small></p>` : ""}${statsBlock(a.stats)}</article>`).join("") : '<p>Aucune publicité.</p><button class="cta" data-view="publicite">Créer une publicité</button>');
  },
};

function saveCart() {
  localStorage.setItem("cart", JSON.stringify(cart));
  document.querySelectorAll(".cart-count").forEach(e => { const n = cart.reduce((s, i) => s + i.qty, 0); e.textContent = n || ""; });
}

document.addEventListener("click", async event => {
  const t = event.target.closest("button, a, [data-ad]"); if (!t) return;
  if (t.dataset.view) { const [name, arg] = t.dataset.view.split(":"); say(""); if (config) try { await views[name](arg); } catch (e) { say(e.message); } }
  if (t.dataset.close !== undefined) sheet.close();
  if (t.dataset.themeChoice) { setTheme(t.dataset.themeChoice); views.parametres(); }
  if (t.id === "theme-toggle") setTheme(root.dataset.theme === "dark" ? "light" : "dark");
  if (t.dataset.add) {
    const p = catalogue.find(x => x.name === t.dataset.add), line = cart.find(x => x.name === p.name);
    if (line) line.qty = Math.min(20, line.qty + 1); else cart.push({ name: p.name, price: p.price_xof, qty: 1 });
    saveCart(); t.textContent = "Ajouté au panier"; setTimeout(() => t.textContent = "Ajouter au panier", 1200);
  }
  if (t.dataset.qty) {
    const [n, d] = t.dataset.qty.split(":").map(Number); cart[n].qty = Math.min(20, cart[n].qty + d);
    if (cart[n].qty < 1) cart.splice(n, 1); saveCart(); views.panier();
  }
  if (t.dataset.ad) {
    const a = sponsored.find(x => x.id === +t.dataset.ad); say("");
    api(`ads/${a.id}/clic`, {}).catch(() => {});
    open(a.title, `<img class="ad-full" src="api/uploads/${a.image}" alt=""><p>${esc(a.description)}</p><p class="total">Prix <b>${fcfa(a.price)}</b></p><a class="cta" href="tel:${esc(a.contact.replace(/\s/g, ""))}">Appeler le vendeur : ${esc(a.contact)}</a>`);
  }
});

let sponsored = [];
async function showSponsored() {
  sponsored = await api("sponsored");
  if (!sponsored.length) return;
  $("#sponsored").hidden = false;
  $("#sponsored-list").innerHTML = sponsored.map(a => `<button class="ad-card" data-ad="${a.id}"><img src="api/uploads/${a.image}" alt=""><span><em class="badge">Sponsorisé</em><b>${esc(a.title)}</b>${fcfa(a.price)}</span></button>`).join("");
  // Une « vue » est comptée quand la publicité est réellement visible à l'écran.
  const seen = new IntersectionObserver(entries => entries.forEach(e => { if (e.isIntersecting) { api(`ads/${e.target.dataset.ad}/vue`, {}).catch(() => {}); seen.unobserve(e.target); } }), { threshold: .6 });
  document.querySelectorAll(".ad-card").forEach(card => seen.observe(card));
}

// Bande d'annonce : la vidéo ELIORA, puis les annonces ajoutées par l'administrateur, en boucle.
const film = $("#banner-video"), slides = $("#slides");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let current = 0, timer;
function playSlide(index) {
  clearTimeout(timer);
  const list = [...slides.children]; current = (index + list.length) % list.length;
  list.forEach((s, i) => s.classList.toggle("on", i === current));
  slides.querySelectorAll("video").forEach(v => v.pause());
  const video = list[current].querySelector("video");
  if (video && !still) { video.currentTime = 0; video.play().catch(() => video.controls = true); }
  if (video) video.controls = still;
  if (!still && list.length > 1) timer = setTimeout(() => playSlide(current + 1), video ? 15000 : 6000);
}
if (still) { film.removeAttribute("autoplay"); film.pause(); film.controls = true; }
$("#banner-next").addEventListener("click", () => playSlide(current + 1));
async function showBanners() {
  const list = await api("banners");
  slides.insertAdjacentHTML("beforeend", list.map(b => `<div class="slide">${b.kind === "video" ? `<video src="api/media/${b.file}" muted playsinline loop></video>` : `<img src="api/media/${b.file}" alt="">`}<p><b>${esc(b.title)}</b>${esc(b.subtitle)}</p></div>`).join(""));
  $("#banner-next").hidden = !list.length;
  if (list.length) playSlide(0);
}
async function showReviews() {
  const list = await api("reviews");
  if (list.length) $("#review-list").innerHTML = list.map(r => `<figure><span aria-label="${r.rating} sur 5">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span><blockquote>${esc(r.text)}</blockquote><figcaption>${esc(r.name)}</figcaption></figure>`).join("");
}
sheet.addEventListener("click", e => { if (e.target === sheet) sheet.close(); });
document.addEventListener("catalogue", e => catalogue = e.detail);
saveCart();
refresh().then(() => { if (config) { showSponsored(); showBanners(); showReviews(); } });
// Affiche le numéro marchand à payer dès qu'un opérateur est choisi.
body.addEventListener("change", event => {
  if (event.target.name === "operator") $("#pay-help").innerHTML = `Envoyez le montant au <b>${esc(event.target.dataset.number)}</b> depuis votre téléphone, puis recopiez la référence reçue.`;
});
