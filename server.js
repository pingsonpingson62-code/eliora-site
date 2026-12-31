import express from "express";
import multer from "multer";
import sharp from "sharp";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { checkText, checkImage } from "./moderation.js";

const PORT = process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || "data";
const PROD = process.env.NODE_ENV === "production" || !!process.env.RAILWAY_DEPLOYMENT_ID;
mkdirSync(`${DATA}/uploads`, { recursive: true });
const db = new DatabaseSync(`${DATA}/eliora.db`);
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, email TEXT, email_key TEXT UNIQUE, pass TEXT, role TEXT DEFAULT 'client', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS pending(email_key TEXT PRIMARY KEY, name TEXT, email TEXT, pass TEXT, code TEXT, expires INTEGER, tries INTEGER DEFAULT 0, sent INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER, items TEXT, total INTEGER, operator TEXT, phone TEXT, ref TEXT UNIQUE, address TEXT, status TEXT DEFAULT 'en attente', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ads(id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, description TEXT, price INTEGER, contact TEXT, image TEXT, days INTEGER, fee INTEGER, operator TEXT, phone TEXT, ref TEXT UNIQUE, status TEXT DEFAULT 'en attente', note TEXT, flags TEXT, starts INTEGER, ends INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events(ad_id INTEGER, type TEXT, day TEXT, visitor TEXT, UNIQUE(ad_id, type, day, visitor));
`);
// Code secret exigé pour créer l'administrateur : sans lui, le premier visiteur pourrait prendre la place.
const codeFile = `${DATA}/setup-code.txt`;
if (!process.env.SETUP_CODE && !existsSync(codeFile)) writeFileSync(codeFile, randomBytes(6).toString("hex"), { mode: 0o600 });
const SETUP_CODE = process.env.SETUP_CODE || readFileSync(codeFile, "utf8").trim();
for (const column of ["users first_name", "users last_name", "users birth", "users phone", "pending profile"]) {
  const [table, name] = column.split(" ");
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS banners(id INTEGER PRIMARY KEY, title TEXT, subtitle TEXT, file TEXT, kind TEXT);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE, rating INTEGER, text TEXT, status TEXT DEFAULT 'en attente', created TEXT DEFAULT CURRENT_TIMESTAMP);
`);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

const products = JSON.parse(readFileSync("docs/products.json", "utf8"));
const OPERATORS = { orange: "Orange Money", mtn: "MTN MoMo", moov: "Moov Money", wave: "Wave" };
const DEFAULTS = { num_orange: "", num_mtn: "", num_moov: "", num_wave: "", fee_7: "2000", fee_15: "3500", fee_30: "6000", gmail_user: "eliorashop@gmail.com", mail_url: "" };
const setting = key => get("SELECT value FROM settings WHERE key=?", key)?.value ?? DEFAULTS[key];
// Les ports SMTP sont bloqués : les e-mails partent par un script Google installé dans le Gmail de la boutique.
const mailUrl = () => process.env.MAIL_SCRIPT_URL || setting("mail_url");
if (!get("SELECT 1 FROM settings WHERE key='mail_secret'")) run("INSERT INTO settings VALUES('mail_secret',?)", randomBytes(16).toString("hex"));
const mailScript = () => `function doPost(e) {
  var d = JSON.parse(e.postData.contents);
  if (d.secret !== "${setting("mail_secret")}") return ContentService.createTextOutput("refus");
  MailApp.sendEmail(d.to, d.subject, d.text, { name: "ELIORA" });
  return ContentService.createTextOutput("ok");
}`;
async function sendMail(to, subject, text) {
  const response = await fetch(mailUrl(), { method: "POST", body: JSON.stringify({ secret: setting("mail_secret"), to, subject, text }), signal: AbortSignal.timeout(20e3) });
  if ((await response.text()).trim() !== "ok") throw new Error(`réponse ${response.status} du script d'envoi`);
}
const publicConfig = () => ({
  operators: Object.entries(OPERATORS).map(([id, name]) => ({ id, name, number: setting(`num_${id}`) })),
  fees: { 7: +setting("fee_7"), 15: +setting("fee_15"), 30: +setting("fee_30") },
});

const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (value, min, max, label) => {
  const s = String(value ?? "").trim();
  if (s.length < min || s.length > max) throw fail(400, `${label} : entre ${min} et ${max} caractères.`);
  return s;
};
// Une adresse Gmail = un compte : les points, le « +suffixe » et googlemail.com désignent la même boîte.
export function emailKey(value) {
  const email = String(value ?? "").trim().toLowerCase();
  const m = email.match(/^([a-z0-9.+_-]+)@(gmail|googlemail)\.com$/);
  if (!m) throw fail(400, "Utilisez une adresse Gmail valide (exemple@gmail.com).");
  const local = m[1].split("+")[0].replaceAll(".", "");
  if (!local) throw fail(400, "Adresse Gmail invalide.");
  return `${local}@gmail.com`;
}
const hash = password => { const salt = randomBytes(16); return `${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`; };
const matches = (password, stored) => { const [salt, key] = stored.split(":"); return timingSafeEqual(scryptSync(password, Buffer.from(salt, "hex"), 32), Buffer.from(key, "hex")); };

const hits = new Map();
const limit = (name, max) => (req, res, next) => {
  const key = `${name}:${req.ip}`, now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < 10 * 60e3);
  if (list.length >= max) return next(fail(429, "Trop d'essais. Réessayez dans quelques minutes."));
  hits.set(key, [...list, now]); next();
};

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "50kb" }));
// Protection CSRF : un autre site ne peut pas ajouter cet en-tête sans autorisation.
app.use("/api", (req, res, next) => req.method === "GET" || req.get("x-eliora") === "1" ? next() : next(fail(403, "Requête refusée.")));
app.use("/api", (req, res, next) => {
  const token = req.headers.cookie?.match(/(?:^|; )sid=([a-f0-9]+)/)?.[1];
  req.user = token && get("SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=? AND expires>?", token, Date.now());
  req.token = token; next();
});
const need = (req, res, next) => req.user ? next() : next(fail(401, "Connectez-vous d'abord."));
const admin = (req, res, next) => req.user?.role === "admin" ? next() : next(fail(403, "Réservé à l'administrateur."));
function login(req, res, userId) {
  const token = randomBytes(32).toString("hex");
  run("INSERT INTO sessions VALUES(?,?,?)", token, userId, Date.now() + 30 * 864e5);
  res.cookie("sid", token, { httpOnly: true, sameSite: "lax", secure: req.secure, maxAge: 30 * 864e5 });
}

