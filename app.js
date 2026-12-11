// Manuel du staff Requiem Apocalypse : déchiffrement côté navigateur, navigation, images en canevas filigranés.
const $ = (s, r = document) => r.querySelector(s);
const subtle = crypto.subtle;
const dec = new TextDecoder();
const enc = new TextEncoder();
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const store = {
  get(t, k) { try { return (t === "l" ? localStorage : sessionStorage).getItem(k); } catch { return null; } },
  set(t, k, v) { try { (t === "l" ? localStorage : sessionStorage).setItem(k, v); } catch { /* stockage bloqué : sans souvenir */ } },
  del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch { /* idem */ } },
};

let S = null; // { nom, roles, familles, roleNoms, polices, sections }
const cacheFichiers = new Map();

// ---------------------------------------------------------------- chiffrement
async function ouvrir(cleB64OuOctets, iv, ct) {
  const raw = typeof cleB64OuOctets === "string" ? unb64(cleB64OuOctets) : cleB64OuOctets;
  const k = await subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv }, k, ct));
}

async function fichier(ref) { // ref = { f, k } -> octets en clair (fichier publié : iv dérivé, voir construire.mjs)
  if (cacheFichiers.has(ref.f)) return cacheFichiers.get(ref.f);
  const p = (async () => {
    const r = await fetch("d/" + ref.f, { cache: "force-cache" });
    if (!r.ok) throw new Error("fichier absent " + ref.f);
    const ct = new Uint8Array(await r.arrayBuffer());
    // l'IV de chaque fichier est l'empreinte HMAC « iv: » : on l'a mis devant la clé à la construction
    return ouvrir(ref.k, ivDe(ref), ct);
  })();
  cacheFichiers.set(ref.f, p);
  return p;
}
const ivDe = (ref) => unb64(ref.i);

async function deriver(code, selB64, iter) {
  const norm = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const base = await subtle.importKey("raw", enc.encode(norm), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(selB64), iterations: iter }, base, 512));
  const hex = [...bits.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { id: hex, cle: b64(bits.slice(32, 64)) };
}

async function trousseau() {
  const r = await fetch("d/k.json", { cache: "no-store" });
  if (!r.ok) throw new Error("trousseau introuvable");
  return r.json();
}

async function ouvrirSession(ident) { // ident = { id, cle }
  const k = await trousseau();
  const e = k.m.find((x) => x.id === ident.id);
  if (!e) return null;
  return JSON.parse(dec.decode(await ouvrir(ident.cle, unb64(e.iv), unb64(e.ct))));
}

// ---------------------------------------------------------------- entrée
function montrerEntree(msg = "") {
  $("#appli").hidden = true;
  $("#entree").hidden = false;
  $("#erreur").textContent = msg;
  $("#code").focus();
}

$("#code").addEventListener("input", (e) => {
  const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  e.target.value = v.replace(/(.{4})(?=.)/g, "$1-");
});

$("#form-code").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.submitter || $("#form-code button");
  btn.disabled = true;
  $("#erreur").textContent = "";
  btn.textContent = "Vérification…";
  try {
    const k = await trousseau();
    const ident = await deriver($("#code").value, k.sel, k.iter);
    const s = await ouvrirSession(ident);
    if (!s) throw new Error("Code inconnu. Vérifie les caractères ou demande un nouveau code à Enzo.");
    store.set("s", "rq_i", JSON.stringify(ident));
    if ($("#garder").checked) store.set("l", "rq_i", JSON.stringify(ident));
    $("#code").value = "";
    demarrer(s);
  } catch (err) {
    $("#erreur").textContent = err.message.startsWith("Code") ? err.message : "Impossible d'ouvrir le manuel (" + err.message + ").";
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrer";
  }
});

$("#btn-sortir").addEventListener("click", () => {
  store.del("rq_i");
  S = null;
  cacheFichiers.clear();
  location.hash = "";
  montrerEntree();
});

