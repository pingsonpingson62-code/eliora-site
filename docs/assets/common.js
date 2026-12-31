// Outils partagés entre la boutique et la page administrateur.
const root = document.documentElement;
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fcfa = n => `${new Intl.NumberFormat("fr-FR").format(n)} FCFA`;
const platform = new URLSearchParams(location.search).get("ui")
  || (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "ios" : /Android/.test(navigator.userAgent) ? "android" : "desktop");
root.classList.add(platform);
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const choice = localStorage.getItem("theme") || "auto";
  root.dataset.theme = choice === "auto" ? (darkQuery.matches ? "dark" : "light") : choice;
}
function setTheme(choice) { localStorage.setItem("theme", choice); applyTheme(); }
darkQuery.addEventListener("change", applyTheme);
applyTheme();

async function api(path, body) {
  const options = { headers: { "x-eliora": "1" } };
  if (body) {
    options.method = "POST";
    if (body instanceof FormData) options.body = body;
    else { options.body = JSON.stringify(body); options.headers["content-type"] = "application/json"; }
  }
  const response = await fetch(`api/${path}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Service indisponible.");
  return data;
}
function statsBlock(s) {
  if (!s) return "";
  const max = Math.max(1, ...s.jours.map(d => d.vues));
  const rate = s.vues ? Math.round(1000 * s.clics / s.vues) / 10 : 0;
  return `<div class="stats"><div><b>${s.vues}</b><span>vues</span></div><div><b>${s.clics}</b><span>contacts</span></div><div><b>${rate} %</b><span>taux de contact</span></div></div>
    ${s.jours.length ? `<div class="bars" aria-label="Vues par jour">${s.jours.map(d => `<i style="height:${Math.max(6, 100 * d.vues / max)}%" title="${d.day} : ${d.vues} vues, ${d.clics} contacts"></i>`).join("")}</div>` : ""}`;
}