app.get("/api/me", (req, res) => res.json({ user: req.user || null, ...publicConfig(), needsSetup: !get("SELECT 1 FROM users WHERE role='admin'") }));

app.post("/api/register", limit("register", 8), async (req, res) => {
  const profile = {
    last_name: str(req.body.last_name, 2, 40, "Nom"), first_name: str(req.body.first_name, 2, 40, "Prénom"),
    birth: str(req.body.birth, 10, 10, "Date de naissance"), phone: str(req.body.phone, 8, 20, "Numéro de téléphone"),
  };
  const born = new Date(`${profile.birth}T00:00:00Z`), now = new Date();
  if (isNaN(born)) throw fail(400, "Date de naissance invalide.");
  const age = now.getUTCFullYear() - born.getUTCFullYear() - (now.toISOString().slice(5, 10) < profile.birth.slice(5) ? 1 : 0);
  if (age < 13 || age > 120) throw fail(400, "Il faut avoir au moins 13 ans pour créer un compte.");
  if (+req.body.age !== age) throw fail(400, "L'âge ne correspond pas à la date de naissance.");
  if (!/^\+?[\d\s]+$/.test(profile.phone)) throw fail(400, "Numéro de téléphone invalide.");
  const name = `${profile.first_name} ${profile.last_name}`, key = emailKey(req.body.email);
  const email = String(req.body.email).trim().toLowerCase(), password = str(req.body.password, 8, 100, "Mot de passe");
  if (get("SELECT 1 FROM users WHERE email_key=?", key)) throw fail(409, "Un compte existe déjà avec ce Gmail. Connectez-vous.");
  const previous = get("SELECT sent FROM pending WHERE email_key=?", key);
  if (previous && Date.now() - previous.sent < 60e3) throw fail(429, "Un code vient d'être envoyé. Attendez une minute.");
  const code = String(randomInt(100000, 1000000)), sending = !!mailUrl();
  if (sending) {
    try {
      await sendMail(email, `${code} : votre code de confirmation ELIORA`, `Bonjour ${name},\n\nVotre code de confirmation ELIORA est : ${code}\nIl est valable 15 minutes.\n\nSi vous n'avez rien demandé, ignorez ce message.`);
    } catch (error) { console.error("Envoi e-mail :", error.message); throw fail(502, "L'e-mail n'a pas pu être envoyé. Réessayez plus tard."); }
  } else if (PROD) throw fail(503, "L'envoi d'e-mails n'est pas encore configuré.");
  run("INSERT OR REPLACE INTO pending(email_key,name,email,pass,code,expires,tries,sent,profile) VALUES(?,?,?,?,?,?,0,?,?)", key, name, email, hash(password), code, Date.now() + 15 * 60e3, Date.now(), JSON.stringify(profile));
  // Mode essai (hors production, envoi non configuré) : le code est affiché à l'écran.
  res.json({ sent: sending, testCode: sending ? undefined : code });
});