// ---------------------------------------------------------------- appli
const lus = new Set(JSON.parse(store.get("l", "rq_lus") || "[]"));
const marquerLu = (id) => { lus.add(id); store.set("l", "rq_lus", JSON.stringify([...lus])); };

function demarrer(s) {
  S = s;
  S.sections.sort((a, b) => a.ordre - b.ordre || a.titre.localeCompare(b.titre, "fr"));
  $("#entree").hidden = true;
  $("#appli").hidden = false;
  $("#qui-nom").textContent = S.nom;
  chargerPolices();
  dessinerSommaire();
  route();
}

function famillesDe() {
  return S.familles.map(([id, titre]) => ({ id, titre, sections: S.sections.filter((x) => x.famille === id) }))
    .filter((f) => f.sections.length);
}

// minuscules sans accents : « teleport » trouve « Téléport »
const plat = (t) => String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const motsDe = (filtre) => plat(filtre).split(/\s+/).filter(Boolean);

function dessinerSommaire(filtre = "", texte = "") {
  const nav = $("#sommaire");
  const f = filtre.trim();
  const mots = motsDe(f);
  const garde = (x) => mots.every((m) => plat(x.titre + " " + x.resume + " " + x.mots).includes(m));
  let html = `<a class="som-accueil" href="#/">Accueil</a><a class="som-accueil som-jeux" href="#/mini-jeux">Mini-jeux à essayer</a>`;
  for (const fam of famillesDe()) {
    const sec = fam.sections.filter(garde);
    if (!sec.length) continue;
    html += `<div class="som-fam"><p class="som-fam-t">${esc(fam.titre)}</p><ul>`;
    for (const x of sec) html += `<li><a href="#/${x.id}" data-id="${x.id}" class="${lus.has(x.id) ? "lu" : ""}">${esc(x.titre)}${x.sim ? '<i class="pastille" title="Simulateur">essai</i>' : ""}</a></li>`;
    html += `</ul></div>`;
  }
  html += texte;
  if (f && !html.includes("som-fam")) html += `<p class="som-vide">${texte === null ? "Recherche dans le texte…" : `Rien ne correspond à « ${esc(filtre)} ».`}</p>`;
  nav.innerHTML = html;
  surligner();
}

// Recherche dans le texte des pages : index par page (blocs [ancre, titre, texte], voir construire.mjs), chargé à la 1re recherche
const indexTexte = new Map();
async function chargerIndex() {
  await Promise.all(S.sections.filter((x) => x.r && !indexTexte.has(x.id)).map(async (x) => {
    const blocs = JSON.parse(dec.decode(await fichier(x.r)));
    indexTexte.set(x.id, blocs.map(([ancre, titre, t]) => ({ ancre, titre, t, p: plat(titre + " \u0001 " + t) })));
  }));
}
function extrait(t, mot) {
  const p = plat(t);
  const i = p.length === t.length ? p.indexOf(mot) : -1;
  if (i < 0) return esc(t.slice(0, 110)) + (t.length > 110 ? "…" : "");
  const d = Math.max(0, t.lastIndexOf(" ", Math.max(0, i - 45)) + 1), fin = Math.min(t.length, i + mot.length + 70);
  return (d > 0 ? "…" : "") + esc(t.slice(d, i)) + "<mark>" + esc(t.slice(i, i + mot.length)) + "</mark>" + esc(t.slice(i + mot.length, fin)) + (fin < t.length ? "…" : "");
}
function resultatsTexte(filtre) {
  const mots = motsDe(filtre);
  const res = [];
  for (const sec of S.sections) for (const b of indexTexte.get(sec.id) || []) {
    if (!mots.every((m) => b.p.includes(m))) continue;
    const dansTitre = mots.every((m) => plat(b.titre).includes(m));
    res.push({ sec, b, rang: dansTitre ? 0 : 1 });
  }
  res.sort((x, y) => x.rang - y.rang);
  if (!res.length) return "";
  const MAX = 40;
  return `<div class="som-fam som-texte"><p class="som-fam-t">Dans le texte · ${res.length}${res.length > MAX ? ` (les ${MAX} premiers)` : ""}</p><ul>${res.slice(0, MAX).map(({ sec, b }) => {
    const ou = b.titre ? `${esc(sec.titre)} › ${esc(b.titre)}` : esc(sec.titre);
    const lieu = plat(b.titre).includes(mots[0]) || !b.t ? "" : `<span>${extrait(b.t, mots[0])}</span>`;
    return `<li><a href="#/${sec.id}${b.ancre ? "~" + encodeURIComponent(b.ancre) : ""}"><b>${ou}</b>${lieu}</a></li>`;
  }).join("")}</ul></div>`;
}
let tourRecherche = 0;
async function chercher(filtre) {
  const tour = ++tourRecherche;
  if (plat(filtre.trim()).length < 3) return dessinerSommaire(filtre);
  dessinerSommaire(filtre, null);
  try { await chargerIndex(); } catch { /* index illisible : la recherche reste sur les titres */ }
  if (tour === tourRecherche) dessinerSommaire(filtre, resultatsTexte(filtre));
}

