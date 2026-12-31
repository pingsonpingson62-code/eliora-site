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
    <div class="stats"><div><b>${d.clients}</b><span>clients</span></div><div><b>${d.orders.length}</b><span>commandes</span></div><div><b>${live.length}</b><span>pubs approuvées</span></div></div>
    <h2>Publicités</h2>${d.ads.map(a => `<article class="row"><b>${esc(a.title)}</b> <em class="badge">${a.status}</em>
      <p>${esc(a.description)}</p><img src="api/uploads/${a.image}" alt="">
      <p>${esc(a.email)} · ${fcfa(a.price)} · ${a.days} jours<br>Payé <b>${fcfa(a.fee)}</b> par ${a.operator} depuis ${esc(a.phone)}, réf. <b>${esc(a.ref)}</b></p>
      ${a.flags ? `<p style="color:#c0473a">⚠ À vérifier : ${esc(a.flags)}</p>` : ""}${statsBlock(a.stats)}
      ${a.status === "en attente" ? `<div class="actions"><button class="cta" data-ad="${a.id}" data-ok="1">Approuver</button><button class="cta" data-ad="${a.id}">Refuser</button></div>` : a.status === "approuvée" ? `<button class="cta" data-ad="${a.id}">Retirer</button>` : ""}</article>`).join("") || "<p>Aucune publicité.</p>"}
    <h2>Commandes</h2>${d.orders.map(o => `<article class="row"><b>n° ${o.id} · ${esc(o.name)}</b> <em class="badge">${o.status}</em>
      <p>${JSON.parse(o.items).map(i => `${i.qty} × ${esc(i.name)}`).join(", ")}<br><b>${fcfa(o.total)}</b> par ${o.operator} depuis ${esc(o.phone)}, réf. <b>${esc(o.ref)}</b><br>${esc(o.address)}</p>
      ${o.status === "en attente" ? `<div class="actions"><button class="cta" data-order="${o.id}" data-ok="1">Paiement reçu</button><button class="cta" data-order="${o.id}">Refuser</button></div>` : ""}</article>`).join("") || "<p>Aucune commande.</p>"}
    <h2>Réglages</h2><form id="settings">
      <p class="note">Numéros marchands qui reçoivent l'argent. Un opérateur sans numéro reste désactivé.</p>
      ${field("num_orange", "Numéro Orange Money", "tel")}${field("num_mtn", "Numéro MTN MoMo", "tel")}${field("num_moov", "Numéro Moov Money", "tel")}${field("num_wave", "Numéro Wave", "tel")}
      ${field("fee_7", "Tarif publicité 7 jours (FCFA)", "number")}${field("fee_15", "Tarif 15 jours", "number")}${field("fee_30", "Tarif 30 jours", "number")}
      <p class="note">Envoi des codes : ${d.mailReady ? "<b>activé</b>" : "<b>non configuré</b> (mode essai)"}. Utilisez un « mot de passe d'application » Google, pas votre mot de passe Gmail.</p>
      ${field("gmail_user", "Gmail de la boutique", "email")}<label>Mot de passe d'application (laisser vide pour ne pas changer)<input name="gmail_pass" type="password" autocomplete="new-password"></label>
      <button class="cta" type="submit">Enregistrer</button></form>`;
  onSubmit("settings", data => act(() => api("admin/settings", data), "Réglages enregistrés."));
}
panel.addEventListener("click", e => {
  const { ad, order, ok } = e.target.dataset;
  if (order) act(() => api(`admin/orders/${order}`, { approve: !!ok }));
  if (ad) { const note = ok ? "" : prompt("Motif du refus :"); if (note !== null) act(() => api(`admin/ads/${ad}`, { approve: !!ok, note })); }
});
load().catch(e => panel.textContent = e.message);