app.post("/api/verify", limit("verify", 20), (req, res) => {
  const key = emailKey(req.body.email), p = get("SELECT * FROM pending WHERE email_key=?", key);
  if (!p || p.expires < Date.now() || p.tries >= 5) throw fail(400, "Code expiré. Demandez-en un nouveau.");
  if (String(req.body.code).trim() !== p.code) { run("UPDATE pending SET tries=tries+1 WHERE email_key=?", key); throw fail(400, "Code incorrect."); }
  const { lastInsertRowid } = run("INSERT INTO users(name,email,email_key,pass) VALUES(?,?,?,?)", p.name, p.email, key, p.pass);
  const profile = JSON.parse(p.profile || "{}");
  run("UPDATE users SET first_name=?, last_name=?, birth=?, phone=? WHERE id=?", profile.first_name ?? null, profile.last_name ?? null, profile.birth ?? null, profile.phone ?? null, lastInsertRowid);
  run("DELETE FROM pending WHERE email_key=?", key);
  login(req, res, lastInsertRowid); res.json({ ok: true });
});

app.post("/api/login", limit("login", 15), (req, res) => {
  const u = get("SELECT * FROM users WHERE email_key=?", emailKey(req.body.email));
  if (!u || !matches(String(req.body.password ?? ""), u.pass)) throw fail(401, "Adresse ou mot de passe incorrect.");
  login(req, res, u.id); res.json({ ok: true });
});
app.post("/api/logout", (req, res) => { run("DELETE FROM sessions WHERE token=?", req.token ?? ""); res.clearCookie("sid").json({ ok: true }); });

// Première visite de /admin.html : création du compte administrateur, une seule fois.
app.post("/api/setup", limit("setup", 8), (req, res) => {
  if (get("SELECT 1 FROM users WHERE role='admin'")) throw fail(409, "L'administrateur existe déjà.");
  if (String(req.body.code ?? "").trim() !== SETUP_CODE) throw fail(403, "Code d'installation incorrect.");
  const key = emailKey(req.body.email), password = str(req.body.password, 10, 100, "Mot de passe");
  run("DELETE FROM users WHERE email_key=?", key);
  const { lastInsertRowid } = run("INSERT INTO users(name,email,email_key,pass,role) VALUES('Administrateur',?,?,?,'admin')", key, key, hash(password));
  login(req, res, lastInsertRowid); res.json({ ok: true });
});