const hashId = () => location.hash.replace(/^#\/?/, "").split("~")[0];
const hashAncre = () => decodeURIComponent(location.hash.split("~")[1] || "");

function surligner() {
  const id = hashId();
  for (const a of document.querySelectorAll("#sommaire a[data-id]")) a.classList.toggle("actif", a.dataset.id === id);
  $("#lien-jeux")?.classList.toggle("actif", id === "mini-jeux"); // absent si l'ancienne page est encore en cache
}

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let minuterieRecherche = 0;
$("#cherche").addEventListener("input", (e) => {
  clearTimeout(minuterieRecherche);
  dessinerSommaire(e.target.value, plat(e.target.value.trim()).length < 3 ? "" : null);
  minuterieRecherche = setTimeout(() => chercher(e.target.value), 220);
  if (e.target.value && !$("#sommaire").classList.contains("ouvert") && innerWidth < 900) basculerMenu(true);
});
function basculerMenu(ouvrir) {
  $("#sommaire").classList.toggle("ouvert", ouvrir);
  $("#btn-menu").setAttribute("aria-expanded", String(ouvrir));
}
$("#btn-menu").addEventListener("click", () => basculerMenu(!$("#sommaire").classList.contains("ouvert")));
$("#sommaire").addEventListener("click", (e) => { if (e.target.closest("a")) basculerMenu(false); });

addEventListener("hashchange", () => S && route());

let arretSim = [];
let pageOuverte = "";
function allerAncre() {
  const an = hashAncre();
  const el = an && document.getElementById(an);
  if (el) { el.scrollIntoView({ block: "start" }); el.classList.add("cible"); setTimeout(() => el.classList.remove("cible"), 1600); }
}
async function route() {
  const id = hashId();
  surligner();
  // même page, autre ancre : défiler sans recharger (les simulateurs restent ouverts)
  if (id && id === pageOuverte && document.querySelector("#page article")) return allerAncre();
  pageOuverte = "";
  arretSim.forEach((f) => { try { f(); } catch { /* simulateur déjà arrêté */ } });
  arretSim = [];
  const page = $("#page");
  if (!id) return accueil(page);
  if (id === "mini-jeux") return miniJeux(page);
  const sec = S.sections.find((x) => x.id === id);
  if (!sec) { page.innerHTML = `<div class="col"><h1 class="t1">Page introuvable</h1><p>Cette page n'existe pas ou ne fait pas partie de tes rôles.</p><p><a href="#/">Retour à l'accueil</a></p></div>`; return; }
  page.innerHTML = `<div class="col"><p class="chargement">Ouverture…</p></div>`;
  try {
    const { html, a, s } = JSON.parse(dec.decode(await fichier(sec)));
    if (hashId() !== id) return;
    const fam = S.familles.find(([f]) => f === sec.famille);
    const voisins = S.sections.filter((x) => x.famille === sec.famille);
    const i = voisins.indexOf(sec);
    page.innerHTML = `<article class="col art"><p class="fil">${esc(fam ? fam[1] : "")}</p>${html}
      <nav class="suite">${i > 0 ? `<a href="#/${voisins[i - 1].id}"><small>Précédent</small>${esc(voisins[i - 1].titre)}</a>` : "<span></span>"}
      ${i < voisins.length - 1 ? `<a class="d" href="#/${voisins[i + 1].id}"><small>Suivant</small>${esc(voisins[i + 1].titre)}</a>` : ""}</nav></article>`;
    page.focus({ preventScroll: true });
    pageOuverte = id;
    scrollTo(0, 0);
    figures(page, a);
    await simulateurs(page, a, s);
    marquerLu(id);
    allerAncre();
    const lien = $(`#sommaire a[data-id="${id}"]`);
    if (lien) lien.classList.add("lu");
  } catch (err) {
    page.innerHTML = `<div class="col"><h1 class="t1">Erreur</h1><p>Cette page n'a pas pu être ouverte : ${esc(err.message)}.</p></div>`;
  }
}

// Toutes les pages qui ont un simulateur (mini-jeux et menus à essayer), par famille
function miniJeux(page) {
  const fams = famillesDe().map((f) => ({ ...f, sections: f.sections.filter((x) => x.sim) })).filter((f) => f.sections.length);
  const n = fams.reduce((t, f) => t + f.sections.length, 0);
  page.innerHTML = `<div class="col accueil">
    <p class="fil">Manuel du staff</p>
    <h1 class="t1">Mini-jeux à essayer</h1>
    <p class="chapo">${n} page${n > 1 ? "s" : ""} avec un simulateur : les mini-jeux et les menus du serveur, reproduits avec les vrais écrans du jeu. Tout se joue ici, rien n'est envoyé au serveur.</p>
    ${fams.map((f) => `<section class="bloc-fam"><h2 class="t2">${esc(f.titre)}</h2><ol class="liste-sec">${f.sections.map((x) =>
      `<li><a href="#/${x.id}" class="${lus.has(x.id) ? "lu" : ""}"><b>${esc(x.titre)}</b>${x.resume ? `<span>${esc(x.resume)}</span>` : ""}<i class="pastille">essai</i></a></li>`).join("")}</ol></section>`).join("")}
  </div>`;
  scrollTo(0, 0);
}

function accueil(page) {
  const fams = famillesDe();
  const total = S.sections.length;
  const nbLus = S.sections.filter((x) => lus.has(x.id)).length;
  const roles = S.roles.map((r) => S.roleNoms[r] || r).join(", ") || "Tronc commun";
  const sims = S.sections.filter((x) => x.sim);
  page.innerHTML = `<div class="col accueil">
    <p class="fil">Manuel du staff</p>
    <h1 class="t1">Salut ${esc(S.nom)}.</h1>
    <p class="chapo">Tout ce qui tourne sur Requiem Apocalypse, expliqué pour le staff : ce que fait chaque système, comment le joueur s'en sert, ce que tu dois vérifier. Les mini-jeux se jouent ici, avec les vraies images du jeu.</p>
    <dl class="fiche">
      <div><dt>Tes accès</dt><dd>${esc(roles)}</dd></div>
      <div><dt>Pages</dt><dd>${total}</dd></div>
      <div><dt>Lues</dt><dd>${nbLus} / ${total}</dd></div>
      <div><dt>Simulateurs</dt><dd>${sims.length}</dd></div>
    </dl>
    <div class="jauge"><span style="width:${total ? Math.round((nbLus * 100) / total) : 0}%"></span></div>
    ${fams.map((f) => `<section class="bloc-fam"><h2 class="t2">${esc(f.titre)}</h2><ol class="liste-sec">${f.sections.map((x) =>
      `<li><a href="#/${x.id}" class="${lus.has(x.id) ? "lu" : ""}"><b>${esc(x.titre)}</b>${x.resume ? `<span>${esc(x.resume)}</span>` : ""}${x.sim ? '<i class="pastille">essai</i>' : ""}</a></li>`).join("")}</ol></section>`).join("")}
  </div>`;
  scrollTo(0, 0);
}

// ---------------------------------------------------------------- images protégées
function filigrane(ctx, w, h, force = 1) {
  const txt = `${S.nom} · staff Requiem · ${new Date().toLocaleDateString("fr-FR")}`;
  ctx.save();
  ctx.globalAlpha = 0.075 * force;
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1;
  const t = Math.max(11, Math.round(Math.min(w, h) / 26));
  ctx.font = `600 ${t}px "Roboto Condensed", sans-serif`;
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.42);
  const pasX = ctx.measureText(txt).width + t * 3;
  const pasY = t * 4.2;
  const R = Math.hypot(w, h);
  for (let y = -R; y < R; y += pasY) for (let x = -R + ((y / pasY) % 2) * (pasX / 2); x < R; x += pasX) { ctx.strokeText(txt, x, y); ctx.fillText(txt, x, y); }
  ctx.restore();
}

