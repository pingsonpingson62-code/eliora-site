const panel = document.querySelector("#panel"), message = document.querySelector("#message");
const act = async (fn, done) => { message.textContent = ""; try { await fn(); await load(); if (done) message.textContent = done; } catch (e) { message.textContent = e.message; } scrollTo(0, 0); };
const onSubmit = (id, fn) => document.getElementById(id).addEventListener("submit", e => { e.preventDefault(); fn(Object.fromEntries(new FormData(e.target))); });
const credentials = (label, min) => `<form id="auth"><label>Adresse Gmail<input name="email" type="email" required></label><label>Mot de passe<input name="password" type="password" required minlength="${min}"></label><button class="cta" type="submit">${label}</button></form>`;

async function load() {
  const me = await api("me");
  if (me.needsSetup) {
    panel.innerHTML = `<p><b>Première visite :</b> créez le compte administrateur maintenant. Cette étape n'est possible qu'une fois.</p>${credentials("Créer l'administrateur", 10).replace('<button', '<label>Code d\'installation<input name="code" required autocomplete="off"></label><button')}`;
    return onSubmit("auth", data => act(() => api("setup", data)));
  }
  if (me.user?.role !== "admin") {
    panel.innerHTML = `<p>Connexion administrateur</p>${credentials("Me connecter", 1)}`;
    return onSubmit("auth", data => act(() => api("login", data)));
  }
  const d = await api("admin"), s = d.settings;
  const live = d.ads.filter(a => a.stats);
  const field = (name, label, type = "text") => `<label>${label}<input name="${name}" type="${type}" value="${esc(s[name])}" autocomplete="off"></label>`;
  panel.innerHTML = `
    <p class="note"><a href="#email"><u>E-mails de confirmation : ${d.mailReady ? "activés" : "à activer en bas de page"}</u></a></p>
    <div class="stats"><div><b>${d.clients}</b><span>clients</span></div><div><b>${d.orders.length}</b><span>commandes</span></div><div><b>${live.length}</b><span>pubs approuvées</span></div></div>
    <h2>Ajouter une bande d'annonce</h2><form id="banner"><label>Titre<input name="title" required maxlength="60"></label><label>Texte<input name="subtitle" maxlength="100"></label><label>Photo ou vidéo MP4<input name="media" type="file" required accept="image/jpeg,image/png,image/webp,video/mp4"></label><button class="cta" type="submit">Publier la bande d'annonce</button></form>
    ${d.banners.map(b => `<article class="row"><b>${esc(b.title)}</b> <em class="badge">${b.kind}</em><button class="cta" data-banner="${b.id}">Supprimer</button></article>`).join("")}
    <h2>Ajouter une publicité</h2><form id="own-ad"><label>Titre<input name="title" required minlength="5" maxlength="60"></label><label>Description<textarea name="description" required minlength="20" maxlength="300" rows="3"></textarea></label><label>Prix (FCFA)<input name="price" type="number" required min="1"></label><label>Numéro de contact<input name="contact" type="tel" required minlength="8"></label><label>Photo (600 × 600 minimum)<input name="image" type="file" required accept="image/jpeg,image/png,image/webp"></label><label>Durée<select name="days"><option value="7">7 jours</option><option value="15">15 jours</option><option value="30">30 jours</option></select></label><input type="hidden" name="accept" value="on"><button class="cta" type="submit">Publier la publicité</button></form>
    <h2>Avis des clients</h2>${d.reviews.map(r => `<article class="row"><b>${esc(r.name)}</b> ${"★".repeat(r.rating)} <em class="badge">${r.status}</em><p>${esc(r.text)}</p><div class="actions">${r.status === "publié" ? "" : `<button class="cta" data-review="${r.id}" data-ok="1">Publier</button>`}<button class="cta" data-review="${r.id}">Supprimer</button></div></article>`).join("") || "<p>Aucun avis.</p>"}
    <h2>Publicités</h2>${d.ads.map(a => `<article class="row"><b>${esc(a.title)}</b> <em class="badge">${a.status}</em>
      <p>${esc(a.description)}</p><img src="api/uploads/${a.image}" alt="">
      <p>${esc(a.email)} · ${fcfa(a.price)} · ${a.days} jours<br>${a.ref ? `Payé <b>${fcfa(a.fee)}</b> par ${a.operator} depuis ${esc(a.phone)}, réf. <b>${esc(a.ref)}</b>` : "Publicité de la boutique"}</p>
      ${a.flags ? `<p style="color:#c0473a">⚠ À vérifier : ${esc(a.flags)}</p>` : ""}${statsBlock(a.stats)}
      ${a.status === "en attente" ? `<div class="actions"><button class="cta" data-ad="${a.id}" data-ok="1">Approuver</button><button class="cta" data-ad="${a.id}">Refuser</button></div>` : a.status === "approuvée" ? `<button class="cta" data-ad="${a.id}">Retirer</button>` : ""}</article>`).join("") || "<p>Aucune publicité.</p>"}
    <h2>Commandes</h2>${d.orders.map(o => `<article class="row"><b>n° ${o.id} · ${esc(o.name)}</b> <em class="badge">${o.status}</em>
      <p>${JSON.parse(o.items).map(i => `${i.qty} × ${esc(i.name)}`).join(", ")}<br><b>${fcfa(o.total)}</b> par ${o.operator} depuis ${esc(o.phone)}, réf. <b>${esc(o.ref)}</b><br>${esc(o.address)}</p>
      ${o.status === "en attente" ? `<div class="actions"><button class="cta" data-order="${o.id}" data-ok="1">Paiement reçu</button><button class="cta" data-order="${o.id}">Refuser</button></div>` : ""}</article>`).join("") || "<p>Aucune commande.</p>"}
    <h2>Réglages</h2><form id="settings">
      <p class="note">Numéros marchands qui reçoivent l'argent. Un opérateur sans numéro reste désactivé.</p>
      ${field("num_orange", "Numéro Orange Money", "tel")}${field("num_mtn", "Numéro MTN MoMo", "tel")}${field("num_moov", "Numéro Moov Money", "tel")}${field("num_wave", "Numéro Wave", "tel")}
      ${field("fee_7", "Tarif publicité 7 jours (FCFA)", "number")}${field("fee_15", "Tarif 15 jours", "number")}${field("fee_30", "Tarif 30 jours", "number")}
      <h2 id="email">E-mails de confirmation : ${d.mailReady ? "activés" : "à activer"}</h2>
      <ol class="note"><li>Connectez-vous à <b>${esc(s.gmail_user)}</b> puis ouvrez <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener"><u>script.google.com</u></a>.</li>
      <li>Effacez tout, puis collez ce code.<textarea id="script" rows="7" readonly>${esc(d.mailScript)}</textarea><button type="button" id="copy" class="cta">Copier le code</button></li>
      <li>Déployer → Nouveau déploiement → Application Web. « Exécuter en tant que » : Moi. « Qui a accès » : Tout le monde. Autorisez l'accès.</li>
      <li>Copiez le lien qui finit par /exec et collez-le ci-dessous, puis Enregistrer.</li></ol>
      ${field("gmail_user", "Gmail de la boutique", "email")}${field("mail_url", "Lien du script (…/exec)", "url")}
      <button class="cta" type="submit">Enregistrer</button></form>`;
  document.querySelector("#copy").onclick = e => { navigator.clipboard.writeText(document.querySelector("#script").value); e.target.textContent = "Code copié"; };
  for (const [id, path, done] of [["banner", "admin/banners", "Bande d'annonce publiée."], ["own-ad", "ads", "Publicité publiée."]])
    document.getElementById(id).addEventListener("submit", e => { e.preventDefault(); const data = new FormData(e.target); e.submitter.disabled = true; act(() => api(path, data), done).finally(() => e.submitter.disabled = false); });
  onSubmit("settings", data => act(() => api("admin/settings", data), "Réglages enregistrés."));
}
panel.addEventListener("click", e => {
  const { ad, order, banner, review, ok } = e.target.dataset;
  if (banner && confirm("Supprimer cette bande d'annonce ?")) act(() => api(`admin/banners/${banner}/delete`, {}));
  if (review) act(() => api(`admin/reviews/${review}`, { approve: !!ok }));
  if (order) act(() => api(`admin/orders/${order}`, { approve: !!ok }));
  if (ad) { const note = ok ? "" : prompt("Motif du refus :"); if (note !== null) act(() => api(`admin/ads/${ad}`, { approve: !!ok, note })); }
});
load().catch(e => panel.textContent = e.message);