function payment(body) {
  if (!OPERATORS[body.operator]) throw fail(400, "Choisissez un moyen de paiement.");
  if (!setting(`num_${body.operator}`)) throw fail(400, `${OPERATORS[body.operator]} n'est pas encore activé par la boutique.`);
  const phone = str(body.phone, 8, 20, "Numéro qui a payé"), ref = str(body.ref, 5, 40, "Référence de transaction").toUpperCase();
  if (get("SELECT 1 FROM orders WHERE ref=? UNION SELECT 1 FROM ads WHERE ref=?", ref, ref)) throw fail(409, "Cette référence de transaction a déjà été utilisée.");
  return { operator: body.operator, phone, ref };
}

app.post("/api/orders", need, (req, res) => {
  const items = (Array.isArray(req.body.items) ? req.body.items : []).map(({ name, qty }) => {
    const p = products.find(x => x.name === name);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 20) throw fail(400, "Panier invalide.");
    return { name, qty, price: p.price_xof };
  });
  if (!items.length) throw fail(400, "Votre panier est vide.");
  const pay = payment(req.body), address = str(req.body.address, 5, 200, "Adresse de livraison ou retrait");
  run("INSERT INTO orders(user_id,items,total,operator,phone,ref,address) VALUES(?,?,?,?,?,?,?)", req.user.id, JSON.stringify(items),
    items.reduce((s, i) => s + i.qty * i.price, 0), pay.operator, pay.phone, pay.ref, address);
  res.json({ ok: true });
});
app.get("/api/orders", need, (req, res) => res.json(all("SELECT * FROM orders WHERE user_id=? ORDER BY id DESC", req.user.id)));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
app.post("/api/ads", need, limit("ads", 20), upload.single("image"), async (req, res) => {
  const b = req.body;
  if (b.accept !== "on") throw fail(400, "Acceptez les conditions de publicité.");
  const title = str(b.title, 5, 60, "Titre"), description = str(b.description, 20, 300, "Description"), contact = str(b.contact, 8, 20, "Numéro de contact");
  if (!/^\+?[\d\s]+$/.test(contact)) throw fail(400, "Numéro de contact invalide.");
  const price = Math.trunc(+b.price), days = +b.days, fee = publicConfig().fees[days];
  if (!(price > 0 && price < 1e9)) throw fail(400, "Prix invalide.");
  if (!fee) throw fail(400, "Choisissez une durée.");
  if (!req.file) throw fail(400, "Ajoutez une photo de l'article.");
  const meta = await sharp(req.file.buffer).metadata().catch(() => { throw fail(400, "Image illisible."); });
  if (!["jpeg", "png", "webp"].includes(meta.format)) throw fail(400, "Photo JPG, PNG ou WebP seulement.");
  if (meta.width < 600 || meta.height < 600) throw fail(400, "Photo trop petite : 600 × 600 pixels minimum.");
  const text = checkText(`${title}\n${description}`), image = await checkImage(req.file.buffer);
  const refused = [...text.refused, ...image.refused];
  if (refused.length) throw fail(422, `Publicité refusée automatiquement : ${refused.join(", ")}. Ne payez pas pour ce contenu.`);
  const own = req.user.role === "admin";
  const pay = own ? {} : payment(b), file = `${randomBytes(12).toString("hex")}.jpg`;
  await sharp(req.file.buffer).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84 }).toFile(`${DATA}/uploads/${file}`);
  run("INSERT INTO ads(user_id,title,description,price,contact,image,days,fee,operator,phone,ref,flags) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    req.user.id, title, description, price, contact, file, days, own ? 0 : fee, pay.operator ?? null, pay.phone ?? null, pay.ref ?? null, [...text.flagged, ...image.flagged].join(", "));
  if (own) run("UPDATE ads SET status='approuvée', starts=?, ends=? WHERE image=?", Date.now(), Date.now() + days * 864e5, file);
  res.json({ ok: true });
});