const bitmaps = new Map();
async function bitmap(a, nom) {
  if (!a[nom]) throw new Error("image non autorisée : " + nom);
  if (!bitmaps.has(nom)) bitmaps.set(nom, fichier(a[nom]).then((o) => createImageBitmap(new Blob([o]))));
  return bitmaps.get(nom);
}

function peindre(canvas, bmp, largeurCss) {
  const r = devicePixelRatio || 1;
  const w = Math.round(largeurCss);
  const h = Math.round((w * bmp.height) / bmp.width);
  canvas.width = Math.round(w * r);
  canvas.height = Math.round(h * r);
  canvas.style.aspectRatio = `${bmp.width} / ${bmp.height}`;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  filigrane(ctx, canvas.width, canvas.height);
}

function figures(racine, a) {
  // vidéos : <figure data-v="x.mp4"> ; filigrane posé par-dessus (canevas transparent)
  for (const el of racine.querySelectorAll("[data-v]")) {
    const v = document.createElement("video");
    Object.assign(v, { controls: true, muted: true, loop: true, playsInline: true, preload: "metadata" });
    v.setAttribute("controlslist", "nodownload noplaybackrate");
    v.disablePictureInPicture = true;
    v.className = "vid";
    const voile = document.createElement("canvas");
    voile.className = "vid-voile";
    const boite = document.createElement("div");
    boite.className = "vid-boite";
    boite.append(v, voile);
    el.prepend(boite);
    if (el.dataset.l && !el.querySelector("figcaption")) el.insertAdjacentHTML("beforeend", `<figcaption>${esc(el.dataset.l)}</figcaption>`);
    if (!a[el.dataset.v]) { el.classList.add("img-ko"); continue; }
    fichier(a[el.dataset.v]).then((o) => {
      v.src = URL.createObjectURL(new Blob([o], { type: "video/mp4" }));
      const peindreVoile = () => { const r = devicePixelRatio || 1; voile.width = boite.clientWidth * r; voile.height = boite.clientHeight * r; filigrane(voile.getContext("2d"), voile.width, voile.height); };
      v.addEventListener("loadedmetadata", peindreVoile);
      new ResizeObserver(peindreVoile).observe(boite);
    }).catch(() => el.classList.add("img-ko"));
  }
  for (const el of racine.querySelectorAll("[data-a]:not([data-sim])")) {
    const nom = el.dataset.a;
    const c = document.createElement("canvas");
    c.className = "img";
    c.setAttribute("role", "img");
    c.setAttribute("aria-label", el.dataset.l || el.getAttribute("alt") || "");
    el.prepend(c);
    if (el.dataset.l && !el.querySelector("figcaption")) el.insertAdjacentHTML("beforeend", `<figcaption>${esc(el.dataset.l)}</figcaption>`);
    bitmap(a, nom).then((bmp) => {
      const larg = () => c.clientWidth || el.clientWidth || 600;
      peindre(c, bmp, larg());
      new ResizeObserver(() => peindre(c, bmp, larg())).observe(el);
      c.addEventListener("click", () => loupe(bmp, el.dataset.l || ""));
    }).catch(() => el.classList.add("img-ko"));
  }
}

