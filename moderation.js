// Détection des contenus sensibles : texte (listes de termes) et images (modèle nsfwjs).
import sharp from "sharp";
import * as tf from "@tensorflow/tfjs";
import * as nsfw from "nsfwjs";

// « refus » : rejet immédiat. « revue » : signalé à l'administrateur.
const RULES = {
  "contenu sexuel": { refus: "porno|pornographie|xxx|sexe|sexuel|sexuelle|escort|prostitution|nudes?|viagra", revue: "sexy|lingerie|intime|massage" },
  "armes": { refus: "arme a feu|pistolet|fusil|kalachnikov|ak47|munitions?|explosifs?|grenade", revue: "couteau|machette|poignard" },
  "drogues": { refus: "cocaine|heroine|cannabis|chanvre indien|ecstasy|tramadol|drogues?", revue: "medicaments?|pilules?|alcool|cigarettes?|chicha|tabac" },
  "violence ou haine": { refus: "tuer|meurtre|terroris\\w*|sale (noir|blanc|arabe)|negro", revue: "sang|combat" },
  "arnaque": { refus: "argent facile|doubler (votre|ton) argent|gains? garantis?|pyramide|marabout|faux billets?|fausse monnaie", revue: "investissement|crypto\\w*|pari\\w*|casino|loterie|credit" },
  "contrefaçon": { refus: "contrefacon|replique|imitation de marque", revue: "gucci|louis vuitton|chanel|dior|rolex|nike|adidas|iphone" },
};
const normalize = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[@4]/g, "a").replace(/0/g, "o").replace(/[1!]/g, "i").replace(/3/g, "e").replace(/[$5]/g, "s")
  .replace(/\b(\p{L})[\s.\-_*]+(?=\p{L}\b)/gu, "$1"); // « p o r n o » → « porno »

export function checkText(text) {
  // Deux lectures : avec et sans le remplacement des chiffres (pour « ak47 »).
  const variants = [normalize(text), text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()];
  const refused = [], flagged = [];
  for (const [category, { refus, revue }] of Object.entries(RULES)) {
    const has = list => variants.some(v => new RegExp(`\\b(${list})\\b`).test(v));
    if (has(refus)) refused.push(category);
    else if (has(revue)) flagged.push(category);
  }
  if (/(https?:\/\/|www\.|\.com\b|\.net\b|(\d[\s.-]?){8,})/i.test(text)) refused.push("lien ou numéro dans le texte");
  return { refused, flagged };
}

let model;
export async function checkImage(buffer) {
  model ??= nsfw.load("MobileNetV2");
  const { data } = await sharp(buffer).resize(224, 224, { fit: "cover" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const tensor = tf.tensor3d(new Uint8Array(data), [224, 224, 3], "int32");
  try {
    const p = Object.fromEntries((await (await model).classify(tensor)).map(x => [x.className, x.probability]));
    const explicit = p.Porn + p.Hentai;
    return {
      refused: explicit > 0.6 ? ["image explicite"] : [],
      flagged: explicit <= 0.6 && (explicit > 0.2 || p.Sexy > 0.5) ? ["image à vérifier"] : [],
    };
  } finally { tensor.dispose(); }
}