const isLive = a => a.status === "approuvée" && a.ends > Date.now();
app.get("/api/uploads/:file", (req, res) => {
  const ad = get("SELECT * FROM ads WHERE image=?", req.params.file);
  if (!ad || !(isLive(ad) || req.user?.role === "admin" || req.user?.id === ad.user_id)) throw fail(404, "Image introuvable.");
  res.sendFile(ad.image, { root: `${DATA}/uploads` });
});
app.get("/api/sponsored", (req, res) => res.json(all("SELECT id,title,description,price,contact,image FROM ads WHERE status='approuvée' AND ends>? ORDER BY random()", Date.now())));
app.post("/api/ads/:id/:type", limit("events", 300), (req, res) => {
  const ad = get("SELECT * FROM ads WHERE id=?", req.params.id), type = req.params.type;
  if (ad && isLive(ad) && ["vue", "clic"].includes(type) && req.user?.id !== ad.user_id && req.user?.role !== "admin") {
    const day = new Date().toISOString().slice(0, 10);
    const visitor = createHash("sha256").update(`${day}|${req.ip}|${req.get("user-agent")}`).digest("hex").slice(0, 16);
    run("INSERT OR IGNORE INTO events VALUES(?,?,?,?)", ad.id, type, day, visitor);
  }
  res.json({ ok: true });
});
const withStats = ads => ads.map(a => a.status !== "approuvée" ? a : {
  ...a,
  stats: {
    vues: get("SELECT count(*) n FROM events WHERE ad_id=? AND type='vue'", a.id).n,
    clics: get("SELECT count(*) n FROM events WHERE ad_id=? AND type='clic'", a.id).n,
    jours: all("SELECT day, sum(type='vue') vues, sum(type='clic') clics FROM events WHERE ad_id=? GROUP BY day ORDER BY day DESC LIMIT 14", a.id).reverse(),
  },
});
app.get("/api/ads", need, (req, res) => res.json(withStats(all("SELECT * FROM ads WHERE user_id=? ORDER BY id DESC", req.user.id))));

app.get("/api/admin", admin, (req, res) => res.json({
  ads: withStats(all("SELECT a.*, u.email FROM ads a JOIN users u ON u.id=a.user_id ORDER BY a.status='en attente' DESC, a.id DESC")),
  orders: all("SELECT o.*, u.email, u.name FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.status='en attente' DESC, o.id DESC"),
  clients: get("SELECT count(*) n FROM users WHERE role='client'").n,
  settings: Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, setting(k)])),
  mailReady: !!mailUrl(), mailScript: mailScript(),
  banners: all("SELECT * FROM banners ORDER BY id DESC"),
  reviews: all("SELECT r.*, u.name, u.email FROM reviews r JOIN users u ON u.id=r.user_id ORDER BY r.status='en attente' DESC, r.id DESC"),
}));
app.post("/api/admin/settings", admin, (req, res) => {
  for (const key of Object.keys(DEFAULTS)) {
    if (typeof req.body[key] !== "string") continue;
    const value = req.body[key].trim().slice(0, 300);
    if (key === "mail_url" && value && !value.startsWith("https://script.google.com/")) throw fail(400, "Le lien doit commencer par https://script.google.com/");
    if (key.startsWith("fee_") && !(+value > 0)) throw fail(400, "Les tarifs doivent être des nombres positifs.");
    run("INSERT OR REPLACE INTO settings VALUES(?,?)", key, value);
  }
  res.json({ ok: true });
});
app.post("/api/admin/ads/:id", admin, (req, res) => {
  const ad = get("SELECT * FROM ads WHERE id=?", req.params.id);
  if (!ad) throw fail(404, "Publicité introuvable.");
  if (req.body.approve) {
    if (ad.status !== "en attente") throw fail(409, "Cette publicité a déjà été traitée.");
    run("UPDATE ads SET status='approuvée', starts=?, ends=?, note=NULL WHERE id=?", Date.now(), Date.now() + ad.days * 864e5, ad.id);
  } else run("UPDATE ads SET status='refusée', note=? WHERE id=?", str(req.body.note, 3, 200, "Motif du refus"), ad.id);
  res.json({ ok: true });
});
app.post("/api/admin/orders/:id", admin, (req, res) => {
  run("UPDATE orders SET status=? WHERE id=?", req.body.approve ? "paiement confirmé" : "refusée", req.params.id);
  res.json({ ok: true });
});

const bigUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } });
app.get("/api/banners", (req, res) => res.json(all("SELECT * FROM banners ORDER BY id DESC")));
app.get("/api/media/:file", (req, res) => {
  const banner = get("SELECT file FROM banners WHERE file=?", req.params.file);
  if (!banner) throw fail(404, "Fichier introuvable.");
  res.sendFile(banner.file, { root: `${DATA}/uploads` });
});
app.post("/api/admin/banners", admin, bigUpload.single("media"), async (req, res) => {
  const title = str(req.body.title, 2, 60, "Titre"), subtitle = str(req.body.subtitle, 0, 100, "Texte");
  if (!req.file) throw fail(400, "Ajoutez une photo ou une vidéo.");
  const video = req.file.buffer.subarray(4, 8).toString() === "ftyp" && req.file.mimetype === "video/mp4";
  const file = `${randomBytes(12).toString("hex")}.${video ? "mp4" : "jpg"}`;
  if (video) writeFileSync(`${DATA}/uploads/${file}`, req.file.buffer);
  else await sharp(req.file.buffer).rotate().resize(1920, 1080, { fit: "cover" }).jpeg({ quality: 88 }).toFile(`${DATA}/uploads/${file}`)
    .catch(() => { throw fail(400, "Envoyez une photo ou une vidéo MP4."); });
  run("INSERT INTO banners(title,subtitle,file,kind) VALUES(?,?,?,?)", title, subtitle, file, video ? "video" : "image");
  res.json({ ok: true });
});
app.post("/api/admin/banners/:id/delete", admin, (req, res) => { run("DELETE FROM banners WHERE id=?", req.params.id); res.json({ ok: true }); });

app.get("/api/reviews", (req, res) => res.json(all("SELECT r.rating, r.text, r.created, coalesce(u.first_name, u.name) name FROM reviews r JOIN users u ON u.id=r.user_id WHERE status='publié' ORDER BY r.id DESC LIMIT 30")));
app.post("/api/reviews", need, limit("reviews", 10), (req, res) => {
  const rating = +req.body.rating, text = str(req.body.text, 5, 300, "Commentaire");
  if (![1, 2, 3, 4, 5].includes(rating)) throw fail(400, "Choisissez une note de 1 à 5.");
  if (checkText(text).refused.length) throw fail(422, "Commentaire refusé : contenu interdit.");
  run("INSERT OR REPLACE INTO reviews(user_id,rating,text) VALUES(?,?,?)", req.user.id, rating, text);
  res.json({ ok: true });
});
app.post("/api/admin/reviews/:id", admin, (req, res) => {
  if (req.body.approve) run("UPDATE reviews SET status='publié' WHERE id=?", req.params.id);
  else run("DELETE FROM reviews WHERE id=?", req.params.id);
  res.json({ ok: true });
});

app.use(express.static("docs"));
app.use((error, req, res, next) => {
  const status = error.status || (error.code === "LIMIT_FILE_SIZE" ? 413 : 500);
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? "Erreur du serveur." : error.code === "LIMIT_FILE_SIZE" ? "Fichier trop lourd (photo : 4 Mo, vidéo : 40 Mo)." : error.message });
});
app.listen(PORT, "0.0.0.0", () => console.log(`ELIORA sur :${PORT}`));