function loupe(bmp, legende) {
  const L = $("#loupe");
  const c = $("canvas", L);
  L.hidden = false;
  $("p", L).textContent = legende;
  const larg = Math.min(innerWidth * 0.94, (innerHeight * 0.86 * bmp.width) / bmp.height);
  peindre(c, bmp, larg);
  $(".loupe-fermer", L).focus();
}
$("#loupe").addEventListener("click", (e) => { if (e.target.tagName !== "CANVAS") $("#loupe").hidden = true; });
addEventListener("keydown", (e) => { if (e.key === "Escape") $("#loupe").hidden = true; });

// Pas de menu « Enregistrer l'image », pas de glisser-déposer sur le contenu protégé.
addEventListener("contextmenu", (e) => { if (e.target.closest("canvas, .sim, .art figure")) e.preventDefault(); });
addEventListener("dragstart", (e) => { if (e.target.closest(".art, .loupe")) e.preventDefault(); });

// ---------------------------------------------------------------- polices du jeu
async function chargerPolices() {
  for (const [nom, ref] of Object.entries(S.polices || {})) {
    try {
      const f = new FontFace(nom.includes("light") ? "MetronLight" : "Metron", await fichier(ref));
      document.fonts.add(await f.load());
    } catch { /* police du jeu indisponible : les simulateurs prennent Roboto Condensed */ }
  }
}

