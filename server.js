import express from "express";
import multer from "multer";
import nodemailer from "nodemailer";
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
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

const products = JSON.parse(readFileSync("docs/products.json", "utf8"));
const OPERATORS = { orange: "Orange Money", mtn: "MTN MoMo", moov: "Moov Money", wave: "Wave" };
const DEFAULTS = { num_orange: "", num_mtn: "", num_moov: "", num_wave: "", fee_7: "2000", fee_15: "3500", fee_30: "6000", gmail_user: "", gmail_pass: "" };
const setting = key => get("SELECT value FROM settings WHERE key=?", key)?.value ?? DEFAULTS[key];
const mail = () => ({ user: process.env.GMAIL_USER || setting("gmail_user"), pass: process.env.GMAIL_APP_PASSWORD || setting("gmail_pass") });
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
  const name = str(req.body.name, 2, 60, "Nom"), key = emailKey(req.body.email);
  const email = String(req.body.email).trim().toLowerCase(), password = str(req.body.password, 8, 100, "Mot de passe");
  if (get("SELECT 1 FROM users WHERE email_key=?", key)) throw fail(409, "Un compte existe déjà avec ce Gmail. Connectez-vous.");
  const previous = get("SELECT sent FROM pending WHERE email_key=?", key);
  if (previous && Date.now() - previous.sent < 60e3) throw fail(429, "Un code vient d'être envoyé. Attendez une minute.");
  const code = String(randomInt(100000, 1000000)), { user, pass } = mail();
  if (user && pass) {
    try {
      await nodemailer.createTransport({ service: "gmail", auth: { user, pass } }).sendMail({
        from: `"ELIORA" <${user}>`, to: email, subject: `${code} : votre code de confirmation ELIORA`,
        text: `Bonjour ${name},\n\nVotre code de confirmation ELIORA est : ${code}\nIl est valable 15 minutes.\n\nSi vous n'avez rien demandé, ignorez ce message.`,
      });
    } catch (error) { console.error("Envoi e-mail :", error.code || error.message); throw fail(502, "L'e-mail n'a pas pu être envoyé. Réessayez plus tard."); }
  } else if (PROD) throw fail(503, "L'envoi d'e-mails n'est pas encore configuré.");
  run("INSERT OR REPLACE INTO pending VALUES(?,?,?,?,?,?,0,?)", key, name, email, hash(password), code, Date.now() + 15 * 60e3, Date.now());
  // Mode essai (hors production, Gmail non configuré) : le code est affiché à l'écran.
  res.json({ sent: !!(user && pass), testCode: user && pass ? undefined : code });
});

app.post("/api/verify", limit("verify", 20), (req, res) => {
  const key = emailKey(req.body.email), p = get("SELECT * FROM pending WHERE email_key=?", key);
  if (!p || p.expires < Date.now() || p.tries >= 5) throw fail(400, "Code expiré. Demandez-en un nouveau.");
  if (String(req.body.code).trim() !== p.code) { run("UPDATE pending SET tries=tries+1 WHERE email_key=?", key); throw fail(400, "Code incorrect."); }
  const { lastInsertRowid } = run("INSERT INTO users(name,email,email_key,pass) VALUES(?,?,?,?)", p.name, p.email, key, p.pass);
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
  const pay = payment(b), file = `${randomBytes(12).toString("hex")}.jpg`;
  await sharp(req.file.buffer).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84 }).toFile(`${DATA}/uploads/${file}`);
  run("INSERT INTO ads(user_id,title,description,price,contact,image,days,fee,operator,phone,ref,flags) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    req.user.id, title, description, price, contact, file, days, fee, pay.operator, pay.phone, pay.ref, [...text.flagged, ...image.flagged].join(", "));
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
  settings: { ...Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, setting(k)])), gmail_pass: undefined },
  mailReady: !!(mail().user && mail().pass),
}));
app.post("/api/admin/settings", admin, (req, res) => {
  for (const key of Object.keys(DEFAULTS)) {
    if (typeof req.body[key] !== "string" || (key === "gmail_pass" && !req.body[key])) continue;
    let value = req.body[key].trim().slice(0, 100);
    if (key === "gmail_pass") value = value.replaceAll(" ", "");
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

app.use(express.static("docs"));
app.use((error, req, res, next) => {
  const status = error.status || (error.code === "LIMIT_FILE_SIZE" ? 413 : 500);
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? "Erreur du serveur." : error.code === "LIMIT_FILE_SIZE" ? "Photo trop lourde : 4 Mo maximum." : error.message });
});
app.listen(PORT, "0.0.0.0", () => console.log(`ELIORA sur :${PORT}`));