// ---------------------------------------------------------------- simulateurs
// Bouton « Agrandir » commun : le simulateur occupe tout l'écran (plein écran du navigateur, paysage sur téléphone ;
// sans plein écran, sur iPhone, il couvre la page), l'écran du jeu calé sur la hauteur restante.
function agrandissable(el) {
  const cadre = el.querySelector(".sim-cadre"), cv = cadre?.querySelector("canvas");
  if (!cv || el.querySelector(".sim-agrandir")) return;
  const btn = document.createElement("button");
  btn.className = "sim-agrandir sim-btn";
  btn.type = "button";
  const etiquette = (oui) => { btn.textContent = btn.dataset.aideNom = oui ? "Réduire" : "Agrandir"; btn.dataset.aide = oui ? "Revient à la page (touche Échap aussi)." : "Ouvre le simulateur en plein écran : l'écran du jeu à sa vraie taille sur un PC ; sur téléphone, tourne-le en paysage. Rien à voir avec le jeu lui-même."; };
  etiquette(false);
  const barre = el.querySelector(".sim-barre");
  if (barre) barre.appendChild(btn); else { btn.classList.add("sur-cadre"); cadre.appendChild(btn); }
  const caler = () => {
    if (!el.classList.contains("agrandi")) { cadre.style.width = ""; el.style.removeProperty("--l-sim"); return; }
    // deux passes : la barre de commandes change de hauteur quand sa largeur suit celle de l'écran du jeu
    for (let passe = 0; passe < 2; passe++) {
      let autour = 24;
      // écran bas (téléphone en paysage) : l'écran du jeu prend toute la hauteur, les commandes passent dessous (CSS order)
      if (innerHeight >= 500) for (const c of el.children) if (c !== cadre && !c.hidden && getComputedStyle(c).position !== "absolute") autour += c.offsetHeight + parseFloat(getComputedStyle(c).marginTop) + parseFloat(getComputedStyle(c).marginBottom);
      const w = Math.max(280, Math.min(el.clientWidth - 24, (innerHeight - autour - 8) * (cv.width / cv.height)));
      cadre.style.width = w + "px";
      el.style.setProperty("--l-sim", w + "px");
    }
  };
  const fermer = () => { el.classList.remove("agrandi"); document.documentElement.classList.remove("sim-ouverte"); etiquette(false); caler(); };
  btn.addEventListener("click", async () => {
    if (el.classList.contains("agrandi")) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return fermer();
    }
    el.classList.add("agrandi");
    document.documentElement.classList.add("sim-ouverte");
    etiquette(true);
    try { await el.requestFullscreen?.({ navigationUI: "hide" }); await screen.orientation?.lock?.("landscape"); } catch { /* pas de plein écran (iPhone) ou pas de verrou : la page couverte suffit */ }
    caler();
  });
  const plein = () => { if (!document.fullscreenElement && el.classList.contains("agrandi")) fermer(); else caler(); };
  const echap = (e) => { if (e.key === "Escape" && el.classList.contains("agrandi")) fermer(); };
  document.addEventListener("fullscreenchange", plein);
  addEventListener("resize", caler);
  addEventListener("keydown", echap);
  arretSim.push(() => {
    if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
    fermer();
    document.removeEventListener("fullscreenchange", plein); removeEventListener("resize", caler); removeEventListener("keydown", echap);
  });
}

async function simulateurs(racine, a, s) {
  const libs = new Map();
  const charger = async (nom) => {
    if (!s[nom]) throw new Error("module absent : " + nom);
    if (!libs.has(nom)) libs.set(nom, fichier(s[nom]).then((o) => {
      const url = URL.createObjectURL(new Blob([o], { type: "text/javascript" }));
      return import(url).finally(() => URL.revokeObjectURL(url));
    }));
    return libs.get(nom);
  };
  for (const el of racine.querySelectorAll("[data-sim]")) {
    const nom = el.dataset.sim;
    el.classList.add("sim");
    el.innerHTML = `<p class="chargement">Chargement du simulateur…</p>`;
    try {
      const mod = await charger(nom);
      el.innerHTML = "";
      const api = {
        nom: S.nom,
        bitmap: (n) => bitmap(a, n),
        octets: (n) => (a[n] ? fichier(a[n]) : Promise.reject(new Error("non autorisé " + n))),
        json: async (n) => JSON.parse(dec.decode(await api.octets(n))),
        url: async (n) => URL.createObjectURL(new Blob([await api.octets(n)])),
        lib: (n) => charger(n),
        filigrane,
        auDemontage: (f) => arretSim.push(f),
      };
      await mod.default(el, api);
      agrandissable(el);
    } catch (err) {
      el.innerHTML = `<p class="erreur">Simulateur indisponible : ${esc(err.message)}</p>`;
    }
  }
}

// ---------------------------------------------------------------- lancement
(async () => {
  // banc local du relais (navigateur.mjs) : session en clair tirée de RELAIS\, jamais publiée ; sans effet sur le vrai site
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname) && /[?&]banc\b/.test(location.search)) {
    const r = await fetch("_banc/RELAIS/banc_session.json", { cache: "no-store" });
    if (r.ok) return demarrer(await r.json());
  }
  const ident = store.get("s", "rq_i") || store.get("l", "rq_i");
  if (!ident) return montrerEntree();
  try {
    const s = await ouvrirSession(JSON.parse(ident));
    if (!s) { store.del("rq_i"); return montrerEntree("Ton accès a changé : entre ton code à nouveau."); }
    demarrer(s);
  } catch {
    montrerEntree();
  }
})();
