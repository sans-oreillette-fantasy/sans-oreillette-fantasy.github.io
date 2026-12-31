/* ============================================================
   Interface : routeur + vues
   Routes : #/  #/nouveau  #/rejoindre/:code  #/draft/:id  #/resultats/:id  #/reglages/:id  #/saison  #/archives  #/courses  #/courses/:id  #/coureurs  #/coureuses  #/favoris
   ============================================================ */
(function () {
  'use strict';

  var L = window.CFLogic;
  var S = window.CFStore;
  var CFG = window.CF_CONFIG;
  var F = window.CFFeed;
  var O = window.CFOnline;
  var state = S.init(window.CF_SEED_RIDERS);
  var app = document.getElementById('app');
  var cleanup = null;

  document.getElementById('brandName').textContent = CFG.brand;
  document.title = CFG.brand;
  var ICONES = {      // pictogrammes neutres
    bulle: '<path d="M4 5h16v11H11l-5 4v-4H4z"/>',
    casque: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>'
  };
  function linkIcon(k) {
    if (ICONES[k]) return '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' + ICONES[k] + '</svg>';
    return k ? '<img src="' + esc(k) + '" alt="" width="26" height="26">' : '';
  }
  document.getElementById('links').innerHTML = (CFG.liens || []).length ? '<p>Retrouve le podcast Sans Oreillette</p><div class="pod-links">' + CFG.liens.map(function (x) {
    return '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener">' + linkIcon(x[2]) + esc(x[0]) + '</a>'; }).join('') + '</div>' : '';
  document.getElementById('mention').textContent = CFG.mention || '';

  /* ---------- Outils ---------- */

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._h);
    toast._h = setTimeout(function () { t.classList.remove('show'); }, 3400);
  }

  function fmtTime(s) {
    s = Math.max(0, s);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // Boîte de confirmation intégrée à la page (confirm() est bloqué dans certains contextes)
  function ask(message, okLabel) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><p>' + esc(message) + '</p>' +
        '<div class="modal-actions"><button class="btn ghost small" data-no>Annuler</button>' +
        '<button class="btn small" data-yes>' + esc(okLabel || 'Confirmer') + '</button></div></div>';
      function close(v) { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') close(false); }
      ov.addEventListener('click', function (e) {
        if (e.target === ov || e.target.closest('[data-no]')) close(false);
        else if (e.target.closest('[data-yes]')) close(true);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(ov);
      ov.querySelector('[data-yes]').focus();
    });
  }

  // Même boîte, avec plusieurs choix : options = [[valeur, libellé, explication]]
  function choose(message, options, closeLabel) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true"><p>' + esc(message) + '</p>' +
        options.map(function (o) { return '<button class="choice" data-v="' + esc(o[0]) + '"><strong>' + esc(o[1]) + '</strong><span>' + esc(o[2]) + '</span></button>'; }).join('') +
        '<div class="modal-actions"><button class="btn ghost small" data-v="">' + esc(closeLabel || 'Continuer le draft') + '</button></div></div>';
      function close(v) { document.removeEventListener('keydown', onKey); ov.remove(); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') close(''); }
      ov.addEventListener('click', function (e) {
        var b = e.target.closest('[data-v]');
        if (b) close(b.getAttribute('data-v')); else if (e.target === ov) close('');
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(ov);
    });
  }

  // Demande un texte court ; renvoie '' si annulé
  function askText(message, placeholder) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<form class="modal-box"><p>' + esc(message) + '</p><input type="text" maxlength="40" placeholder="' + esc(placeholder) + '">' +
        '<div class="modal-actions"><button type="button" class="btn ghost small" data-no>Annuler</button><button class="btn small">Ajouter</button></div></form>';
      function close(v) { ov.remove(); resolve(v); }
      ov.onclick = function (e) { if (e.target === ov || e.target.closest('[data-no]')) close(''); };
      ov.onkeydown = function (e) { if (e.key === 'Escape') close(''); };
      $('form', ov).onsubmit = function (e) { e.preventDefault(); close($('input', ov).value.trim()); };
      document.body.appendChild(ov); $('input', ov).focus();
    });
  }

  /* ---------- Partage ---------- */

  function copy(text, done) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(done); }, function () { window.prompt('Copie ce texte :', text); });
  }

  // Fenêtre de partage : WhatsApp, Messenger, SMS, e-mail… Le message contient déjà le lien.
  function share(title, text, url) {
    var phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent), full = text + '\n' + url, e = encodeURIComponent;
    var links = [['WhatsApp', 'https://wa.me/?text=' + e(full)],
      ['Messenger', phone ? 'fb-messenger://share/?link=' + e(url) : 'https://www.messenger.com/'],
      ['Telegram', 'https://t.me/share/url?url=' + e(url) + '&text=' + e(text)]]
      .concat(phone ? [['SMS', 'sms:?&body=' + e(full)]] : [], [['E-mail', 'mailto:?subject=' + e(title) + '&body=' + e(full)]]);
    var ov = document.createElement('div');
    ov.className = 'modal';
    ov.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true" aria-label="Partager"><h3>Partager</h3><pre class="share-text">' + esc(full) + '</pre><div class="share-grid">' +
      links.map(function (x) { return '<a class="btn small" data-app="' + x[0] + '" target="_blank" rel="noopener" href="' + esc(x[1]) + '">' + x[0] + '</a>'; }).join('') +
      '<button class="btn small" data-copy>Copier le message</button>' + (navigator.share ? '<button class="btn small" data-more>Autres applis…</button>' : '') +
      '</div><div class="modal-actions"><button class="btn ghost small" data-no>Fermer</button></div></div>';
    function close() { document.removeEventListener('keydown', onKey); ov.remove(); }
    function onKey(k) { if (k.key === 'Escape') close(); }
    ov.onclick = function (ev) {
      var t = ev.target;
      if (t === ov || t.closest('[data-no]')) return close();
      if (t.closest('[data-copy]')) return copy(full, 'Message copié : colle-le où tu veux.');
      if (t.closest('[data-more]')) return navigator.share({ title: title, text: text, url: url }).catch(function () {});
      // Messenger n'accepte pas de message tout prêt : on le copie, il reste à le coller
      if (t.closest('[data-app="Messenger"]')) copy(full, 'Message copié : colle-le dans Messenger.');
    };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
  }

  function shareStage(l, k) {
    var r = L.stageRecap(l, k); if (!r) return;
    function pts(n) { return n + ' pts'; }
    var top = r.day.filter(function (d) { return d.pts === r.day[0].pts; }), out = ['🚴 ' + r.nom + ' – ' + l.nom + (l.course ? ' (' + l.course + ')' : '')];
    if (r.day[0].pts > 0) out.push('⭐ Du jour : ' + top.map(function (d) { return d.player; }).join(' et ') + ', +' + pts(r.day[0].pts));
    if (r.best) out.push('💪 Meilleur coureur : ' + r.best.rider + ' pour ' + r.best.player + ', ' + pts(r.best.pts) + (r.best.mult !== 1 ? ' (×' + r.best.mult + ')' : ''));
    out.push(r.newLeader ? '👑 ' + r.leader + ' prend la tête !' : '👑 ' + r.leader + (k ? ' reste en tête' : ' en tête'));
    if (r.climber) out.push('📈 ' + r.climber.player + ' gagne ' + r.climber.up + ' places');
    out.push('', 'Classement :'); r.table.forEach(function (t) { out.push(t.pos + '. ' + t.player + ' : ' + t.total); });
    share(r.nom + ' – ' + l.nom, out.join('\n'), l.online ? inviteLink(l) + '/classement' : siteLink(''));
  }

  function siteLink(hash) { return location.href.split('#')[0] + hash; }

  /* ---------- Favoris : liste ordonnée de noms, propre à chaque compte ---------- */

  function favs() { return (state.favs = Array.isArray(state.favs) ? state.favs : []); }
  function favIndex(nom) {
    var k = L.normName(nom), f = favs();
    for (var i = 0; i < f.length; i++) if (L.normName(f[i]) === k) return i;
    return -1;
  }
  function saveFavs() {
    S.save();
    if (!O.ready() || !O.user()) return;
    state.favsDirty = true; clearTimeout(saveFavs.t);
    saveFavs.t = setTimeout(function () {
      O.rpc('cf_favs', { p_data: favs() }).then(function (r) { if (!r.error) { state.favsDirty = false; S.save(); } }).catch(function () {});
    }, 800);
  }
  function toggleFav(nom) {
    var i = favIndex(nom);
    if (i >= 0) favs().splice(i, 1);
    else if (favs().length >= 200) return toast('200 favoris maximum.');
    else favs().push(nom);
    saveFavs();
  }
  function loadFavs() {
    if (!O.ready() || !O.user()) return;
    if (state.favsDirty) return saveFavs();
    O.rpc('cf_favs', {}).then(function (r) {
      if (!r || !Array.isArray(r.liste) || state.favsDirty) return;
      state.favs = r.liste.filter(function (x) { return typeof x === 'string'; }).slice(0, 200); S.save();
    }).catch(function () {});
  }
  function star(nom) {
    var on = favIndex(nom) >= 0;
    return '<button type="button" class="star' + (on ? ' on' : '') + '" data-fav="' + esc(nom) + '" aria-pressed="' + on + '" aria-label="Favori : ' + esc(nom) + '">' + (on ? '★' : '☆') + '</button>';
  }

  // Catégorie d'un coureur : celle du lobby, sinon celle de la liste générale (connue plus tard)
  var catCache = null;
  function catOf(r) {
    if (r.categorie && r.categorie !== 'Autre') return r.categorie;
    if (!catCache || catCache.src !== state.riders) {
      catCache = { src: state.riders, by: {} };
      state.riders.forEach(function (x) { catCache.by[L.normName(x.nom)] = x.categorie; });
    }
    return catCache.by[L.normName(r.nom)] || 'Autre';
  }

  /* ---------- Courses disponibles ---------- */

  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function dm(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); }
  function raceType(c) { return c.gt ? 'gt' : c.oneday ? 'jour' : 'etapes'; }

  function raceOptions(cs) {
    var t = today();
    function opt(c) {
      var when = c.start ? ' · ' + dm(c.start) + (c.end !== c.start ? ' → ' + dm(c.end) : '') : '';
      return '<option value="' + esc(c.id) + '">' + esc(c.nom + when) + '</option>';
    }
    var next = cs.filter(function (c) { return !c.end || c.end >= t; });
    var past = cs.filter(function (c) { return c.end && c.end < t; }).reverse();
    return (next.length ? '<optgroup label="En cours et à venir">' + next.map(opt).join('') + '</optgroup>' : '') +
      (past.length ? '<optgroup label="Terminées (pour tester)">' + past.map(opt).join('') + '</optgroup>' : '');
  }

  /* Sexe, niveau et qualité des données d'une course */
  var NIVEAUX = [['WT', 'WorldTour'], ['Pro', 'ProSeries'], ['.1', 'Continental .1'], ['.2', 'Continental .2']];
  var ETATS = { complet: ['🟢', 'Résultats complets'], partiel: ['🟡', 'Résultats partiels'], calendrier: ['🔴', 'Pas de résultat automatique'] };
  function nivName(c) { return (NIVEAUX.filter(function (n) { return n[0] === (c.niv || 'WT'); })[0] || ['', ''])[1]; }
  function sexeOf(c) { return c && c.sexe === 'F' ? 'F' : 'H'; }
  // Course finie : ce qu'on a. Course à venir : ce qu'on avait à l'édition précédente.
  function quality(c, cs) {
    if (ETATS[c.etat]) return { k: c.etat, ic: ETATS[c.etat][0], txt: ETATS[c.etat][1] };
    var y = Number(c.id.slice(0, 4)), old = cs.filter(function (x) { return x.id === (y - 1) + c.id.slice(4); })[0];
    if (!old || !ETATS[old.etat]) return { k: 'avenir', ic: '⚪', txt: 'À venir' };
    return { k: old.etat, ic: ETATS[old.etat][0], txt: 'À venir. En ' + (y - 1) + ' : ' + ETATS[old.etat][1].toLowerCase() };
  }
  function filterRaces(cs, f) {
    var q = norm((f.q || '').trim());
    return cs.filter(function (c) {
      return sexeOf(c) === f.sexe && (q ? norm(c.nom).indexOf(q) >= 0 : !f.niv || (c.niv || 'WT') === f.niv);
    });
  }
  function raceFilter() { return { sexe: state.raceSexe === 'F' ? 'F' : 'H', niv: 'WT', q: '' }; }
  function filterHTML(f) {
    return '<div class="race-filt"><select data-rf="sexe" aria-label="Hommes ou femmes"><option value="H">Hommes</option><option value="F"' + (f.sexe === 'F' ? ' selected' : '') + '>Femmes</option></select>' +
      '<select data-rf="niv" aria-label="Niveau"><option value="">Tous les niveaux</option>' + NIVEAUX.map(function (n) { return '<option value="' + n[0] + '"' + (n[0] === f.niv ? ' selected' : '') + '>' + n[1] + '</option>'; }).join('') + '</select>' +
      '<input type="search" data-rf="q" placeholder="Rechercher une course…" aria-label="Rechercher une course" autocomplete="off"></div>';
  }
  function bindFilter(box, f, redraw) {
    box.oninput = function (e) {
      var k = e.target.getAttribute('data-rf'); if (!k) return;
      f[k] = e.target.value; if (k === 'sexe') { state.raceSexe = f.sexe; S.save(); }
      redraw();
    };
    box.onkeydown = function (e) { if (e.key === 'Enter') e.preventDefault(); };
  }
  /* Liste déroulante des courses avec ses filtres. sticky : la course enregistrée reste toujours dans la liste. */
  function raceSelect(sel, cs, current, head, tail, sticky) {
    var f = raceFilter(), cur = cs.filter(function (c) { return c.id === current; })[0], box = document.createElement('div');
    if (cur) { f.sexe = sexeOf(cur); f.niv = cur.niv || 'WT'; }
    box.innerHTML = filterHTML(f); box = box.firstChild; sel.parentNode.insertBefore(box, sel);
    function draw(keep) {
      var list = filterRaces(cs, f), has = cs.filter(function (c) { return c.id === keep; })[0];
      if (has && list.indexOf(has) < 0) list = [has].concat(list);
      sel.innerHTML = head + raceOptions(list) + tail;
      if (keep !== undefined) sel.value = has ? keep : '';
    }
    bindFilter(box, f, function () {
      var was = sel.value, kept = !was || (sticky && was === current) || filterRaces(cs, f).some(function (c) { return c.id === was; });
      draw(kept ? was : head ? '' : undefined);
      if (sel.value !== was && sel.onchange) sel.onchange();
    });
    draw(cur ? current : head ? '' : undefined);
  }

  /* Coller la startlist d'une page web. Le navigateur interdit au site d'ouvrir une autre page : c'est le joueur qui copie.
     Le collage garde les liens de la page, plus fiables que le texte pour distinguer équipes et coureurs. */
  function rowsFromHTML(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), rows = [];
    (function walk(n) {
      if (n.nodeType === 3) { if (n.nodeValue.trim()) rows.push({ t: n.nodeValue, k: '' }); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName)) return;
      var h = n.tagName === 'A' ? n.getAttribute('href') || '' : '', k = /(^|\/)rider\//.test(h) ? 'coureur' : /(^|\/)team\//.test(h) ? 'equipe' : '';
      if (k) { if (n.textContent.trim()) rows.push({ t: n.textContent, k: k }); return; }
      Array.prototype.forEach.call(n.childNodes, walk);
    })(doc.body);
    return rows.some(function (r) { return r.k === 'coureur'; }) ? rows : [];
  }
  /* Classement copié d'une page web : le tableau qui a le plus de lignes « place + coureur » */
  function resultFromHTML(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), best = [];
    Array.prototype.forEach.call(doc.querySelectorAll('table'), function (t) {
      var out = [], seen = {};
      Array.prototype.forEach.call(t.querySelectorAll('tr'), function (tr) {
        var cell = tr.querySelector('td,th'), m = /^\s*(\d{1,3})[.)]?\s*$/.exec(cell ? cell.textContent : ''), a = null;
        Array.prototype.forEach.call(tr.querySelectorAll('a[href]'), function (x) { if (!a && /(^|\/)rider\//.test(x.getAttribute('href'))) a = x; });
        if (!m || !a || seen[m[1]]) return;
        seen[m[1]] = true;
        out.push({ rank: Number(m[1]), nom: a.textContent.replace(/\s+/g, ' ').trim(), alt: a.getAttribute('href').split(/[?#]/)[0].split('rider/')[1].split('/')[0].replace(/-/g, ' ') });
      });
      if (out.length > best.length && out[0].rank === 1) best = out;
    });
    return best;
  }

  /* ---------- Cyclingflash : cadres gratuits (résultats et partants) ----------
     Leur adresse = nom de la course + « -we » pour les femmes + année. Si elle est fausse, un lien collé la remplace. */
  var FLASH = { 'milan-san-remo': 'milano-sanremo', 'tour-of-flanders-men-s-race': 'ronde-van-vlaanderen', 'tour-of-flanders-women-s-race': 'ronde-van-vlaanderen-we', 'tour-of-flanders-women': 'ronde-van-vlaanderen-we' };
  function flashGuess(c) {
    var y = c.id.slice(0, 4), k = c.id.slice(5);
    if (FLASH[k]) return FLASH[k] + '-' + y;
    var nom = c.page ? c.page.replace(/^\d{4}\s/, '') : c.nom.replace(/\s*\d{4}(\s*\(femmes\))?$/, '');
    nom = nom.replace(/\s*\([^)]*\)/g, '').replace(/['’]/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return nom + (sexeOf(c) === 'F' ? '-we' : '') + '-' + y;
  }
  function flashSlug(v) { var m = /^https?:\/\/(?:www\.)?cyclingflash\.com\/(?:[a-z]{2}\/)?(?:embed\/)?race\/([a-z0-9-]{3,120})(?:[\/?#]|$)/i.exec(String(v).trim()); return m ? m[1].toLowerCase() : ''; }
  // l : le lobby, si on est dans un lobby (le lien corrigé par un admin sert alors à tous les joueurs)
  function flashOf(c, l) { return (l && l.flash) || (state.flash || {})[c.id] || flashGuess(c); }
  /* ProCyclingStats : un simple lien, rien n'est lu là-bas. Adresse connue pour les grandes courses hommes, sinon une recherche sur leur site. */
  var PCS = {}; ('tour-down-under uae-tour omloop-het-nieuwsblad strade-bianche paris-nice tirreno-adriatico volta-a-catalunya gent-wevelgem dwars-door-vlaanderen paris-roubaix amstel-gold-race ' +
    'la-fleche-wallonne liege-bastogne-liege tour-de-romandie giro-d-italia tour-de-suisse tour-de-france tour-de-pologne renewi-tour vuelta-a-espana il-lombardia tour-of-guangxi bretagne-classic ' +
    'cadel-evans-great-ocean-road-race:great-ocean-race milan-san-remo:milano-sanremo e3-saxo-classic:e3-harelbeke tour-of-flanders-men-s-race:ronde-van-vlaanderen tour-of-the-basque-country:itzulia-basque-country ' +
    'eschborn-frankfurt:Eschborn-Frankfurt clasica-de-san-sebastian:san-sebastian hamburg-cyclassics:cyclassics-hamburg bretagne-classic-ouest-france:bretagne-classic ' +
    'grand-prix-cycliste-de-quebec:gp-quebec grand-prix-cycliste-de-montreal:gp-montreal').split(' ').forEach(function (x) { var p = x.split(':'); PCS[p[0]] = p[1] || p[0]; });
  function pcsSlug(v) { var m = /^https?:\/\/(?:www\.)?procyclingstats\.com\/race\/([a-z0-9-]{2,120}\/\d{4})(?:[\/?#]|$)/i.exec(String(v).trim()); return m ? m[1].toLowerCase() : ''; }
  function pcsLink(c, l) {
    var y = c.id.slice(0, 4), known = (l && l.pcs) || (state.pcs || {})[c.id] || (PCS[c.id.slice(5)] && PCS[c.id.slice(5)] + '/' + y);
    return known ? 'https://www.procyclingstats.com/race/' + known : 'https://www.google.com/search?q=' + encodeURIComponent('site:procyclingstats.com/race ' + c.nom);
  }
  function flashBox(box, c, l, open) {
    var tab = 'result', slug = flashOf(c, l);
    box.innerHTML = '<div class="tools race-links"><span>Voir la course sur</span><a class="btn small ghost" data-ln="cf" target="_blank" rel="noopener">Cyclingflash ↗</a><a class="btn small ghost" data-ln="pcs" target="_blank" rel="noopener">ProCyclingStats ↗</a></div>' +
      '<details class="panel flash"' + (open ? ' open' : '') + '><summary>Résultats et partants (Cyclingflash)</summary><div class="seg"><button type="button" data-ft="result" class="on">Résultats</button><button type="button" data-ft="startlist">Partants</button></div>' +
      '<div class="flash-in"></div><div class="flash-fix"><p class="hint">Cadre vide ou mauvaise course ? Trouve la course sur <a href="https://cyclingflash.com/calendar" target="_blank" rel="noopener">cyclingflash.com</a> et colle son lien. Tu peux aussi coller ici le bon lien ProCyclingStats :</p>' +
      '<div class="inline-form"><input type="url" placeholder="https://cyclingflash.com/race/…" aria-label="Lien Cyclingflash ou ProCyclingStats"><button type="button" class="btn small ghost">Utiliser</button></div></div></details>';
    var d = $('details', box);
    function draw() {
      $('[data-ln=cf]', box).href = 'https://cyclingflash.com/race/' + slug;
      $('[data-ln=pcs]', box).href = pcsLink(c, l);
      if (!d.open) return;
      $('.flash-in', box).innerHTML = '<iframe title="' + (tab === 'result' ? 'Résultats' : 'Partants') + ' de ' + esc(c.nom) + ' par Cyclingflash" loading="lazy" src="https://cyclingflash.com/embed/race/' + slug + '/' + tab + '?theme=transparent-light&utm_source=embed&utm_medium=iframe"></iframe>' +
        '<p class="hint">Données : <a href="https://cyclingflash.com/race/' + slug + '/' + tab + '" target="_blank" rel="noopener">Cyclingflash</a></p>';
    }
    d.ontoggle = draw; draw();
    $$('[data-ft]', box).forEach(function (b) { b.onclick = function () { tab = b.getAttribute('data-ft'); $$('[data-ft]', box).forEach(function (x) { x.classList.toggle('on', x === b); }); draw(); }; });
    $('.flash-fix .btn', box).onclick = function () {
      var v = $('.flash-fix input', box).value, s = flashSlug(v), ps = pcsSlug(v);
      if (ps) {
        state.pcs = state.pcs || {}; state.pcs[c.id] = ps;
        if (l && isHost(l)) { l.pcs = ps; persist(l); } else S.save();
        draw(); return toast('Lien ProCyclingStats enregistré' + (l && isHost(l) ? ' pour tout le lobby.' : ' sur cet appareil.'));
      }
      if (!s) return toast('Colle le lien d’une course de cyclingflash.com ou procyclingstats.com.');
      slug = s; state.flash = state.flash || {}; state.flash[c.id] = s;
      if (l && isHost(l)) { l.flash = s; persist(l); } else S.save();
      draw(); toast('Lien enregistré' + (l && isHost(l) ? ' pour tout le lobby.' : ' sur cet appareil.'));
    };
  }

  function pasteBox(box, done) {
    box.innerHTML = '<ol class="paste-steps"><li>Ouvre la page de la startlist (ProCyclingStats par exemple).<div class="inline-form"><input type="url" data-pl="url" placeholder="Colle son lien ici : https://…" aria-label="Lien de la startlist"><button type="button" class="btn small ghost" data-pl="open">Ouvrir la page</button></div></li>' +
      '<li>Sur cette page : <strong>Ctrl+A</strong> (tout sélectionner), puis <strong>Ctrl+C</strong> (copier).</li>' +
      '<li>Clique dans ce cadre, puis <strong>Ctrl+V</strong> (coller) :<textarea data-pl="txt" aria-label="Startlist copiée" placeholder="Colle ici"></textarea></li></ol><p class="hint" data-pl="info" role="status"></p>';
    var get = function (k) { return $('[data-pl=' + k + ']', box); };
    function link(v) { return /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : ''; }
    function read(list, raw) {
      if (link(raw)) { get('url').value = link(raw); get('txt').value = ''; get('info').textContent = 'C’est le lien de la page : clique sur « Ouvrir la page », puis copie son contenu.'; return; }
      get('info').textContent = !raw.trim() ? '' : list.length < 2 ? 'Aucun coureur reconnu : copie bien toute la page de la startlist.' : list.length + ' coureurs lus.';
      if (!raw.trim() || list.length > 1) done(raw.trim() ? list : null);
    }
    get('open').onclick = function () { var u = link(get('url').value); if (u) window.open(u, '_blank', 'noopener'); else toast('Colle d’abord le lien complet, avec https://'); };
    get('url').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); get('open').click(); } };
    get('txt').onpaste = function (e) {
      var html = e.clipboardData && e.clipboardData.getData('text/html'), list = html ? L.readStartlist(rowsFromHTML(html)) : [];
      if (list.length < 2) return;                       // pas de liens : le texte sera lu normalement
      e.preventDefault(); this.value = list.map(function (r) { return (r.num ? r.num + ' ' : '') + r.nom + ' · ' + r.equipe; }).join('\n'); read(list, this.value);
    };
    get('txt').oninput = function () { read(L.parseStartlist(this.value), this.value); };
  }
  // Partants rangés par équipe, avec spécialité et points
  function startTable(riders) {
    var teams = {};
    riders.forEach(function (r) { (teams[r.equipe] = teams[r.equipe] || []).push(r); });
    return '<div class="start-grid">' + Object.keys(teams).sort().map(function (t) {
      return '<div><h3>' + esc(t) + '</h3>' + teams[t].map(function (r) {
        return '<p class="start-r"><span>' + esc(r.nom) + (catOf(r) !== 'Autre' ? ' <small class="muted">' + esc(catOf(r)) + '</small>' : '') + '</span><small>' + esc(r.points_base) + ' pts</small></p>'; }).join('') + '</div>';
    }).join('') + '</div>';
  }

  /* Les coureuses ont leur propre liste, chargée seulement si besoin */
  var women = null;
  function loadWomen() {
    return women ? Promise.resolve(women) : F.women().then(function (d) { return (women = L.ridersFromFeed((d && d.coureurs) || [], [], true)); }).catch(function () { return []; });
  }
  function ridersFor(raceId) { return (state.raceF || {})[raceId] ? loadWomen() : Promise.resolve(state.riders); }

  function loadRaces() {
    return F.index().then(function (i) {
      var cs = ((i && i.courses) || []).filter(function (c) { return c.page || c.niv; });
      // Dates de fin gardées sur l'appareil : elles servent à ranger les lobbies finis
      if (cs.length) { state.raceEnds = {}; cs.forEach(function (c) { if (c.end) state.raceEnds[c.id] = c.end; });
        state.raceF = {}; cs.forEach(function (c) { if (c.sexe === 'F') state.raceF[c.id] = 1; }); S.save(); }
      return cs;
    }).catch(function () { return []; });
  }

  /* ---------- Archives ----------
     Un lobby part aux archives 7 jours après la fin de la course (et du draft), pour laisser le temps de voir le résultat.
     Un admin peut l'y mettre ou l'en sortir à la main (l.archive), pour tous les joueurs. */
  var ARCHIVE_DAYS = 7;
  function isArchived(l) {
    if (typeof l.archive === 'boolean') return l.archive;
    var end = (state.raceEnds || {})[l.raceId], last = l.picks[l.picks.length - 1];
    if (!end || !last || !L.isDone(l) || l.status === 'attente') return false;
    return Date.now() - Math.max(new Date(end + 'T23:59:59').getTime(), Number(last.at) || 0) > ARCHIVE_DAYS * 864e5;
  }
  function setArchive(l, on) {
    return (l.online ? pull(l) : Promise.resolve()).then(function () {
      if (!isHost(l)) { toast('Réservé aux admins du lobby.'); return; }
      l.archive = on; persist(l); toast(on ? '« ' + l.nom + ' » est dans les archives.' : '« ' + l.nom + ' » est de retour dans tes lobbies.');
    }).catch(function () { toast(OFFLINE); });
  }

  // Dernière version en ligne d'un lobby, puis derniers résultats de sa course
  function freshen(l) {
    return (l.online ? pull(l).catch(function () {}) : Promise.resolve()).then(function () { return l.raceId ? F.race(l.raceId).catch(function () { return { id: l.raceId }; }) : null; }).then(function (d) {
      if (!d) return;
      var before = JSON.stringify(l.courses);
      L.syncRace(l, d);
      if (JSON.stringify(l.courses) !== before) { if (isOwner(l)) persist(l); else S.save(); }
    }).catch(function () {});
  }

  function nth(i) { return (i + 1) + (i ? 'e' : 'er'); }

  /* Barème en tableaux : une ligne par place, une colonne par catégorie.
     edit = true : cases modifiables, avec ajout/retrait de catégories et de places. */
  function rulesTables(rules, custom, edit) {
    var cats = L.catsOf(rules, custom);
    return Object.keys(L.RULE_GROUPS).map(function (g) {
      var cs = cats.filter(function (c) { return c.g === g; });
      if (!cs.length) return '';
      var n = Math.max.apply(null, cs.map(function (c) { return rules[c.k].length; }).concat(1));
      var rows = '';
      for (var i = 0; i < n; i++) {
        rows += '<tr><th scope="row">' + nth(i) + '</th>' + cs.map(function (c) {
          var v = rules[c.k][i];
          return '<td>' + (edit
            ? '<input type="text" inputmode="decimal" data-k="' + c.k + '" data-i="' + i + '" value="' + esc(v === undefined ? '' : v) + '" aria-label="' + esc(c.label + ', ' + nth(i)) + '">'
            : (v ? esc(v) : '<span class="muted">–</span>')) + '</td>';
        }).join('') + '</tr>';
      }
      return '<h4 class="rt-title">' + esc(L.RULE_GROUPS[g]) + '</h4><div class="table-wrap"><table class="rt"><thead><tr><th>Place</th>' + cs.map(function (c) {
        return '<th>' + esc(c.label) + '<small>' + (c.auto ? 'auto' : c.first ? '1er auto' : 'à la main') + '</small>' +
          (edit ? '<button type="button" class="link danger" data-rmcat="' + c.k + '" aria-label="Retirer ' + esc(c.label) + '">retirer</button>' : '') + '</th>';
      }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (edit ? '<div class="tools"><button type="button" class="btn small ghost" data-addcat="' + g + '">+ Catégorie</button><button type="button" class="btn small ghost" data-addrow="' + g + '">+ Place</button></div>' : '');
    }).join('');
  }

  function multsTable(n, get) {
    // Regroupe les choix voisins qui ont le même multiplicateur : « 1er à 4e : ×1 »
    var out = [], a = 0;
    for (var i = 1; i <= n; i++) {
      if (i < n && get(i) === get(a)) continue;
      out.push('<tr><th scope="row">' + (i - 1 === a ? nth(a) + ' choix' : nth(a) + ' au ' + nth(i - 1) + ' choix') + '</th><td>×' + esc(get(a)) + '</td></tr>');
      a = i;
    }
    return '<table class="rt rt-small"><tbody>' + out.join('') + '</tbody></table>';
  }

  // Règles des points, lisibles par tous les joueurs
  function rulesHTML(l) {
    var r = L.rulesOf(l), first = (r.etape || r.course || r.cg || [0])[0], last = l.maxPicks - 1, k = L.multAt(l, last);
    return '<h4 class="rt-title">Multiplicateur selon l’ordre de tes choix</h4>' + multsTable(l.maxPicks, function (i) { return L.multAt(l, i); }) +
      rulesTables(r, l.customCats, false) +
      '<p class="hint">Exemple : ton ' + nth(last) + ' choix gagne ' + (r.etape ? 'une étape' : 'la course') + ' = ' + first + ' × ' + k + ' = <strong>' + Math.round(first * k * 100) / 100 + ' points</strong>. ' +
      '« Auto » : importé tout seul. « 1er auto » : le porteur du maillot est importé, les places suivantes s’ajoutent dans la page Classement, comme tout ce qui est « à la main ».</p>';
  }

  function readFile(file, cb) {
    var fr = new FileReader();
    fr.onload = function () { cb(String(fr.result || '')); };
    fr.readAsText(file);
  }

  function findLobby(id) {
    for (var i = 0; i < state.lobbies.length; i++) if (state.lobbies[i].id === id) return state.lobbies[i];
    return null;
  }

  /* ---------- Multijoueur ----------
     l.online = { code, version, host, seat, seats } : ce que ce compte a le droit de faire, jamais envoyé.
     L'hôte enregistre tout le lobby ; les autres n'envoient que leurs choix. */

  var ERR = {
    introuvable: 'Ce lobby n’existe pas ou a été supprimé.', pris: 'Cette place est déjà prise par un autre compte.',
    joueur: 'Ce joueur n’est pas dans le lobby.', tour: 'Trop tard : le tour est déjà passé.', ferme: 'Le draft n’est pas ouvert.',
    interdit: 'Ce n’est pas ton tour, ou pas ta place.', coureur: 'Coureur inconnu.', deja: 'Ce coureur vient d’être pris.',
    equipe: 'Aucune équipe avec ce code.', trop: 'Limite atteinte (50 membres par équipe, 20 équipes par personne).', nom: 'Écris un nom.',
    membre: 'Tu ne fais pas partie de cette équipe.', droits: 'Tu n’as pas les droits pour faire ça.',
    clos: 'Trop tard : les pronostics sont fermés.', place: 'Il faut être joueur de ce lobby.',
    absent: 'Ce joueur doit d’abord rejoindre le lobby avec son compte.', role: 'Seul le créateur du lobby peut faire ça.',
    version: 'Le lobby a changé entre-temps : vérifie et recommence.', invalide: 'Enregistrement refusé.'
  };
  var OFFLINE = 'Connexion impossible. Vérifie ta connexion internet et réessaie.';

  // isHost : créateur ou admin. isOwner : créateur seulement.
  function isHost(l) { return !l.online || !!l.online.host; }
  function isOwner(l) { return !l.online || !!(l.online.owner === undefined ? l.online.host : l.online.owner); }
  // Droits et places renvoyés par la base (absents d'une base pas encore mise à jour)
  function meta(on, r) {
    on.seats = r.seats || []; on.host = !!r.host; on.seat = r.seat || null;
    on.owner = r.owner === undefined ? on.host : !!r.owner; on.admins = r.admins || null; on.creator = r.creator || null;
    on.pronoDone = r.pronos_faits || []; on.pronoMine = r.prono_moi || null; on.pronos = O.cleanPronos(r.pronos); on.pronoShut = !!r.pronos;
    on.invited = r.invited || []; on.invite = r.invite || null; on.team = r.team || null;
    return on;
  }
  function shared(l) { var c = Object.assign({}, l); delete c.online; return c; }

  function adopt(l, d, version) {
    var on = l.online;
    O.clean(d);
    Object.keys(l).forEach(function (k) { delete l[k]; });
    Object.assign(l, d); l.online = on; on.version = version; on.rev = (on.rev || 0) + 1;
    S.save();
  }

  // Va chercher la dernière version. Renvoie true si le lobby a changé.
  function pull(l) {
    var on = l.online;
    if (on.busy || on.dirty) return Promise.resolve(false);
    return O.rpc('cf_get', { p_code: on.code, p_version: on.version || 0 }).then(function (r) {
      if (!r) { on.gone = true; throw new Error('gone'); }
      function sig() { return on.host + '|' + on.admins + '|' + on.invited + '|' + on.pronoDone + '|' + on.pronoShut; }
      var was = sig(); meta(on, r);
      var moved = was !== sig();
      if (moved) on.rev = (on.rev || 0) + 1;
      if (!r.data || on.busy || on.dirty || r.version < on.version) { takePronos(l); return moved; }      // réponse en retard : ignorée
      adopt(l, r.data, r.version); takePronos(l);
      return true;
    });
  }
  // Pronostics dévoilés à la fermeture : le créateur les range dans le lobby, pour que les stats d'équipe les voient aussi
  function takePronos(l) {
    var on = l.online; if (!on.pronos || on.busy || on.dirty) return;
    l.pronos = on.pronos;
    if (isOwner(l) && !l.pronoSaved) { l.pronoSaved = true; persist(l); }
  }

  // À appeler après toute modification d'un lobby par l'hôte
  function persist(l) {
    S.save();
    if (!l.online || !l.online.host) return;
    l.online.dirty = true;
    clearTimeout(persist['t' + l.id]);
    persist['t' + l.id] = setTimeout(function () { push(l); }, 500);
  }
  function push(l) {
    var on = l.online;
    if (on.busy) return;
    on.busy = true; on.dirty = false;
    O.rpc('cf_save', { p_code: on.code, p_version: on.version, p_data: shared(l) }).then(function (r) {
      on.busy = false;
      if (r.ok) { on.version = r.version; S.save(); if (on.dirty) push(l); else if (l.status === 'draft') O.push.ping(on.code); return; }
      on.dirty = false; toast(ERR[r.error] || 'Enregistrement refusé.');
      on.version = 0; pull(l).then(route).catch(function () {});
    }).catch(function () {
      on.busy = false; on.dirty = true;
      toast('Hors ligne : nouvel essai dans quelques secondes.');
      setTimeout(function () { if (on.dirty) push(l); }, 5000);
    });
  }

  // Écoute les changements tant que la page est affichée. onChange(changed) à chaque lecture réussie.
  function watch(l, ms, onChange) {
    // on.rev change à chaque nouveauté reçue, même lue par une autre partie du site entre-temps
    var stop = false, t = null, down = false, rev = l.online.rev || 0;
    function loop() {
      if (stop) return;
      (document.hidden ? Promise.resolve(null) : pull(l)).then(function (c) {
        if (stop) return;
        if (down) { down = false; toast('Connexion rétablie.'); }
        if (c === null) return;
        c = (l.online.rev || 0) !== rev; rev = l.online.rev || 0; onChange(c);
      }).catch(function () {
        if (stop) return;
        if (l.online.gone) { stop = true; return gone(l); }
        if (!down) { down = true; toast('Connexion perdue, nouvel essai…'); }
      }).then(function () { if (!stop) t = setTimeout(loop, down ? 5000 : ms); });
    }
    loop();
    return function () { stop = true; clearTimeout(t); };
  }

  function gone(l) {
    state.lobbies = state.lobbies.filter(function (x) { return x !== l; }); S.save();
    toast('Ce lobby a été supprimé par son créateur.'); location.hash = '#/';
  }

  function removeLobby(l) {
    function local() { state.lobbies = state.lobbies.filter(function (x) { return x.id !== l.id; }); S.save(); }
    if (!l.online) { local(); return Promise.resolve(true); }
    return O.rpc(isOwner(l) ? 'cf_delete' : 'cf_leave', { p_code: l.online.code }).then(function () { local(); return true; })
      .catch(function () { toast(OFFLINE); return false; });
  }

  function claim(l, pid) {
    var on = l.online;
    return O.rpc('cf_join', { p_code: on.code, p_player: pid }).then(function (r) {
      if (!r.ok) { toast(ERR[r.error] || 'Refusé.'); return false; }
      on.seat = pid; S.save(); return true;
    }).catch(function () { toast(OFFLINE); return false; });
  }

  function inviteLink(l) { return siteLink('#/rejoindre/' + l.online.code); }
  function shareInvite(l) {
    share(l.nom, '🚴 Rejoins mon lobby « ' + l.nom + ' »' + (l.course ? ' (' + l.course + ')' : '') + ' sur ' + CFG.brand + '.\nCode : ' + l.online.code, inviteLink(l));
  }
  function shareRanking(l) {
    var text = '🏆 ' + l.nom + (l.course ? ' – ' + l.course : '') + '\n' + L.scores(l).map(function (r) { return r.rank + '. ' + pseudoOf(l, r.playerId) + ' : ' + r.total + ' pts'; }).join('\n');
    share('Classement ' + l.nom, text, l.online ? inviteLink(l) + '/classement' : siteLink(''));
  }

  var AV_COLORS = ['#6B1A2B', '#0f766e', '#a16207', '#4338ca', '#be123c', '#4d7c0f', '#7c3aed', '#b45309', '#0369a1', '#9d174d', '#3f6212', '#575757'];

  function pseudoOf(l, pid) {
    var p = l.players.filter(function (x) { return x.id === pid; })[0];
    return p ? p.pseudo : '?';
  }

  function initials(name) {
    var parts = String(name).trim().split(/\s+/);
    var s = parts.length > 1 ? parts[0][0] + parts[1][0] : String(name).slice(0, 2);
    return s.toUpperCase();
  }

  function avatar(l, pid, size) {
    var p = l.players.filter(function (x) { return x.id === pid; })[0] || { pseudo: '?', avatar: '' };
    var idx = Math.max(0, l.order.indexOf(pid));
    var img = p.avatar ? '<img src="' + esc(p.avatar) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '';
    return '<span class="av" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.42) +
      'px;background:' + AV_COLORS[idx % AV_COLORS.length] + '" title="' + esc(p.pseudo) + '">' + esc(initials(p.pseudo)) + img + '</span>';
  }

  function statusBadge(l) {
    if (l.status === 'attente') return '<span class="badge">Salle d’attente</span>';
    return L.isDone(l)
      ? '<span class="badge done">Draft terminé</span>'
      : '<span class="badge">En cours · ' + l.picks.length + '/' + L.totalPicks(l) + '</span>';
  }

  /* ---------- Routeur ---------- */

  function route() {
    if (cleanup) { cleanup(); cleanup = null; }
    var parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    window.scrollTo(0, 0);
    $$('.top nav a').forEach(function (a) {
      a.classList.toggle('on', a.getAttribute('data-nav') === (parts[0] === 'coureurs' || parts[0] === 'coureuses' || parts[0] === 'favoris' ? 'coureurs' : parts[0] === 'courses' ? 'courses' : parts[0] === 'saison' ? 'saison' : parts[0] === 'equipe' ? 'equipe' : parts[0] === 'compte' ? 'compte' : ''));
    });
    drawAccount();
    if (O.ready() && !O.user()) return viewLogin();
    if (parts[0] === 'compte') return viewAccount();
    if (!parts.length) return viewHome();
    if (parts[0] === 'nouveau') return parts[1] === 'course' ? viewNew('', parts[2]) : viewNew(parts[1]);
    if (parts[0] === 'courses') return parts[1] ? viewRace(parts[1]) : viewRaces();
    if (parts[0] === 'coureuses') return viewWomen();
    if (parts[0] === 'archives') return viewArchives();
    if (parts[0] === 'equipe') return parts[1] === 'rejoindre' ? viewTeamJoin(parts[2] || '') : viewTeam(parts[1], parts[2]);
    if (parts[0] === 'saison') return viewSeason(parts[1]);
    if (parts[0] === 'rejoindre') return viewJoin(parts[1] || '', parts[2]);
    if (parts[0] === 'favoris') return viewFavs(parts[1]);
    if (parts[0] === 'reglages' && parts[1]) return viewSettings(parts[1]);
    if (parts[0] === 'coureurs') return viewRiders();
    if (parts[0] === 'draft' && parts[1]) return viewDraft(parts[1]);
    if (parts[0] === 'resultats' && parts[1]) return viewResults(parts[1]);
    viewNotFound();
  }

  function viewNotFound() {
    app.innerHTML = '<div class="empty"><h3>Page introuvable</h3><p>Ce lobby n’existe plus ou le lien est incorrect.</p><a class="btn" href="#/">Retour à l’accueil</a></div>';
  }

  /* ============================================================
     COMPTE
     ============================================================ */
  var AUTH_ERR = {
    invalid_credentials: 'E-mail ou mot de passe incorrect.', user_already_exists: 'Un compte existe déjà avec cet e-mail : connecte-toi.',
    email_exists: 'Un compte existe déjà avec cet e-mail : connecte-toi.', weak_password: 'Mot de passe trop simple : choisis-en un plus long.',
    same_password: 'C’est déjà ton mot de passe actuel.', email_address_invalid: 'Cette adresse e-mail n’est pas acceptée.', validation_failed: 'Vérifie l’adresse e-mail.',
    signup_disabled: 'Les inscriptions sont fermées. Demande à l’organisateur.', over_request_rate_limit: 'Trop d’essais : attends quelques minutes.',
    over_email_send_rate_limit: 'Trop d’e-mails envoyés : réessaie dans une heure.',
    email_address_not_authorized: 'Le site ne peut pas encore envoyer d’e-mail à cette adresse. Préviens l’organisateur.',
    otp_expired: 'Ce lien n’est plus valable : demande un nouvel e-mail.',
    session: 'Ta session a expiré : reconnecte-toi.'
  };
  function authError(e) { return AUTH_ERR[e.code] || (e.status ? 'Refusé : ' + e.message : OFFLINE); }

  function notifError(e) {
    return e.code === 'refus' ? 'Notifications bloquées : autorise-les pour ce site dans les réglages du navigateur.'
      : e.code === 'fonction' ? 'Les notifications ne sont pas encore installées (étape 7 du tutoriel Supabase).'
      : e.status === 404 ? 'Il faut relancer le texte SQL dans Supabase (étape 3 du tutoriel).' : 'Impossible d’activer les notifications sur cet appareil.';
  }
  // Petit bouton « Me prévenir », affiché seulement si l'appareil sait le faire et ne le fait pas déjà
  function bell(box) {
    if (!box || !O.push.ok()) return;
    O.push.active().then(function (on) {
      if (on || !box.isConnected) return;
      box.insertAdjacentHTML('beforeend', '<button type="button" class="btn ghost small" id="bell">🔔 Me prévenir à mon tour</button>');
      $('#bell').onclick = function () {
        var b = this; b.disabled = true;
        O.push.on().then(function () { b.remove(); toast('C’est activé sur cet appareil.'); }).catch(function (e) { b.disabled = false; toast(notifError(e)); });
      };
    });
  }

  function drawAccount() {
    var nav = $('.top nav'), u = O.ready() ? O.user() : null, a = $('#navAccount');
    $('.top nav [data-nav=equipe]').style.display = O.ready() ? '' : 'none';
    nav.style.display = O.ready() && !u ? 'none' : '';
    if (a) a.remove();
    if (u) {
      nav.insertAdjacentHTML('beforeend', '<a href="#/compte" id="navAccount" data-nav="compte"' + (/^#\/compte/.test(location.hash) ? ' class="on"' : '') + ' title="Mon compte">' + esc(initials(u.pseudo)) + '</a>');
    }
  }

  // Mot de passe avec un bouton pour l'afficher
  function passHTML(id, attrs) {
    return '<span class="pass"><input type="password" id="' + id + '" ' + attrs + '><button type="button" data-eye="' + id + '" aria-pressed="false">Afficher</button></span>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-eye]'); if (!b) return;
    var i = document.getElementById(b.getAttribute('data-eye')), on = i.type === 'password';
    i.type = on ? 'text' : 'password'; b.textContent = on ? 'Masquer' : 'Afficher'; b.setAttribute('aria-pressed', on); i.focus();
  });

  function viewLogin() {
    app.onclick = null;
    var up = false;      // la connexion d'abord ; un bouton mène à la création de compte
    function render() {
      app.innerHTML = '<section class="panel login"><img class="logo-big" src="logo.png" alt="Logo Sans Oreillette" width="128" height="128"><h1>' + (up ? 'Créer mon compte' : 'Se connecter') + '</h1>' +
        '<p class="sub">' + (/equipe\/rejoindre/.test(location.hash) ? 'Tu es invité dans une équipe ! ' : /rejoindre/.test(location.hash) ? 'Tu es invité à un draft ! ' : '') + 'Il faut un compte pour entrer sur le site.</p>' +
        '<form id="lf">' + (up ? '<div class="field"><label for="a_pseudo">Pseudo</label><input type="text" id="a_pseudo" required maxlength="24" autocomplete="nickname"></div>' : '') +
        '<div class="field"><label for="a_email">E-mail</label><input type="email" id="a_email" required autocomplete="email"></div>' +
        '<div class="field"><label for="a_pass">Mot de passe</label>' + passHTML('a_pass', 'required minlength="' + (up ? 8 : 1) + '" autocomplete="' + (up ? 'new-password' : 'current-password') + '"') +
        (up ? '<p class="hint">8 caractères minimum. N’utilise pas celui de ta boîte mail.</p>' : '') + '</div>' +
        '<p class="form-err" id="a_err" role="alert"></p><button class="btn">' + (up ? 'Créer mon compte' : 'Se connecter') + '</button></form>' +
        '<div class="swap-box"><p>' + (up ? 'Tu as déjà un compte ?' : 'Première fois ici ?') + '</p><button type="button" class="btn ghost" id="swap">' + (up ? 'Se connecter' : 'Créer un compte') + '</button></div>' +
        '<p class="hint">' + (up ? 'Ton e-mail sert seulement à te connecter. Tu peux supprimer ton compte à tout moment.' : '<button class="link" id="forgot">Mot de passe oublié ?</button>') + '</p></section>';
      if ($('#forgot')) $('#forgot').onclick = function () { viewForgot($('#a_email').value); };
      $('#swap').onclick = function () { var m = $('#a_email').value; up = !up; render(); $('#a_email').value = m; };
      $('#lf').onsubmit = function (e) {
        e.preventDefault();
        var email = $('#a_email').value.trim().toLowerCase(), pass = $('#a_pass').value, btn = $('#lf .btn');
        var pseudo = up ? $('#a_pseudo').value.trim() : '';
        if (up && !pseudo) { $('#a_err').textContent = 'Choisis un pseudo.'; return; }
        btn.disabled = true; $('#a_err').textContent = '';
        (up ? O.account.signUp(email, pass, pseudo) : O.account.signIn(email, pass)).then(function (u) {
          dropOnline(u.id); state.known = true; S.save(); toast('Bienvenue ' + u.pseudo + ' !'); route(); loadMine(); loadFavs();
        }).catch(function (err) {
          if (err.code === 'confirm' || err.code === 'email_not_confirmed') return viewCheckMail(email, err.code === 'confirm');
          btn.disabled = false;
          if ($('#a_err')) $('#a_err').textContent = err.status === 500 ? 'L’e-mail de confirmation n’a pas pu partir. Préviens l’organisateur.' : authError(err);
        });
      };
    }
    render();
  }

  function viewCheckMail(email, sent) {
    // Pour revenir au lobby de l'invitation après la confirmation
    var m = location.hash.match(/^#\/(rejoindre|equipe\/rejoindre)\/\w+(\/classement)?/); if (m) { state.after = m[0]; S.save(); }
    app.innerHTML = '<section class="panel login"><h1>Confirme ton e-mail</h1><p>' + (sent ? 'Un e-mail vient d’être envoyé à ' : 'Ton compte attend la confirmation de ') + '<strong>' + esc(email) + '</strong>.</p>' +
      '<p>Ouvre-le et clique sur le lien : tu arriveras directement sur le site. Regarde aussi dans les indésirables.</p>' +
      '<p class="hint">Rien reçu ? Si tu as déjà un compte avec cette adresse, connecte-toi simplement.</p>' +
      '<div class="tools"><button class="btn small" id="again">Renvoyer l’e-mail</button><button class="btn ghost small" id="back">Se connecter</button></div></section>';
    $('#again').onclick = function () {
      this.disabled = true;
      O.account.resend(email).then(function () { toast('E-mail renvoyé.'); }).catch(function (x) { toast(x.status === 429 ? 'Attends une minute avant de redemander.' : authError(x)); });
    };
    $('#back').onclick = function () { state.known = true; S.save(); viewLogin(); };
  }

  function viewForgot(email) {
    app.innerHTML = '<section class="panel login"><h1>Mot de passe oublié</h1><p class="sub">Tu vas recevoir un e-mail avec un lien pour en choisir un nouveau.</p>' +
      '<form id="ff"><div class="field"><label for="r_email">E-mail de ton compte</label><input type="email" id="r_email" required autocomplete="email" value="' + esc(email) + '"></div>' +
      '<p class="form-err" id="r_err" role="alert"></p><button class="btn">Envoyer l’e-mail</button></form><p class="swap"><button class="link" id="back">Retour à la connexion</button></p></section>';
    $('#back').onclick = function () { viewLogin(); };
    $('#ff').onsubmit = function (e) {
      e.preventDefault();
      var btn = $('#ff .btn'); btn.disabled = true; $('#r_err').textContent = '';
      O.account.recover($('#r_email').value.trim().toLowerCase()).then(function () {
        if ($('#ff')) $('#ff').innerHTML = '<p class="notice">Si un compte existe avec cette adresse, l’e-mail vient de partir. Regarde aussi dans les indésirables, et ouvre le lien sur cet appareil.</p>';
      }).catch(function (x) {
        if (!$('#r_err')) return;
        btn.disabled = false;
        $('#r_err').textContent = x.status === 429 ? 'Trop de demandes : attends quelques minutes.' : x.status ? 'L’envoi d’e-mails ne marche pas pour le moment. Demande à l’organisateur de te donner un nouveau mot de passe.' : OFFLINE;
      });
    };
  }

  // Un autre compte sur le même appareil ne doit pas voir les lobbies du précédent
  function dropOnline(uid) {
    if (uid && state.uid === uid) return;
    state.lobbies = state.lobbies.filter(function (l) { return !l.online; }); state.uid = uid || ''; state.favs = []; state.favsDirty = false; state.teams = []; teamCache = {}; invites = []; clearTimeout(saveFavs.t); S.save();
  }

  // Retrouve les lobbies du compte, par exemple sur un nouveau téléphone
  function loadMine() {
    if (!O.ready() || !O.user()) return;
    O.rpc('cf_mine').then(function (codes) {
      var miss = codes.filter(function (c) { return !state.lobbies.some(function (l) { return l.online && l.online.code === c; }); });
      return Promise.all(miss.map(function (c) {
        return O.rpc('cf_get', { p_code: c, p_version: 0 }).then(function (r) {
          if (!r || state.lobbies.some(function (l) { return l.online && l.online.code === c; })) return 0;
          var l = O.clean(r.data); l.online = meta({ code: c, version: r.version }, r);
          state.lobbies.push(l); return 1;
        }).catch(function () { return 0; });
      }));
    }).then(function (n) {
      if (n && n.indexOf(1) >= 0) { S.save(); if (/^(#\/?)?$/.test(location.hash)) route(); }
    }).catch(function () {});
  }

  function leaveSession(message) { dropOnline(''); location.hash = '#/'; route(); if (message) toast(message); }
  window.addEventListener('cf-logout', function () { leaveSession(AUTH_ERR.session); });

  function viewAccount() {
    app.onclick = null;
    var u = O.user(); if (!u) return viewNotFound();
    app.innerHTML = '<h1>Mon compte</h1><p class="sub" style="margin-bottom:14px">' + esc(u.email) + '</p>' +
      '<form class="panel login" id="cf1"><div class="field"><label for="c_pseudo">Pseudo</label><input type="text" id="c_pseudo" required maxlength="24" value="' + esc(u.pseudo) + '"></div><button class="btn small">Enregistrer</button></form>' +
      '<form class="panel login" id="cf2"><div class="field"><label for="c_pass">Nouveau mot de passe</label>' + passHTML('c_pass', 'required minlength="8" autocomplete="new-password"') + '</div><button class="btn small">Changer</button></form>' +
      '<section class="panel login" id="notif" style="margin:0 0 16px"><h2>Notifications</h2><div id="notifBody"></div></section>' +
      '<div class="tools"><button class="btn ghost small" id="out">Se déconnecter</button><button class="link danger" id="kill">Supprimer mon compte</button></div>';
    $('#cf1').onsubmit = function (e) { e.preventDefault(); O.account.update({ data: { pseudo: $('#c_pseudo').value.trim() } }).then(function () { toast('Pseudo enregistré.'); drawAccount(); }).catch(function (x) { toast(authError(x)); }); };
    $('#cf2').onsubmit = function (e) { e.preventDefault(); O.account.update({ password: $('#c_pass').value }).then(function () { $('#c_pass').value = ''; toast('Mot de passe changé.'); }).catch(function (x) { toast(authError(x)); }); };
    function drawNotif(on) {
      if (!$('#notifBody')) return;
      $('#notifBody').innerHTML = O.push.iosHint() ? '<p>Sur iPhone, ajoute d’abord le site à ton écran d’accueil : bouton <strong>Partager</strong> de Safari, puis <strong>Sur l’écran d’accueil</strong>. Ouvre-le depuis la nouvelle icône et reviens ici.</p>'
        : !O.push.ok() ? '<p class="muted">Ce navigateur ne sait pas recevoir de notifications.</p>'
        : '<p class="hint" style="margin-bottom:10px">Tu es prévenu quand c’est ton tour ou quand on t’invite, même si le site est fermé. À activer sur chaque appareil.</p><button class="btn small' + (on ? ' ghost' : '') + '" id="nBtn">' + (on ? 'Désactiver sur cet appareil' : 'Activer sur cet appareil') + '</button>';
      if ($('#nBtn')) $('#nBtn').onclick = function () {
        this.disabled = true;
        (on ? O.push.off() : O.push.on()).then(function () { toast(on ? 'Notifications désactivées.' : 'Notifications activées.'); drawNotif(!on); }).catch(function (e) { toast(notifError(e)); drawNotif(on); });
      };
    }
    O.push.active().then(drawNotif);
    $('#out').onclick = function () {
      // L'appareil ne doit plus recevoir les messages de ce compte
      O.push.active().then(function (on) { return on ? O.push.off() : null; }).catch(function () {}).then(function () { O.account.signOut(); leaveSession('À bientôt !'); });
    };
    $('#kill').onclick = function () {
      ask('Supprimer ton compte ? Les lobbies en ligne que tu as créés seront supprimés pour tous les joueurs. C’est définitif.', 'Supprimer').then(function (ok) {
        if (ok) O.account.remove().then(function () { state.known = false; leaveSession('Compte supprimé.'); }).catch(function (x) { toast(authError(x)); });
      });
    };
  }

  /* ============================================================
     ACCUEIL
     ============================================================ */
  function lobbyCard(l, archived) {
    var best = archived ? L.scores(l).filter(function (r) { return r.rank === 1 && r.total > 0; }) : [];
    return '<article class="card">' +
      '<div class="lc-top"><div><h3>' + esc(l.nom) + '</h3>' + (l.course ? '<p class="muted">' + esc(l.course) + '</p>' : '') + (l.online && !archived ? '<p class="muted">En ligne · code <strong>' + esc(l.online.code) + '</strong></p>' : '') + '</div>' + (archived ? '<span class="badge">Archivé</span>' : statusBadge(l)) + '</div>' +
      (best.length ? '<p class="winner">🏆 <strong>' + best.map(function (r) { return esc(pseudoOf(l, r.playerId)); }).join(' et ') + '</strong> · ' + best[0].total + ' pts</p>' : '') +
      '<div class="avatars">' + l.order.map(function (pid) { return avatar(l, pid, 32); }).join('') + '</div>' +
      '<div class="lc-actions">' +
      '<a class="btn small" href="#/' + (archived ? 'resultats' : 'draft') + '/' + l.id + '">' + (archived ? 'Classement' : L.isDone(l) ? 'Voir le draft' : 'Draft') + '</a>' +
      '<a class="btn small ghost" href="#/' + (archived ? 'draft' : 'resultats') + '/' + l.id + '">' + (archived ? 'Voir le draft' : 'Classement') + '</a>' +
      (isHost(l) && (archived || L.isDone(l)) ? '<button class="link" data-arch="' + l.id + '">' + (archived ? 'Désarchiver' : 'Archiver') + '</button>' : '') +
      '<button class="link danger" data-del="' + l.id + '">' + (isOwner(l) ? 'Supprimer' : 'Quitter') + '</button>' +
      '</div></article>';
  }
  function byDate(a, b) { return b.createdAt - a.createdAt; }

  // Boutons des cartes, communs à l'accueil et aux archives
  function cardClicks(redraw) {
    return function (e) {
      var ar = e.target.closest('[data-arch]'), del = e.target.closest('[data-del]');
      var l = findLobby((ar || del || document.body).getAttribute(ar ? 'data-arch' : 'data-del')); if (!l) return;
      if (ar) { ar.disabled = true; setArchive(l, !isArchived(l)).then(redraw); return; }
      ask(isOwner(l) ? 'Supprimer le lobby « ' + l.nom + ' »' + (l.online ? ' pour tous les joueurs' : '') + ' ? Cette action est définitive et ses points sortent du classement de la saison.' + (L.isDone(l) && !isArchived(l) ? ' Pour seulement le ranger, choisis plutôt « Archiver ».' : '')
        : 'Quitter « ' + l.nom + ' » ? Ta place redevient libre, tu pourras revenir avec le code.', isOwner(l) ? 'Supprimer' : 'Quitter').then(function (ok) {
        if (ok) removeLobby(l).then(redraw);
      });
    };
  }

  /* Invitations reçues : une place m'est réservée dans un lobby de mon équipe */
  var invites = [];
  function loadInvites() {
    if (!O.ready() || !O.user()) return Promise.resolve();
    return O.rpc('cf_invites').then(function (r) { invites = Array.isArray(r) ? r : []; drawInvites(); }).catch(function () {});
  }
  function drawInvites() {
    var box = $('#invites'); if (!box) return;
    box.innerHTML = invites.map(function (v) {
      return '<div class="banner me"><span>' + (v.par ? '<strong>' + esc(v.par) + '</strong> t’invite' : 'Tu es invité') + ' dans <strong>' + esc(v.nom) + '</strong>' + (v.course ? ' · ' + esc(v.course) : '') + (v.equipe ? ' (équipe ' + esc(v.equipe) + ')' : '') + '</span>' +
        '<span class="inv-act"><a class="btn small gold" href="#/rejoindre/' + esc(v.code) + '">Accepter</a> <button class="link" data-refuse="' + esc(v.code) + '">Refuser</button></span></div>';
    }).join('');
    box.onclick = function (e) {
      var b = e.target.closest('[data-refuse]'); if (!b) return;
      ask('Refuser cette invitation ? Ta place redevient libre.', 'Refuser').then(function (ok) {
        if (ok) O.rpc('cf_invites', { p_refuse: b.getAttribute('data-refuse') }).then(function (r) { invites = r; drawInvites(); }).catch(function () { toast(OFFLINE); });
      });
    };
  }

  // Un lobby a pu être archivé, renommé ou supprimé par quelqu'un d'autre : on vérifie, au plus une fois toutes les 20 s
  function refreshHome() {
    if (Date.now() - (refreshHome.at || 0) < 20000) return;
    refreshHome.at = Date.now();
    var n = JSON.stringify(state.raceEnds || {});
    loadInvites();
    var jobs = state.lobbies.filter(function (l) { return l.online && !isArchived(l); }).map(function (l) {
      return pull(l).catch(function () {
        if (!l.online.gone) return false;
        state.lobbies = state.lobbies.filter(function (x) { return x !== l; }); S.save(); return true;
      });
    });
    jobs.push(loadRaces().then(function () { return JSON.stringify(state.raceEnds || {}) !== n; }));
    Promise.all(jobs).then(function (r) { if (r.indexOf(true) >= 0 && /^(#\/?)?$/.test(location.hash) && !$('.modal') && !(O.ready() && !O.user())) viewHome(); });
  }

  function viewArchives() {
    var here = location.hash;
    function render() {
      if (location.hash !== here) return;
      var list = state.lobbies.filter(isArchived).sort(byDate);
      app.innerHTML = '<div class="draft-head"><div><h1>Archives</h1><p class="sub">Les anciens lobbies. Leurs points comptent toujours dans la saison.</p></div><a class="btn ghost small" href="#/">← Mes lobbies</a></div>' +
        (list.length ? '<div class="grid">' + list.map(function (l) { return lobbyCard(l, true); }).join('') + '</div>'
          : '<div class="empty"><p>Aucun lobby archivé. Un lobby arrive ici tout seul ' + ARCHIVE_DAYS + ' jours après la fin de sa course.</p></div>');
    }
    render();
    app.onclick = cardClicks(render);
    Promise.all(state.lobbies.filter(isArchived).map(freshen)).then(render);
  }

  function viewHome() {
    var shown = state.lobbies.filter(function (l) { return !isArchived(l); }).sort(byDate), old = state.lobbies.length - shown.length;
    var cards = shown.map(function (l) { return lobbyCard(l, false); }).join('');

    app.innerHTML =
      '<section class="hero"><img class="logo-big" src="logo.png" alt="Logo Sans Oreillette" width="128" height="128"><h1>Le fantasy cyclisme entre véloistes</h1>' +
      '<p>Crée un lobby, drafte tes coureurs à tour de rôle et suis le classement étape après étape.</p>' +
      '<div class="hero-actions"><a class="btn" href="#/nouveau">+ Créer un lobby</a>' + (O.ready() ? '<a class="btn" href="#/rejoindre">Rejoindre avec un code</a>' : '') + '</div></section>' +
      '<div id="invites"></div><h2>Mes lobbies</h2>' +
      (cards ? '<div class="grid">' + cards + '</div>'
        : '<div class="empty"><p>' + (old ? 'Aucun lobby en cours.' : 'Aucun lobby pour l’instant.') + '</p><a class="btn" href="#/nouveau">' + (old ? 'Créer un lobby' : 'Créer mon premier lobby') + '</a></div>') +
      (old ? '<p style="margin:16px 0 0"><a href="#/archives">📦 Archives (' + old + ')</a></p>' : '') +
      '<details class="panel" style="margin-top:24px"><summary>Sauvegarde des données</summary>' +
      '<p class="muted">Tout est enregistré dans ce navigateur. Exporte une sauvegarde pour la garder ou la transférer sur un autre appareil.</p>' +
      '<div class="tools"><button class="btn small ghost" id="bkExport">Exporter la sauvegarde</button>' +
      '<label class="btn small ghost" style="margin:0;cursor:pointer">Importer une sauvegarde<input type="file" id="bkImport" accept=".json,application/json" hidden></label></div>' +
      (S.isMemoryOnly() ? '<p class="notice">Le stockage du navigateur est indisponible ici : les données seront perdues à la fermeture de la page.</p>' : '') +
      '</details>';

    app.onclick = cardClicks(viewHome);
    drawInvites(); refreshHome();
    if (cleanup) { cleanup(); cleanup = null; }
    if (O.ready()) { var t = setInterval(function () { if (!document.hidden) refreshHome(); }, 20500); cleanup = function () { clearInterval(t); }; }
    $('#bkExport').onclick = function () {
      download('sans-oreillette-fantasy-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json', S.exportJSON(), 'application/json');
    };
    $('#bkImport').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      readFile(f, function (txt) {
        var obj;
        try { obj = JSON.parse(txt); } catch (err) { return toast('Fichier invalide : ' + err.message); }
        ask('Remplacer toutes les données actuelles par cette sauvegarde ?', 'Remplacer').then(function (ok) {
          if (!ok) return;
          try { S.replaceAll(obj); state = S.get(); toast('Sauvegarde importée.'); viewHome(); }
          catch (err) { toast('Fichier invalide : ' + err.message); }
        });
      });
    };
  }

  /* ---------- Morceaux de formulaire partagés par la création et les réglages ---------- */

  function stepperHTML(n) {
    return '<div class="stepper"><button type="button" data-step="-1" aria-label="Moins">−</button><input type="number" id="f_picks" min="1" max="30" value="' + n + '"><button type="button" data-step="1" aria-label="Plus">+</button></div>';
  }
  function multHTML() {
    return '<div class="field"><label for="f_mult">Multiplicateur de points selon l’ordre des choix</label><select id="f_mult">' +
      '<option value="conseil">Selon la trame</option><option value="perso">Personnalisé</option><option value="aucun">Aucun (×1 partout)</option></select></div><div class="mults" id="mults"></div>';
  }
  function subsHTML(n) {
    return '<div class="field"><label for="f_subs">Remplaçants en cas d’abandon (option)</label><select id="f_subs">' + ['Aucun', '1 par joueur', '2 par joueur', '3 par joueur'].map(function (t, i) {
      return '<option value="' + i + '"' + (i === n ? ' selected' : '') + '>' + t + '</option>';
    }).join('') + '</select><p class="hint">Choisis à la fin du draft. Si un coureur abandonne, le remplaçant prend sa place et son multiplicateur dès l’étape suivante. Ses points d’avant ne comptent pas.</p></div>';
  }
  // Heure limite des pronostics : le matin du départ. Course déjà commencée : c'est un admin qui ferme.
  function pronoLimit(race) {
    var t = race && race.start ? new Date(race.start + 'T10:00:00').getTime() : 0;
    return t > Date.now() ? t : null;
  }

  // Bloc « Trophées et pronostics », commun à la création et aux réglages. online : fonction qui dit si le lobby est en ligne
  function funEditor(box, trophies, pronoPts) {
    var own = trophies.filter(function (t) { return !L.TROPHIES.some(function (x) { return x.k === t.k; }); }), on = {};
    trophies.forEach(function (t) { on[t.k] = true; });
    box.innerHTML = '<div class="field"><label>Trophées <span class="muted" style="font-weight:400">(pour s’amuser, ne changent pas les points)</span></label><p class="hint"><button type="button" class="link" data-all="1">Tous</button> · <button type="button" class="link" data-all="">Aucun</button></p><div id="tList"></div>' +
      '<details class="outs" style="margin-top:8px"><summary>+ Créer un trophée</summary><div class="tnew"><input type="text" id="n_emo" maxlength="4" value="🏅" aria-label="Emoji"><input type="text" id="n_nom" maxlength="40" placeholder="Nom du trophée" aria-label="Nom du trophée">' +
      '<select id="n_dir" aria-label="Sens"><option value="max">Le plus de…</option><option value="min">Le moins de…</option></select><select id="n_stat" aria-label="Statistique">' + L.STATS.map(function (x) { return '<option value="' + x.k + '">' + esc(x.label) + '</option>'; }).join('') +
      '<option value="main">Je choisis le gagnant à la main</option></select><button type="button" class="btn small" id="n_ok">Ajouter</button></div></details></div>' +
      '<div class="field"><label class="check"><input type="checkbox" id="p_on"' + (pronoPts === null ? '' : ' checked') + '><span>Pronostics : chaque joueur devine le classement final de tous les joueurs</span></label>' +
      '<div id="p_box"><label class="check"><input type="checkbox" id="p_win"' + (pronoPts === 0 ? '' : ' checked') + '><span>Les pronostics rapportent des points</span></label>' +
      '<div id="p_num"><label for="p_pts">Points par joueur placé au bon rang</label><input type="number" id="p_pts" min="0" max="1000" step="any" value="' + esc(pronoPts || 20) + '" style="max-width:140px"><p class="hint">Ajoutés une seule fois, à la fin de la course.</p></div>' +
      '<p class="hint">Les pronostics restent secrets jusqu’au matin du départ. Seulement en ligne. Tout reste modifiable dans les Réglages du lobby.</p></div></div>';
    function draw() {
      $('#tList', box).innerHTML = L.TROPHIES.concat(own).map(function (t) {
        var def = L.STATS.filter(function (x) { return x.k === t.stat; })[0];
        return '<div class="trow"><label class="check"><input type="checkbox" data-t="' + esc(t.k) + '"' + (on[t.k] ? ' checked' : '') + '><span>' + esc(t.emoji) + ' <strong>' + esc(t.nom) + '</strong> <span class="muted">· ' + (def ? (t.dir === 'min' ? 'le moins : ' : 'le plus : ') + esc(def.label.charAt(0).toLowerCase() + def.label.slice(1)) : 'choisi par un admin') + '</span></span></label>' +
          (own.indexOf(t) >= 0 ? '<button type="button" class="link danger" data-del="' + esc(t.k) + '">Supprimer</button>' : '') + '</div>';
      }).join('');
      $('#p_box', box).style.display = $('#p_on', box).checked ? '' : 'none';
      $('#p_num', box).style.display = $('#p_win', box).checked ? '' : 'none';
    }
    draw();
    box.onchange = function (e) { var k = e.target.getAttribute('data-t'); if (k) on[k] = e.target.checked; if (e.target.id === 'p_on' || e.target.id === 'p_win') draw(); };
    box.onclick = function (e) {
      var all = e.target.closest('[data-all]'), del = e.target.closest('[data-del]');
      if (all) { L.TROPHIES.concat(own).forEach(function (t) { on[t.k] = !!all.getAttribute('data-all'); }); draw(); }
      if (del) { own = own.filter(function (t) { return t.k !== del.getAttribute('data-del'); }); draw(); }
      if (e.target.id !== 'n_ok') return;
      var nom = $('#n_nom', box).value.trim(); if (!nom) return toast('Donne un nom au trophée.');
      if (own.length >= 20) return toast('20 trophées personnels maximum.');
      var t = { k: 'x' + L.uid(''), emoji: $('#n_emo', box).value.trim() || '🏅', nom: nom, stat: $('#n_stat', box).value, dir: $('#n_dir', box).value };
      own.push(t); on[t.k] = true; $('#n_nom', box).value = ''; draw(); toast('Trophée ajouté.');
    };
    return {
      set: function (list, pts) { own = list.filter(function (t) { return !L.TROPHIES.some(function (x) { return x.k === t.k; }); }); on = {}; list.forEach(function (t) { on[t.k] = true; }); $('#p_on', box).checked = pts !== null; if (pts !== null) { $('#p_win', box).checked = pts > 0; if (pts > 0) $('#p_pts', box).value = pts; } draw(); },
      read: function () {
        return { trophies: L.TROPHIES.concat(own).filter(function (t) { return on[t.k]; }).map(function (t) { return Object.assign({}, t); }), pts: !$('#p_on', box).checked ? null : $('#p_win', box).checked ? Math.max(0, Math.min(1000, Number($('#p_pts', box).value) || 0)) : 0 };
      }
    };
  }

  function rulesHTMLField() {
    return '<div class="field"><label for="f_rules">Barème</label><select id="f_rules">' +
      '<option value="conseil">Points conseillés</option><option value="perso">Personnalisé (modifier, ajouter des catégories)</option></select>' +
      '<p class="hint" id="rulesNote"></p></div><div id="rulesForm"></div>';
  }

  function pickEditor(onChange) {
    var mults = [], base = [];
    function count() { return Math.max(1, Math.min(30, parseInt($('#f_picks').value, 10) || CFG.defaultMaxPicks)); }
    function advised(i) { return base.length ? base[Math.min(i, base.length - 1)] : L.advisedMult(i); }
    function now(i) {
      var mode = $('#f_mult').value;
      return mode === 'conseil' ? advised(i) : mode === 'aucun' ? 1 : (mults[i] === undefined ? advised(i) : mults[i]);
    }
    function render() {
      if ($('#f_mult').value !== 'perso') { $('#mults').className = ''; $('#mults').innerHTML = multsTable(count(), now); return; }
      var html = '';
      for (var i = 0; i < count(); i++) {
        html += '<label><span>' + nth(i) + ' choix</span><span class="x">×<input type="text" inputmode="decimal" data-m="' + i + '" value="' + esc(now(i)) + '"></span></label>';
      }
      $('#mults').className = 'mults'; $('#mults').innerHTML = html;
    }
    $('#f_mult').onchange = function () { render(); onChange(); };
    $('#f_picks').oninput = function () { render(); onChange(); };
    $('.stepper').onclick = function (e) {
      var b = e.target.closest('[data-step]'); if (!b) return;
      $('#f_picks').value = Math.max(1, Math.min(30, count() + Number(b.getAttribute('data-step')))); render(); onChange();
    };
    $('#mults').oninput = function (e) { if (e.target.hasAttribute('data-m')) { mults[Number(e.target.getAttribute('data-m'))] = e.target.value; onChange(); } };
    return {
      count: count,
      set: function (n, mode, values, trame) {
        if (trame) base = trame;
        $('#f_picks').value = n; $('#f_mult').value = mode; mults = (values || []).slice(); render();
      },
      read: function () {
        var bad = false, m = Array.from({ length: count() }, function (_, i) { return now(i); }).map(function (v) {
          var n = Number(String(v).replace(',', '.')); if (v === '' || !isFinite(n) || n < 0) bad = true; return n;
        });
        return bad ? { err: 'Multiplicateur invalide : écris un nombre, par exemple 1 ou 1.5.' } : { mults: m };
      }
    };
  }

  function rulesEditor(typeOf) {
    var rules = {}, custom = [], dirty = false;
    function fill() { rules = L.defaultRules(typeOf()); custom = []; dirty = false; render(); }
    function render() {
      var edit = $('#f_rules').value === 'perso';
      $('#rulesNote').innerHTML = edit
        ? 'Case vide = 0 point. <button type="button" class="link" id="rulesReset">Remettre les points conseillés</button>'
        : 'Barème de votre ligue pour ' + { gt: 'les Grands Tours', etapes: 'les autres courses par étapes', jour: 'les classiques' }[typeOf()] + '.';
      $('#rulesForm').innerHTML = rulesTables(rules, custom, edit);
      if (edit) $('#rulesReset').onclick = fill;
    }
    $('#f_rules').onchange = function () { if (this.value === 'conseil') fill(); else render(); };
    $('#rulesForm').oninput = function (e) {
      var k = e.target.getAttribute('data-k'); if (!k) return;
      var a = rules[k], i = Number(e.target.getAttribute('data-i'));
      while (a.length <= i) a.push('');
      a[i] = e.target.value.trim(); dirty = true;
    };
    $('#rulesForm').onclick = function (e) {
      var b = e.target.closest('[data-rmcat],[data-addcat],[data-addrow]'); if (!b) return;
      var rm = b.getAttribute('data-rmcat'), add = b.getAttribute('data-addcat'), row = b.getAttribute('data-addrow');
      if (rm) {
        if (L.catsOf(rules, custom).length < 2) return toast('Garde au moins une catégorie.');
        delete rules[rm]; custom = custom.filter(function (c) { return c.k !== rm; });
      } else if (row) {
        var cs = L.catsOf(rules, custom).filter(function (c) { return c.g === row; });
        var longest = cs.reduce(function (m, c) { return rules[c.k].length > rules[m.k].length ? c : m; }, cs[0]);
        if (rules[longest.k].length >= 30) return toast('30 places maximum.');
        rules[longest.k].push('');
      } else {
        return askText('Nom de la catégorie à ajouter', 'Ex. Coureur le plus malchanceux').then(function (nom) {
          if (!nom) return;
          var k = 'x' + L.uid('');
          custom.push({ k: k, g: add, label: nom }); rules[k] = ['']; dirty = true; render();
          var inp = $('[data-k="' + k + '"]'); if (inp) inp.focus();
        });
      }
      dirty = true; render();
    };
    return {
      dirty: function () { return dirty; },
      isAdvised: function () { return $('#f_rules').value === 'conseil'; },
      // r = null : points conseillés pour ce type de course
      set: function (r, c) {
        $('#f_rules').value = r ? 'perso' : 'conseil';
        if (!r) return fill();
        rules = JSON.parse(JSON.stringify(r)); custom = JSON.parse(JSON.stringify(c || [])); dirty = true; render();
      },
      read: function () {
        var clean = {}, wrong = '', some = false;
        L.catsOf(rules, custom).forEach(function (c) {
          var a = rules[c.k].map(function (v) {
            var n = v === '' ? 0 : Number(String(v).replace(',', '.'));
            if (!isFinite(n)) wrong = c.label;
            return n;
          });
          while (a.length && !a[a.length - 1]) a.pop();
          clean[c.k] = a; some = some || a.length > 0;
        });
        if (wrong) return { err: 'Barème : une case de « ' + wrong + ' » n’est pas un nombre.' };
        return some ? { rules: clean, custom: custom } : { err: 'Le barème ne donne aucun point.' };
      }
    };
  }

  /* ============================================================
     NOUVEAU LOBBY
     ============================================================ */
  function viewNew(teamId, raceId) {
    app.onclick = null;
    app.innerHTML =
      '<h1>Créer un lobby</h1><p class="sub" style="margin-bottom:16px">Choisis la course, les joueurs et les règles.</p>' +
      '<form id="newForm">' +
      '<section class="panel"><h2>1. La course</h2>' +
      '<div class="row2"><div class="field"><label for="f_race">Course</label><select id="f_race"><option value="">Autre course (écrire le nom)</option></select>' +
      '<p class="hint" id="raceInfo">Chargement des courses…</p></div>' +
      '<div class="field" id="courseBox"><label for="f_course">Nom de la course</label><input type="text" id="f_course" maxlength="60" placeholder="Ex. Tour de France 2027"></div></div>' +
      '<div class="field"><label for="f_nom">Nom du lobby *</label><input type="text" id="f_nom" required maxlength="60" placeholder="Ex. Les Grimpeurs"></div></section>' +

      '<section class="panel"><h2>2. La startlist</h2><div class="seg"><button type="button" data-sl="auto" class="on">Automatique</button><button type="button" data-sl="coller">Coller une startlist</button></div>' +
      '<div id="slPaste" style="display:none"></div><p class="hint" id="poolInfo"></p><details id="slSee"><summary>Voir la startlist</summary><div id="slList"></div></details></section>' +


      '<section class="panel"><h2>3. Les joueurs</h2>' +
      (O.ready() ? '<div class="field"><label for="f_where">Comment jouez-vous ?</label><select id="f_where"><option value="online">En ligne : chacun sur son téléphone</option><option value="local">Tous sur cet appareil</option></select></div>' : '') +
      '<div id="teamBox"></div>' +
      '<div class="field"><label for="f_players">Joueurs * (un par ligne, 2 à 15)</label>' +
      '<textarea id="f_players" required placeholder="Kévin&#10;Max&#10;Julie | https://exemple.fr/julie.jpg">' + (O.ready() && O.user() ? esc(O.user().pseudo) + '\n' : '') + '</textarea>' +
      '<p class="hint">Option : ajoute « | » puis l’adresse d’une photo pour avoir un avatar.</p></div>' +
      '<div class="field"><label for="f_order">Ordre de passage</label><select id="f_order">' +
      '<option value="hasard">Tiré au hasard (tout le monde)</option>' +
      '<option value="liste">Dans l’ordre de la liste</option>' +
      '<option value="manuel">Je le définis moi-même</option>' +
      '<option value="partiel">Seulement certains joueurs tirés au hasard</option></select>' +
      '<p class="hint" id="orderHint"></p></div><div id="orderList"></div>' +
      '<div class="field"><label for="f_turn">D’un tour à l’autre</label><select id="f_turn">' +
      '<option value="serpent">Aller-retour (serpent) : 1-2-3, puis 3-2-1</option>' +
      '<option value="inverse">1-2-3 au premier tour, puis 3-2-1 pour tous les autres</option>' +
      '<option value="rotation">Le 1er passe dernier au tour suivant : 1-2-3, puis 2-3-1</option>' +
      '<option value="fixe">Toujours le même ordre : 1-2-3, puis 1-2-3</option></select></div><div id="turnPreview"></div></section>' +

      '<section class="panel"><h2>4. Le draft</h2>' +
      '<div class="field"><label for="f_trame">Trame (réglages pré-remplis)</label><select id="f_trame"></select>' +
      '<p class="hint">Les chiffres = nombre de coureurs à ×1, ×2 et ×3. Tout reste modifiable. ' +
      '<button type="button" class="link" id="trameSave">Enregistrer mes réglages comme trame</button> <button type="button" class="link danger" id="trameDel">Supprimer cette trame</button></p></div>' +
      '<div class="row2"><div class="field"><label for="f_picks">Nombre de coureurs par joueur</label>' + stepperHTML(CFG.defaultMaxPicks) + '</div>' +
      '<div class="field"><label for="f_timer">Temps par pick (secondes)</label><input type="number" id="f_timer" min="0" max="600" value="' + CFG.defaultTimer + '">' +
      '<p class="hint">0 = sans limite. À la fin du temps, le coureur sélectionné est pris, sinon ton premier favori, sinon le meilleur disponible.</p></div></div>' +
      multHTML() + subsHTML(0) + '</section>' +
      '<section class="panel" id="rulesBox"><h2>5. Les points</h2>' + rulesHTMLField() + '</section>' +
      '<section class="panel"><h2>6. Trophées et pronostics</h2><div id="funBox"></div></section>' +
      '<button class="btn" type="submit">Lancer le draft</button></form>';

    var races = [], race = null, startlist = null, base = state.riders, pasted = null, pasteOn = false, req = 0, order = [], tossed = {}, touched = false;

    function key(p) { return p.pseudo.toLowerCase(); }

    /* Course */
    function pastedList() { return pasteOn && pasted ? L.matchRiders(pasted, base) : null; }
    function pool() {
      var mine = pastedList(); if (mine) return L.ridersFromFeed(mine, base);
      return startlist && startlist.length ? L.ridersFromFeed(startlist, base) : base;
    }
    function renderPool() {
      var mine = pastedList(), list = mine || (startlist && startlist.length ? startlist : null);
      $('#slSee').style.display = list ? '' : 'none';
      if (list) $('#slList').innerHTML = startTable(pool());
      if (pasteOn) {
        var nb = mine ? mine.filter(function (r) { return r.connu; }).length : 0;
        $('#poolInfo').textContent = mine ? mine.length + ' partants, ' + new Set(mine.map(function (r) { return r.equipe; })).size + ' équipes. ' + nb + ' reconnus avec leurs points et leur spécialité' +
          (nb < mine.length ? ' ; les ' + (mine.length - nb) + ' autres sont ajoutés au niveau le plus bas.' : '.') : 'Rien de collé pour l’instant : la liste automatique sera utilisée.';
        return;
      }
      $('#poolInfo').textContent = startlist && startlist.length
        ? 'Coureurs proposés : les ' + startlist.length + ' partants de la course.'
        : sexeOf(race) === 'F'
          ? (base.length ? 'Coureuses proposées : les ' + base.length + ' connues.' : 'La liste des coureuses n’est pas encore disponible : attends la publication des partantes.')
          : 'Coureurs proposés : les ' + base.length + ' de la page Coureurs.';
    }
    function pickRace() {
      var mine = ++req;
      race = races.filter(function (c) { return c.id === $('#f_race').value; })[0] || null;
      startlist = null; base = sexeOf(race) === 'F' ? women || [] : state.riders;
      if (sexeOf(race) === 'F' && !women) loadWomen().then(function (w) { if (mine === req && $('#poolInfo')) { base = w; renderPool(); } });
      $('#courseBox').style.display = race ? 'none' : '';
      var info = $('#raceInfo');
      if (!race) info.textContent = races.length ? 'Résultats à saisir à la main pour une course hors liste.' : 'La liste des courses est disponible sur le site en ligne.';
      else if (race.partants) {
        info.textContent = 'Chargement des partants…';
        F.race(race.id).then(function (d) {
          if (mine !== req) return;
          startlist = d.startlist || []; info.textContent = startlist.length + ' partants. Points importés automatiquement.'; renderPool();
        }).catch(function () { if (mine === req) info.textContent = 'Partants indisponibles pour le moment : la liste complète sera utilisée.'; });
      } else if (race.etat === 'calendrier') info.textContent = '🔴 Wikipédia n’a que la date de cette course : les points seront à saisir à la main.';
      else info.textContent = (quality(race, races).k === 'calendrier' ? '🔴 L’an dernier, cette course n’avait pas de résultat automatique : prévois de saisir les points à la main. ' : '') + 'Partants pas encore publiés : tous les coureurs sont proposés pour l’instant. La vraie liste les remplacera toute seule, tant que le draft n’a pas commencé.';
      if (!points.dirty()) points.set(null);
      // Chaque type de course a sa trame, tant que rien n'a été changé à la main
      if (!touched) { drawTrames({ gt: '4-4-1', etapes: '4-3-1', jour: '3-3-1' }[race ? raceType(race) : 'gt']); applyTrame(); }
      renderPool();
    }
    $('#f_race').onchange = pickRace;
    pasteBox($('#slPaste'), function (list) { pasted = list; renderPool(); });
    $$('[data-sl]').forEach(function (b) {
      b.onclick = function () {
        pasteOn = b.getAttribute('data-sl') === 'coller';
        $$('[data-sl]').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#slPaste').style.display = pasteOn ? '' : 'none'; renderPool();
      };
    });
    loadRaces().then(function (cs) {
      if (!$('#f_race')) return;
      races = cs;
      if (cs.length) {
        raceSelect($('#f_race'), cs, raceId, '', '<option value="">Autre course (écrire le nom)</option>');
      }
      pickRace();
    });

    /* Ordre des joueurs */
    var HINTS = {
      hasard: 'Le tirage est fait au lancement du draft.',
      liste: 'Le premier de la liste choisit en premier.',
      manuel: 'Utilise les flèches pour placer chaque joueur.',
      partiel: 'Coche les joueurs à tirer au sort : leur place sera tirée au hasard. Les autres gardent leur ordre entre eux.'
    };
    function renderOrder() {
      var mode = $('#f_order').value, ps = L.parsePlayers($('#f_players').value);
      var keys = ps.map(key);
      order = order.filter(function (k) { return keys.indexOf(k) >= 0; });
      keys.forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); });
      $('#orderHint').textContent = HINTS[mode];
      // Aperçu des premiers tours. Tant que le tirage n'est pas fait, on affiche des numéros.
      var known = mode === 'liste' || mode === 'manuel', n = ps.length;
      var names = (mode === 'manuel' ? order : keys).map(function (k, i) { return known ? ps[keys.indexOf(k)].pseudo : nth(i); });
      var demo = { order: names.map(function (_, i) { return i; }), turn: $('#f_turn').value }, rows = '';
      for (var r = 0; n > 1 && r < Math.min(3, nbPicks()); r++) {
        rows += '<tr><th scope="row">Tour ' + (r + 1) + '</th><td>' + names.map(function (_, i) { return esc(names[L.playerAtPick(demo, r * n + i)]); }).join(' → ') + '</td></tr>';
      }
      $('#turnPreview').innerHTML = rows ? '<table class="rt rt-small turns"><tbody>' + rows + '</tbody></table>' + (known ? '' : '<p class="hint">' + nth(0) + ' = le premier après le tirage au sort.</p>') : '';
      if (mode !== 'manuel' && mode !== 'partiel') { $('#orderList').innerHTML = ''; return; }
      $('#orderList').innerHTML = !ps.length ? '<p class="muted">Écris d’abord les joueurs ci-dessus.</p>' : order.map(function (k, i) {
        var p = ps[keys.indexOf(k)];
        return '<div class="orow"><span class="num">' + (i + 1) + '</span><span class="oname">' + esc(p.pseudo) + '</span>' +
          (mode === 'partiel' ? '<label class="toss"><input type="checkbox" data-toss="' + i + '"' + (tossed[k] ? ' checked' : '') + '> au hasard</label>' : '') +
          '<button type="button" data-up="' + i + '" aria-label="Monter ' + esc(p.pseudo) + '"' + (i ? '' : ' disabled') + '>▲</button>' +
          '<button type="button" data-down="' + i + '" aria-label="Descendre ' + esc(p.pseudo) + '"' + (i < order.length - 1 ? '' : ' disabled') + '>▼</button></div>';
      }).join('');
    }
    $('#f_order').onchange = $('#f_turn').onchange = $('#f_players').oninput = renderOrder;
    $('#orderList').onclick = function (e) {
      var b = e.target.closest('[data-up],[data-down]'); if (!b) return;
      var up = b.hasAttribute('data-up'), i = Number(b.getAttribute(up ? 'data-up' : 'data-down')), j = up ? i - 1 : i + 1;
      var t = order[i]; order[i] = order[j]; order[j] = t; renderOrder();
    };
    $('#orderList').onchange = function (e) {
      if (e.target.hasAttribute('data-toss')) tossed[order[Number(e.target.getAttribute('data-toss'))]] = e.target.checked;
    };

    /* Trame, nombre de coureurs et multiplicateurs */
    var picks = pickEditor(function () { touched = true; renderOrder(); });
    function nbPicks() { return picks.count(); }
    var points = rulesEditor(function () { return race ? raceType(race) : 'gt'; }), fun = funEditor($('#funBox'), L.TROPHIES, null);

    function ownTrames() { return (state.trames = Array.isArray(state.trames) ? state.trames : []); }
    function drawTrames(value) {
      $('#f_trame').innerHTML = '<optgroup label="Vos trames">' + L.TRAMES.map(function (t) { return '<option value="' + t.k + '">' + esc(t.label) + '</option>'; }).join('') + '</optgroup>' +
        (ownTrames().length ? '<optgroup label="Mes trames enregistrées">' + ownTrames().map(function (t, i) { return '<option value="moi:' + i + '">' + esc(t.nom) + '</option>'; }).join('') + '</optgroup>' : '');
      if (value) $('#f_trame').value = value;
      $('#trameDel').style.display = /^moi:/.test($('#f_trame').value) ? '' : 'none';
    }
    function applyTrame() {
      var v = $('#f_trame').value, own = /^moi:/.test(v) ? ownTrames()[Number(v.slice(4))] : null;
      $('#trameDel').style.display = own ? '' : 'none';
      if (own) {
        picks.set(own.maxPicks, 'perso', own.mults); $('#f_subs').value = own.subs || 0; $('#f_timer').value = own.timerSec || 0;
        if (own.turn) $('#f_turn').value = own.turn;
        points.set(own.rules, own.customCats);
        if (own.trophies) fun.set(own.trophies, own.prono === undefined ? null : own.prono);
      } else {
        var t = L.TRAMES.filter(function (x) { return x.k === v; })[0], m = L.trameMults(t.sizes);
        picks.set(m.length, 'conseil', [], m);
      }
      renderOrder();
    }
    $('#f_trame').onchange = function () { touched = true; applyTrame(); };
    $('#trameSave').onclick = function () {
      var m = picks.read(), r = points.read();
      if (m.err || r.err) return toast(m.err || r.err);
      askText('Nom de ta trame', 'Ex. Tour entre potes').then(function (nom) {
        if (!nom) return;
        var t = { nom: nom, maxPicks: nbPicks(), subs: Number($('#f_subs').value), timerSec: Math.max(0, parseInt($('#f_timer').value, 10) || 0), turn: $('#f_turn').value,
          mults: m.mults, rules: points.isAdvised() ? null : r.rules, customCats: points.isAdvised() ? [] : r.custom, trophies: fun.read().trophies, prono: fun.read().pts };
        var i = ownTrames().map(function (x) { return x.nom; }).indexOf(nom);
        if (i < 0) i = ownTrames().push(t) - 1; else ownTrames()[i] = t;
        S.save(); touched = true; drawTrames('moi:' + i); applyTrame(); toast('Trame « ' + nom + ' » enregistrée sur cet appareil.');
      });
    };
    $('#trameDel').onclick = function () {
      ownTrames().splice(Number($('#f_trame').value.slice(4)), 1); S.save(); drawTrames(L.TRAMES[0].k); applyTrame(); toast('Trame supprimée.');
    };

    /* Inviter une équipe : les membres cochés deviennent des joueurs, avec leur place réservée */
    var team = null, inv = {};
    function memberName(m) {      // deux membres peuvent porter le même pseudo
      var same = team.membres.filter(function (x) { return L.normName(x.pseudo) === L.normName(m.pseudo); });
      return m.pseudo.replace(/[|\n,;]/g, ' ') + (same.indexOf(m) > 0 ? ' ' + (same.indexOf(m) + 1) : '');
    }
    function lowName(m) { return memberName(m).trim().toLowerCase(); }
    function drawTeam() {
      var list = state.teams || [];
      if (!list.length || !$('#teamBox')) return;
      $('#teamBox').innerHTML = '<div class="field"><label for="f_team">Inviter une équipe</label><select id="f_team"><option value="">Non</option>' + list.map(function (t) {
        return '<option value="' + esc(t.id) + '"' + (team && team.id === t.id ? ' selected' : '') + '>' + esc(t.nom) + '</option>'; }).join('') + '</select>' +
        (team ? '<div class="members-in"><button type="button" class="link" id="allIn">Tout le monde</button> · <button type="button" class="link" id="noneIn">Personne</button>' + team.membres.map(function (m) {
          return '<label class="check"><input type="checkbox" data-mb="' + esc(m.id) + '"' + (inv[m.id] ? ' checked' : '') + (m.moi ? ' disabled' : '') + '><span>' + esc(memberName(m)) + (m.moi ? ' (toi)' : '') + '</span></label>'; }).join('') +
          '</div><p class="hint">Chacun verra l’invitation sur son accueil, avec sa place réservée. Le lobby comptera dans les stats de l’équipe.</p>' : '') + '</div>';
      $('#f_team').onchange = function () { setTeam(this.value); };
      if (!team) return;
      $('#allIn').onclick = function () { team.membres.forEach(function (m) { inv[m.id] = true; }); fillPlayers(); };
      $('#noneIn').onclick = function () { team.membres.forEach(function (m) { inv[m.id] = !!m.moi; }); fillPlayers(); };
      $('.members-in').onchange = function (e) { inv[e.target.getAttribute('data-mb')] = e.target.checked; fillPlayers(); };
    }
    // Les lignes ajoutées à la main sont gardées, celles des membres suivent les cases
    function fillPlayers() {
      var names = team ? team.membres.map(lowName) : [];
      var extra = $('#f_players').value.split('\n').filter(function (x) { return x.trim() && names.indexOf(x.split('|')[0].trim().toLowerCase()) < 0; });
      $('#f_players').value = (team ? team.membres.filter(function (m) { return inv[m.id]; }).map(memberName) : []).concat(extra).join('\n') + '\n';
      drawTeam(); renderOrder();
    }
    function setTeam(id) {
      if (team) { team.membres.forEach(function (m) { if (!m.moi) inv[m.id] = false; }); fillPlayers(); }      // retire les membres de l'ancienne équipe
      team = (state.teams || []).filter(function (t) { return t.id === id; })[0] || null; inv = {};
      if (team) {
        $('#f_where').value = 'online';
        var room = 15; team.membres.slice().sort(function (a, b) { return b.moi - a.moi; }).forEach(function (m) { if (room-- > 0) inv[m.id] = true; });
        if (team.membres.length > 15) toast('15 joueurs maximum : les 15 premiers sont cochés.');
        fillPlayers();
      } else drawTeam();
    }
    drawTeam(); if (teamId) setTeam(teamId);
    loadTeams().then(function () { if (!$('#teamBox')) return; if (!team) { drawTeam(); if (teamId) setTeam(teamId); } });

    drawTrames(L.TRAMES[0].k); applyTrame(); points.set(null); renderPool();

    // Entrée dans une case ne doit pas lancer le draft par erreur
    $('#newForm').onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); };
    $('#newForm').onsubmit = function (e) {
      e.preventDefault();
      var players = L.parsePlayers($('#f_players').value), maxPicks = nbPicks(), subs = Number($('#f_subs').value), mode = $('#f_order').value;
      var timer = parseInt($('#f_timer').value, 10), riders = pool();
      if (!isFinite(timer) || timer < 0) timer = 0;
      if (players.length < 2) return toast('Il faut au moins 2 joueurs.');
      if (players.length > 15) return toast('15 joueurs maximum.');
      if (players.length * (maxPicks + subs) > riders.length) {
        return toast('Pas assez de coureurs (' + riders.length + ') pour ' + players.length + ' joueurs × ' + (maxPicks + subs) + '.');
      }
      var byKey = {}; players.forEach(function (p) { byKey[key(p)] = p.id; });
      var ids = (mode === 'manuel' || mode === 'partiel' ? order : players.map(key)).map(function (k) { return byKey[k]; });
      var toss = order.filter(function (k) { return tossed[k]; }).map(function (k) { return byKey[k]; });
      if (mode === 'partiel' && (!toss.length || toss.length >= ids.length)) {
        return toast('Coche au moins un joueur à tirer au hasard, mais pas tous.');
      }
      var m = picks.read(), pts = points.read();
      if (m.err || pts.err) return toast(m.err || pts.err);
      var extra = fun.read(), inLine = !!$('#f_where') && $('#f_where').value === 'online';
      if (extra.pts !== null && !inLine) return toast('Les pronostics marchent seulement en ligne : décoche-les, ou choisis « En ligne ».');
      var lobby = L.createLobby({
        trophies: extra.trophies, prono: extra.pts === null ? null : { pts: extra.pts, limit: pronoLimit(race) },
        nom: $('#f_nom').value.trim(), course: race ? race.nom : $('#f_course').value.trim(), raceId: race ? race.id : '',
        players: players, maxPicks: maxPicks, timerSec: timer, turn: $('#f_turn').value,
        order: L.orderPlayers(ids, mode, toss), subs: subs, mults: m.mults, rules: pts.rules, customCats: pts.custom
      }, riders);
      if (pastedList()) lobby.listePerso = true;          // la liste collée n'est pas remplacée par celle de Wikipédia
      function go() { state.lobbies.push(lobby); S.save(); location.hash = '#/draft/' + lobby.id; }
      if (!$('#f_where') || $('#f_where').value !== 'online') return team ? toast('Pour inviter une équipe, choisis « En ligne ».') : go();
      lobby.status = 'attente';
      var btn = $('button[type=submit]', this);
      btn.disabled = true;
      O.rpc('cf_create', { p_data: lobby }).then(function (r) {
        if ((lobby.turn === 'rotation' && !r.rotation) || (lobby.turn === 'inverse' && !r.inverse) || (subs && !r.subs) || (extra.pts !== null && !r.prono)) {   // base Supabase pas encore mise à jour
          O.rpc('cf_delete', { p_code: r.code }).catch(function () {}); btn.disabled = false;
          return toast('Cette option demande de relancer le texte SQL dans Supabase (étape 3 du tutoriel).');
        }
        lobby.online = { code: r.code, version: r.version, host: true, owner: true, seats: [], admins: r.subs ? [] : null };
        var mineP = players.filter(function (p) { return L.normName(p.pseudo) === L.normName(O.user().pseudo); })[0];
        state.lobbies.push(lobby); S.save();
        var guests = {}, nb = 0;
        if (team) team.membres.forEach(function (m) {
          var p = players.filter(function (x) { return key(x) === lowName(m); })[0]; if (!p || !inv[m.id]) return;
          if (m.moi) mineP = p; else { guests[p.id] = m.id; nb++; }
        });
        (mineP ? claim(lobby, mineP.id) : Promise.resolve()).then(function () {
          return team ? O.rpc('cf_team_link', { p_code: r.code, p_team: team.id, p_invites: guests }).then(function (x) {
            if (x.ok && x.invites) O.push.ping(r.code);
            toast(x.ok ? (nb ? x.invites + ' invitation(s) envoyée(s). Pense à prévenir aussi sur WhatsApp.' : 'Lobby ajouté à l’équipe.') : ERR[x.error] || 'Invitations refusées.');
          }).catch(function () { toast('Lobby créé, mais les invitations ne sont pas parties. Partage le lien.'); }) : null;
        }).then(function () { location.hash = '#/draft/' + lobby.id; });
      }).catch(function (e) { btn.disabled = false; toast(authError(e)); });
    };
  }

  /* ============================================================
     REJOINDRE UN LOBBY
     ============================================================ */
  function viewJoin(code, want) {
    app.onclick = null;
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!O.ready()) { app.innerHTML = '<div class="empty"><h3>Le jeu en ligne n’est pas activé sur ce site.</h3><a class="btn" href="#/">Accueil</a></div>'; return; }
    var known = state.lobbies.filter(function (l) { return l.online && l.online.code === code; })[0];
    var dest = want === 'classement' ? '#/resultats/' : '#/draft/';
    if (known) { location.replace(dest + known.id); return; }
    if (code.length !== 6) {
      app.innerHTML = '<h1>Rejoindre un lobby</h1><form id="jf" class="panel"><div class="field"><label for="j_code">Code à 6 caractères donné par l’organisateur</label>' +
        '<input type="text" id="j_code" class="code-in" maxlength="8" autocomplete="off" autocapitalize="characters" placeholder="ABC234"></div><button class="btn">Continuer</button></form>';
      $('#jf').onsubmit = function (e) {
        e.preventDefault();
        var v = $('#j_code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (v.length !== 6) return toast('Le code a 6 caractères.');
        location.hash = '#/rejoindre/' + v;
      };
      $('#j_code').focus(); return;
    }
    app.innerHTML = '<p class="muted">Recherche du lobby…</p>';
    var here = location.hash;
    O.rpc('cf_get', { p_code: code, p_version: 0 }).then(function (r) {
      if (location.hash !== here) return;
      if (!r) { app.innerHTML = '<div class="empty"><h3>Aucun lobby avec le code ' + esc(code) + '</h3><p>Vérifie le code avec l’organisateur.</p><a class="btn" href="#/rejoindre">Essayer un autre code</a></div>'; return; }
      var l = O.clean(r.data); l.online = meta({ code: code, version: r.version }, r);
      if (l.online.host || l.online.seat) { state.lobbies.push(l); S.save(); location.replace(dest + l.id); return; }
      if (l.online.invite) {
        claim(l, l.online.invite).then(function (ok) { if (ok) { state.lobbies.push(l); S.save(); location.replace(dest + l.id); } else location.hash = '#/'; });
        return;
      }
      app.innerHTML = '<h1>' + esc(l.nom) + '</h1><p class="sub">' + esc(l.course) + '</p><section class="panel" style="margin-top:14px"><h2>Qui es-tu ?</h2><div class="seats">' +
        l.order.map(function (pid) {
          var held = l.online.invited.indexOf(pid) >= 0, taken = held || l.online.seats.indexOf(pid) >= 0;
          return '<button class="choice seat" data-seat="' + pid + '"' + (taken ? ' disabled' : '') + '>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong>' + (taken ? '<span>' + (held ? 'réservé' : 'déjà pris') + '</span>' : '') + '</button>';
        }).join('') + '</div><button class="link" id="spect">Juste regarder</button></section>';
      function enter() { state.lobbies.push(l); S.save(); location.hash = dest + l.id; }
      $('#spect').onclick = enter;
      $('.seats').onclick = function (e) {
        var b = e.target.closest('[data-seat]'); if (!b || b.disabled) return;
        claim(l, b.getAttribute('data-seat')).then(function (ok) { if (ok) enter(); else route(); });
      };
    }).catch(function () {
      if (location.hash === here) app.innerHTML = '<div class="empty"><h3>' + OFFLINE + '</h3><button class="btn" id="again">Réessayer</button></div>', $('#again').onclick = route;
    });
  }

  /* ============================================================
     SALLE D'ATTENTE (lobby en ligne pas encore lancé)
     ============================================================ */
  function viewRoom(l) {
    var host = isHost(l), on = l.online;
    app.innerHTML = '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub">' + (l.course ? esc(l.course) + ' · ' : '') + 'Salle d’attente' + (on.team ? ' · équipe ' + esc(on.team.nom) : '') + '</p></div></div>' +
      '<section class="panel invite"><h2>Inviter les joueurs</h2><p class="code">' + esc(on.code) + '</p>' +
      '<div class="tools"><button class="btn small" id="share">Partager (WhatsApp, Messenger…)</button><a class="btn ghost small" href="#/favoris/' + l.id + '">★ Préparer mes favoris</a>' +
      (host ? '<a class="btn ghost small" href="#/reglages/' + l.id + '">Réglages</a>' : '') + '</div><p class="hint">Tes amis ouvrent le lien, ou cliquent sur « Rejoindre avec un code » sur le site.</p></section>' +
      '<section class="panel"><h2>Joueurs, dans l’ordre de passage</h2><div id="room"></div></section>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      (host ? '<button class="btn" id="start">Démarrer le draft</button>' + (isOwner(l) ? ' <button class="btn ghost small cancel-draft" id="kill">Supprimer le lobby</button>' : '')
        : '<div class="banner">Le draft commencera quand un admin le lancera.</div>');
    function render() {
      $('#room').innerHTML = l.order.map(function (pid, i) {
        var me = on.seat === pid, taken = (on.seats || []).indexOf(pid) >= 0, held = !taken && (on.invited || []).indexOf(pid) >= 0;
        return '<div class="orow"><span class="num">' + (i + 1) + '</span>' + avatar(l, pid, 32) + '<span class="oname">' + esc(pseudoOf(l, pid)) + roleTag(l, pid) + '</span>' +
          (me ? '<span class="badge done">C’est moi</span>' : taken ? '<span class="badge done">Présent</span>' + (host && pid !== on.creator ? '<button class="link txt" data-free="' + pid + '">Libérer</button>' : '')
            : held ? '<span class="badge">Invité</span>' + (host ? '<button class="link txt" data-free="' + pid + '">Libérer</button>' : '')
            : '<span class="badge">Pas encore là</span>' + (!on.seat ? '<button class="link txt" data-me="' + pid + '">C’est moi</button>' : '')) + '</div>';
      }).join('');
    }
    render();
    $('#room').onclick = function (e) {
      var me = e.target.closest('[data-me]'), fr = e.target.closest('[data-free]');
      if (me) claim(l, me.getAttribute('data-me')).then(function (ok) { if (ok) { on.seats = (on.seats || []).concat(on.seat); render(); } });
      if (fr) ask('Libérer cette place ? Le joueur devra rejoindre à nouveau.', 'Libérer').then(function (ok) {
        if (ok) O.rpc('cf_release', { p_code: on.code, p_player: fr.getAttribute('data-free') }).then(function () {
          on.seats = on.seats.filter(function (x) { return x !== fr.getAttribute('data-free'); }); on.invited = (on.invited || []).filter(function (x) { return x !== fr.getAttribute('data-free'); }); render();
        }).catch(function () { toast(OFFLINE); });
      });
    };
    $('#share').onclick = function () { shareInvite(l); }; bell($('.invite .tools'));
    if (host) {
      if (isOwner(l)) syncStartlist(l).then(function (r) { if (r === 'maj') toast('Partants officiels publiés : ' + l.riders.length + ' coureurs.'); });
      $('#start').onclick = function () {
        var btn = this; btn.disabled = true;
        function go() { l.status = 'draft'; l.turnStartedAt = O.now(); persist(l); route(); }
        syncStartlist(l).then(function (r) {
          btn.disabled = false;
          var miss = l.order.filter(function (p) { return (on.seats || []).indexOf(p) < 0; }), warn = [];
          if (r === 'attente') warn.push('Les partants de la course ne sont pas encore publiés : tous les coureurs sont proposés, même ceux qui ne seront pas au départ.');
          if (miss.length) warn.push('Pas encore là : ' + miss.map(function (p) { return pseudoOf(l, p); }).join(', ') + '. Ils pourront rejoindre en cours de route, et tu peux choisir pour eux.');
          if (!warn.length) return go();
          ask(warn.join(' ') + ' Démarrer ?', 'Démarrer').then(function (ok) { if (ok) go(); });
        });
      };
      if ($('#kill')) $('#kill').onclick = function () {
        ask('Supprimer ce lobby pour tout le monde ?', 'Supprimer').then(function (ok) { if (ok) removeLobby(l).then(function (d) { if (d) location.hash = '#/'; }); });
      };
    }
    var sig = settingsSig(l);
    cleanup = watch(l, 3000, function () { if (l.status !== 'attente' || settingsSig(l) !== sig) route(); else render(); });
  }

  /* Remplace la liste par les partants officiels dès qu'ils sont publiés (avant le premier pick seulement).
     Renvoie 'maj', 'ok' (déjà à jour), 'attente' (pas publiés) ou '' (course saisie à la main) */
  function syncStartlist(l) {
    if (!l.raceId || l.picks.length || l.listePerso) return Promise.resolve('');
    return Promise.all([F.race(l.raceId), ridersFor(l.raceId)]).then(function (res) {
      var list = res[0].startlist || [], known = res[1];
      if (list.length < l.order.length * L.rounds(l)) return 'attente';
      var a = {}; list.forEach(function (x) { a[L.normName(x.nom)] = true; });
      if (l.riders.length === list.length && l.riders.every(function (x) { return a[L.normName(x.nom)]; })) return 'ok';
      L.replacePool(l, L.ridersFromFeed(list, known)); persist(l);
      return 'maj';
    }).catch(function () { return 'attente'; });
  }

  function isAdminSeat(l, pid) { return !!(l.online && l.online.admins && l.online.admins.indexOf(pid) >= 0); }
  function roleTag(l, pid) {
    return l.online && l.online.creator === pid ? ' <span class="tag">Créateur</span>' : isAdminSeat(l, pid) ? ' <span class="tag">Admin</span>' : '';
  }
  // Ce qui oblige à redessiner toute la page quand un admin change les réglages
  function settingsSig(l) {
    return JSON.stringify([isHost(l), isOwner(l), l.nom, l.course, l.maxPicks, l.subs, l.timerSec, L.turnMode(l), l.mults, l.rules, l.order, l.players, l.riders.length]);
  }

  /* ============================================================
     DRAFT
     ============================================================ */
  function viewDraft(id) {
    var l = findLobby(id);
    if (!l) return viewNotFound();
    app.onclick = null;

    if (l.online && l.status === 'attente') return viewRoom(l);
    var online = !!l.online, host = isHost(l), sending = false;

    var selected = null, filter = 'Tous', query = '', viewPid = null, view = 'equipe', closed = {};
    var total = L.totalPicks(l), paused = false;
    if (!online && !L.isDone(l)) { l.turnStartedAt = Date.now(); S.save(); }
    function clock() { return online ? O.now() : Date.now(); }
    function mine() { return !online || l.online.seat === L.currentPlayerId(l); }

    var cats = ['Tous'].concat(Array.from(new Set(l.riders.map(catOf))).sort(function (a, b) { return (a === 'Autre') - (b === 'Autre') || a.localeCompare(b); }));

    app.innerHTML =
      '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub" id="sub"></p>' + '<div class="head-tools">' + (host ? '<a class="btn ghost small" href="#/reglages/' + l.id + '">Réglages</a>' : '') + (online ? '<button class="btn ghost small" id="seatBtn">Inviter · ' + esc(l.online.code) + '</button>' : '') + (host ? '<button class="btn ghost small cancel-draft" id="cancelDraft">Annuler la draft</button>' : '') + '</div></div>' +
      '<div class="timer" id="timer"><span class="tval" id="tval"></span><span class="tbar"><span class="tfill" id="tfill"></span></span></div></div>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<div class="banner" id="banner"></div>' +
      '<div class="draft-grid">' +
      '<section class="panel p-order"><h2>Ordre de draft</h2><div id="order"></div><div class="upcoming" id="upcoming"></div></section>' +
      '<section class="panel p-riders"><h2>Coureurs disponibles <span class="count" id="count"></span></h2>' +
      '<input type="search" id="search" placeholder="Rechercher un coureur ou une équipe…" autocomplete="off">' +
      '<div class="seg" id="seg"><button data-view="equipe">Par équipe pro</button><button data-view="points">Par points</button><button data-view="favoris">★ Favoris</button></div>' +
      '<div class="filters" id="filters"></div><div class="rider-list" id="riders"></div></section>' +
      '<section class="panel p-team"><h2 id="teamTitle">Sélection</h2><div id="team"></div></section>' +
      '</div>' +
      '<div class="actionbar" id="bar"></div>';

    var el = {
      sub: $('#sub'), timer: $('#timer'), tval: $('#tval'), tfill: $('#tfill'), banner: $('#banner'),
      order: $('#order'), upcoming: $('#upcoming'), count: $('#count'), filters: $('#filters'),
      riders: $('#riders'), seg: $('#seg'), team: $('#team'), teamTitle: $('#teamTitle'), bar: $('#bar'), search: $('#search')
    };

    function renderHead() {
      var done = L.isDone(l), n = l.picks.length, c = l.course ? esc(l.course) + ' · ' : '';
      el.sub.innerHTML = done ? c + 'Draft terminé · ' + total + ' picks'
        : c + 'Tour ' + L.roundOf(l, n) + '/' + L.rounds(l) + (L.roundOf(l, n) > l.maxPicks ? ' (remplaçants)' : '') + ' · Pick ' + (n + 1) + '/' + total + ' · ' + { serpent: 'aller-retour', rotation: 'le 1er passe dernier', inverse: 'ordre inversé après le 1er tour', fixe: 'même ordre' }[L.turnMode(l)];
      if (done) {
        el.banner.className = 'banner done';
        el.banner.innerHTML = '<strong>Draft terminé !</strong> <a class="btn small" href="#/resultats/' + l.id + '">' + (l.prono && online && l.online.seat && !l.online.pronoMine && !l.online.pronoShut && !l.pronoClos ? 'Faire mon pronostic' : 'Voir le classement') + '</a>';
      } else {
        var pid = L.currentPlayerId(l);
        el.banner.className = 'banner';
        el.banner.innerHTML = avatar(l, pid, 30) + (online && mine() ? '<strong>C’est à toi de choisir !</strong>' : '<span>Au tour de <strong>' + esc(pseudoOf(l, pid)) + '</strong></span>');
        el.banner.classList.toggle('me', online && mine());
      }
    }

    function renderOrder() {
      var cur = L.currentPlayerId(l), shown = viewPid || cur || l.order[0];
      el.order.innerHTML = l.order.map(function (pid) {
        var count = L.teamOf(l, pid).length, dots = '';
        for (var i = 0; i < L.rounds(l); i++) dots += '<i class="dot' + (i < count ? ' on' : '') + (i >= l.maxPicks ? ' sub' : '') + '"></i>';
        return '<button class="prow' + (pid === cur ? ' active' : '') + (pid === shown ? ' viewing' : '') + '" data-pid="' + pid + '">' +
          avatar(l, pid, 36) + '<span class="pinfo"><span class="pname">' + esc(pseudoOf(l, pid)) +
          (pid === cur ? '<span class="tag now">Joue</span>' : '') + '</span><span class="dots">' + dots + '</span></span></button>';
      }).join('');

      if (L.isDone(l)) { el.upcoming.innerHTML = ''; return; }
      var next = [];
      for (var i = l.picks.length + 1; i < Math.min(total, l.picks.length + 4); i++) next.push(esc(pseudoOf(l, L.playerAtPick(l, i))));
      el.upcoming.innerHTML = next.length ? 'À suivre : <strong>' + next.join('</strong> → <strong>') + '</strong>' : 'Dernier pick du draft.';
    }

    function renderFilters() {
      el.filters.style.display = cats.length > 2 ? '' : 'none';
      $$('button', el.seg).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); });
      el.filters.innerHTML = cats.map(function (c) {
        return '<button class="pill' + (c === filter ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>';
      }).join('');
    }

    function renderRiders() {
      var avail = L.available(l);
      if (selected && !avail.some(function (r) { return r.id === selected; })) selected = null;
      var q = norm(query);
      var list = avail.filter(function (r) {
        return (filter === 'Tous' || catOf(r) === filter) && (!q || norm(r.nom + ' ' + r.equipe).indexOf(q) >= 0);
      }).sort(function (a, b) { return (b.points_base - a.points_base) || a.nom.localeCompare(b.nom); });
      el.count.textContent = '(' + list.length + ')';
      function row(r) {
        var c = catOf(r);
        return '<div class="rwrap"><button class="rider' + (r.id === selected ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
          '<span class="r-main"><span class="r-name">' + esc(r.nom) + '</span>' + (view === 'equipe' ? '' : '<span class="r-team">' + esc(r.equipe) + '</span>') +
          (c !== 'Autre' ? '<span class="tag">' + esc(c) + '</span>' : '') + '</span><span class="r-pts">' + esc(r.points_base) + ' pts</span></button>' + star(r.nom) + '</div>';
      }
      var html = '';
      if (view === 'equipe') {
        var groups = {};
        list.forEach(function (r) { (groups[r.equipe] = groups[r.equipe] || []).push(r); });
        html = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'fr'); }).map(function (t) {
          var shut = closed[t] && !q;
          return '<button class="team-h" data-team="' + esc(t) + '" aria-expanded="' + !shut + '"><span>' + (shut ? '▸' : '▾') + ' ' + esc(t) + '</span><span>' + groups[t].length + '</span></button>' +
            (shut ? '' : groups[t].map(row).join(''));
        }).join('');
      } else if (view === 'favoris') {
        var mineF = favList(true).filter(function (r) { return (filter === 'Tous' || catOf(r) === filter) && (!q || norm(r.nom + ' ' + r.equipe).indexOf(q) >= 0); });
        el.count.textContent = '(' + mineF.filter(function (r) { return !takenBy(r.id); }).length + ')';
        html = mineF.map(function (r) {
          var who = takenBy(r.id);
          return who ? '<div class="rider gone"><span class="r-main"><span class="r-name">' + esc(r.nom) + '</span></span><span class="muted">pris par ' + esc(pseudoOf(l, who)) + '</span></div>' : row(r);
        }).join('') || '<div class="empty"><p>Aucun favori dans ce lobby. Clique sur ☆ à côté d’un coureur, ou prépare ta liste à l’avance.</p></div>';
        html += '<p class="hint"><a href="#/favoris/' + l.id + '">Ranger mes favoris dans l’ordre</a></p>';
      } else html = list.map(row).join('');
      el.riders.innerHTML = html || '<div class="empty">Aucun coureur ne correspond.</div>';
    }

    function takenBy(id) { var p = l.picks.filter(function (x) { return x.riderId === id; })[0]; return p ? p.playerId : null; }
    // Mes favoris présents dans ce lobby, dans mon ordre
    function favList(all) {
      return l.riders.filter(function (r) { return favIndex(r.nom) >= 0 && (all || !takenBy(r.id)); }).sort(function (a, b) { return favIndex(a.nom) - favIndex(b.nom); });
    }

    function renderTeam() {
      var pid = viewPid || L.currentPlayerId(l) || l.order[0];
      var team = L.teamOf(l, pid), html = '';
      el.teamTitle.textContent = 'Sélection de ' + pseudoOf(l, pid);
      for (var i = 0; i < L.rounds(l); i++) {
        var t = team[i], sub = i >= l.maxPicks, num = sub ? 'R' + (i - l.maxPicks + 1) : i + 1, mult = sub ? 'remplaçant' : '×' + esc(L.multAt(l, i));
        html += t
          ? '<div class="slot"><span class="num">' + num + '</span><span class="s-name">' + esc(t.rider.nom) +
            '<span class="s-team">' + esc(t.rider.equipe) + '</span></span><span class="mult">' + mult + '</span></div>'
          : '<div class="slot empty"><span class="num">' + num + '</span><span class="s-name">À choisir</span><span class="mult">' + mult + '</span></div>';
      }
      el.team.innerHTML = html;
    }

    function renderBar() {
      if (L.isDone(l)) {
        el.bar.innerHTML = '<div class="bar-info"><strong>Le draft est terminé</strong></div>' +
          '<div class="bar-actions">' + (host && l.picks.length ? '<button class="btn ghost small" id="undo">Annuler le dernier pick</button>' : '') +
          '<a class="btn" href="#/resultats/' + l.id + '">Voir le classement</a></div>';
        return;
      }
      var cur = L.currentPlayerId(l);
      var r = selected ? L.riderById(l, selected) : null;
      el.bar.innerHTML =
        '<div class="bar-info">' + (r
          ? '<strong>' + esc(r.nom) + '</strong><span>' + esc(r.equipe) + ' · ' + esc(r.points_base) + ' pts · ' + (L.teamOf(l, cur).length >= l.maxPicks ? 'remplaçant' : 'compte ×' + esc(L.multAt(l, L.teamOf(l, cur).length))) + '</span>'
          : '<span>Sélectionne un coureur pour <strong>' + esc(pseudoOf(l, cur)) + '</strong></span>') + '</div>' +
        '<div class="bar-actions">' + (host && l.picks.length ? '<button class="btn ghost small" id="undo">Annuler le dernier pick</button>' : '') +
        (mine() || host
          ? '<button class="btn" id="choose"' + (r && !sending ? '' : ' disabled') + '>' + (r ? 'Choisir ' + esc(r.nom) : 'Choisir') + (mine() ? '' : ' pour ' + esc(pseudoOf(l, cur))) + '</button>'
          : '<button class="btn" disabled>Attends ton tour</button>') + '</div>';
    }

    function renderAll() { renderHead(); renderOrder(); renderFilters(); renderRiders(); renderTeam(); renderBar(); tick(); }

    function doPick(riderId) {
      if (online) {
        if (sending) return false;
        sending = true; renderBar();
        var on = l.online, pid = L.currentPlayerId(l);
        O.rpc('cf_pick', { p_code: on.code, p_player: pid, p_rider: riderId, p_n: l.picks.length }).then(function (r) {
          sending = false;
          if (!r.ok) toast(ERR[r.error] || 'Choix refusé.'); else { selected = null; O.push.ping(on.code); }
          return pull(l).then(function () { viewPid = null; renderAll(); });
        }).catch(function () { sending = false; toast(OFFLINE); renderBar(); });
        return false;
      }
      try { L.makePick(l, riderId); } catch (err) { toast(err.message); return false; }
      S.save();
      selected = null; viewPid = null;
      renderAll();
      if (L.isDone(l)) toast('Draft terminé !');
      return true;
    }

    function autoPick() {
      var ok = selected && L.available(l).some(function (r) { return r.id === selected; });
      var fav = mine() && online ? favList(false)[0] : null;
      var rid = ok ? selected : (fav || L.bestAvailable(l) || {}).id;
      if (!rid) return;
      var who = pseudoOf(l, L.currentPlayerId(l)), r = L.riderById(l, rid);
      if (doPick(rid)) toast('Temps écoulé : ' + r.nom + ' choisi pour ' + who);
    }

    function tick() {
      if (paused) return;
      if (L.isDone(l)) { el.timer.classList.add('hidden'); return; }
      el.timer.classList.remove('hidden');
      if (!l.timerSec) { el.tval.textContent = '∞'; el.tfill.style.width = '100%'; el.timer.classList.remove('urgent'); return; }
      var elapsed = (clock() - l.turnStartedAt) / 1000;
      var rem = Math.ceil(l.timerSec - elapsed);
      el.tval.textContent = fmtTime(rem);
      el.tfill.style.width = Math.max(0, Math.min(100, (l.timerSec - elapsed) / l.timerSec * 100)) + '%';
      el.timer.classList.toggle('urgent', rem <= 10);
      // En ligne : l'appareil du joueur choisit ; s'il est absent, celui de l'hôte prend le relais après 4 s.
      if (rem <= 0 && !sending && (mine() || (host && rem <= -4))) autoPick();
    }

    el.riders.onclick = function (e) {
      var h = e.target.closest('.team-h');
      if (h) { var t = h.getAttribute('data-team'); closed[t] = !closed[t]; renderRiders(); return; }
      var f = e.target.closest('[data-fav]');
      if (f) { var top = el.riders.scrollTop; toggleFav(f.getAttribute('data-fav')); renderRiders(); el.riders.scrollTop = top; return; }
      var b = e.target.closest('.rider[data-id]'); if (!b) return;
      selected = (selected === b.getAttribute('data-id')) ? null : b.getAttribute('data-id');
      renderRiders(); renderBar();
    };
    el.seg.onclick = function (e) {
      var b = e.target.closest('[data-view]'); if (!b) return;
      view = b.getAttribute('data-view'); el.riders.scrollTop = 0; renderFilters(); renderRiders();
    };
    if (host) $('#cancelDraft').onclick = function () {
      var since = Date.now(); paused = true;
      choose('Annuler la draft « ' + l.nom + ' » ?', [
        ['zero', 'Recommencer à zéro', 'Efface tous les choix, garde les joueurs, l’ordre et les règles.'],
        ['suppr', 'Supprimer le lobby', 'Tout est effacé définitivement.']
      ].slice(0, isOwner(l) ? 2 : 1)).then(function (v) {
        paused = false;
        if (v === 'suppr') { removeLobby(l).then(function (d) { if (d) { location.hash = '#/'; toast('Draft annulée.'); } }); return; }
        if (v === 'zero') { l.picks = []; l.status = 'draft'; l.turnStartedAt = clock(); selected = null; viewPid = null; toast('Le draft repart à zéro.'); }
        else if (online) { renderAll(); return; }
        else l.turnStartedAt += Date.now() - since;      // le chrono était en pause
        persist(l); renderAll();
      });
    };
    el.filters.onclick = function (e) {
      var b = e.target.closest('.pill'); if (!b) return;
      filter = b.getAttribute('data-cat'); renderFilters(); renderRiders();
    };
    el.order.onclick = function (e) {
      var b = e.target.closest('.prow'); if (!b) return;
      var pid = b.getAttribute('data-pid');
      viewPid = (pid === L.currentPlayerId(l)) ? null : pid;
      renderOrder(); renderTeam();
    };
    el.search.oninput = function () { query = el.search.value; renderRiders(); };
    el.bar.onclick = function (e) {
      if (e.target.closest('#choose') && selected) doPick(selected);
      else if (e.target.closest('#undo')) {
        var p = L.undoLast(l, clock()); persist(l);
        if (p) { var r = L.riderById(l, p.riderId); toast('Pick annulé : ' + (r ? r.nom : '')); }
        selected = null; viewPid = null; renderAll();
      }
    };

    renderAll();
    var h = setInterval(tick, 500), stopWatch = null;
    if (online) {
      $('#seatBtn').onclick = function () { roomInfo(l); }; if (!L.isDone(l)) bell($('.head-tools'));
      var seen = l.picks.length, sig = settingsSig(l);
      stopWatch = watch(l, 2000, function (changed) {
        if (!changed) return;
        if (l.status === 'attente' || settingsSig(l) !== sig) return route();
        if (l.picks.length > seen) {
          var p = l.picks[l.picks.length - 1], r = L.riderById(l, p.riderId);
          if (p.playerId !== l.online.seat && r) toast(pseudoOf(l, p.playerId) + ' a choisi ' + r.nom);
          if (mine() && !L.isDone(l) && navigator.vibrate) navigator.vibrate(200);
        }
        seen = l.picks.length; renderAll();
      });
    }
    cleanup = function () { clearInterval(h); if (stopWatch) stopWatch(); };
  }

  // Code, lien et place des joueurs pendant le draft
  function roomInfo(l) {
    var on = l.online, host = isHost(l);
    var opts = [['lien', 'Partager l’invitation', 'WhatsApp, Messenger, SMS… Code ' + on.code]];
    l.order.forEach(function (pid) {
      var taken = (on.seats || []).indexOf(pid) >= 0;
      if (!on.seat && !taken && (on.invited || []).indexOf(pid) < 0) opts.push(['me:' + pid, 'Je suis ' + pseudoOf(l, pid), 'Prendre cette place']);
      if (host && taken && pid !== on.seat && pid !== on.creator) opts.push(['fr:' + pid, 'Libérer la place de ' + pseudoOf(l, pid), 'Un autre compte pourra la prendre']);
    });
    choose('Lobby en ligne', opts, 'Fermer').then(function (v) {
      if (v === 'lien') shareInvite(l);
      if (v.indexOf('me:') === 0) claim(l, v.slice(3)).then(function (ok) { if (ok) route(); });
      if (v.indexOf('fr:') === 0) O.rpc('cf_release', { p_code: on.code, p_player: v.slice(3) }).then(function (r) { toast(r.ok ? 'Place libérée.' : ERR[r.error] || 'Refusé.'); }).catch(function () { toast(OFFLINE); });
    });
  }

  /* ============================================================
     CLASSEMENT / RÉSULTATS
     ============================================================ */
  function viewResults(id) {
    var l = findLobby(id);
    if (!l) return viewNotFound();
    app.onclick = null;
    var total = L.totalPicks(l), host = isHost(l);

    app.innerHTML =
      '<div class="draft-head"><div><h1>Classement</h1><p class="sub">' + esc(l.nom) + (l.course ? ' · ' + esc(l.course) : '') + '</p></div>' +
      '<div class="head-tools"><button class="btn small" id="shareRank">Partager</button>' + (host ? '<a class="btn ghost small" href="#/reglages/' + l.id + '">Réglages</a>' : '') + '<a class="btn ghost small" href="#/draft/' + l.id + '">← Draft</a></div></div>' +
      (L.isDone(l) ? '' : '<div class="notice">Draft en cours : ' + l.picks.length + '/' + total + ' picks. Le classement se base sur les picks déjà faits.</div>') +
      '<section class="panel"><h2>Classement</h2><div id="ranking"></div></section>' +
      '<section class="panel" id="evoBox"><h2>Évolution du classement</h2><div id="evo"></div></section>' +
      '<section class="panel" id="proBox"></section><section class="panel" id="troBox"></section>' +
      '<section class="panel"><h2>Sélections</h2><div class="teams" id="teams"></div><div id="outs"></div></section>' +
      '<section class="panel" id="feedRes"><h2>Résultats automatiques</h2><div class="inline-form"><select id="frCourse" aria-label="Course"><option value="">Chargement…</option></select>' +
      '<button class="btn small" id="frGo" type="button">Mettre à jour</button></div><p class="hint" id="frInfo"></p></section><div id="flash"></div>' + (host ? '<details class="panel" id="colBox"><summary>Coller un résultat</summary><div id="colIn"></div></details>' : '') +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<section class="panel"><h2>Courses et points</h2>' +
      '<p class="muted" id="coursesNote">Points avant multiplicateur. « + Points par catégorie » sert à ce qui n’est pas importé (2e à 5e des maillots du jour, tes catégories…). Tes ajouts et corrections sont gardés lors des mises à jour.</p>' +
      '<form class="inline-form" id="addCourse"><input type="text" name="nom" placeholder="Ex. Étape 1 – Barcelone" maxlength="60" required><button class="btn small" type="submit">Ajouter</button></form>' +
      '<div id="courses"></div></section>';

    function renderRanking() {
      var rows = L.scores(l), bonus = rows.some(function (r) { return r.prono; });
      var head = '<th>#</th><th>Joueur</th>' + l.courses.map(function (c) { return '<th class="num" title="' + esc(c.nom) + '">' + esc(c.nom.length > 14 ? c.nom.slice(0, 13) + '…' : c.nom) + '</th>'; }).join('') + (bonus ? '<th class="num">Pronostics</th>' : '') + '<th class="num">Total</th>';
      var body = rows.map(function (r) {
        return '<tr><td class="rank' + (r.rank === 1 ? ' r1' : '') + '">' + r.rank + '</td>' +
          '<td><span class="player-cell">' + avatar(l, r.playerId, 34) + esc(pseudoOf(l, r.playerId)) + '</span></td>' +
          r.perCourse.map(function (v) { return '<td class="num">' + v + '</td>'; }).join('') + (bonus ? '<td class="num">+' + r.prono + '</td>' : '') +
          '<td class="num total">' + r.total + '</td></tr>';
      }).join('');
      $('#ranking').innerHTML = '<div class="table-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
        (l.courses.length ? '' : '<p class="hint">Aucun point saisi pour l’instant : ajoute une course ci-dessous.</p>');
    }

    function renderTeams() {
      $('#teams').innerHTML = l.order.map(function (pid) {
        var up = L.lineup(l, pid), sum = 0;
        var items = up.slots.map(function (slot) {
          return slot.chain.map(function (k, j) {
            var r = L.riderById(l, k.riderId), base = L.linkPoints(l, k), pts = Math.round(base * slot.mult * 100) / 100; sum += pts;
            return '<li' + (j ? ' class="sub-in"' : '') + '><span>' + (j ? '↳ ' : '') + esc(r ? r.nom : '?') + (slot.mult !== 1 ? ' <small>' + base + ' ×' + slot.mult + '</small>' : '') +
              (j ? ' <small>remplaçant, dès l’étape ' + k.from + '</small>' : '') + (k.to ? ' <small class="out">abandon, plus de points dès l’étape ' + k.to + '</small>' : '') + '</span><strong>' + pts + '</strong></li>';
          }).join('');
        }).join('') + up.bench.map(function (id) {
          var r = L.riderById(l, id), o = L.outAt(l, id);
          return '<li class="muted"><span>' + esc(r ? r.nom : '?') + ' <small>' + (o ? 'remplaçant, abandon' : 'remplaçant en attente') + '</small></span><span>–</span></li>';
        }).join('') || '<li class="muted"><span>Aucun coureur</span></li>';
        var pr = L.scores(l).filter(function (r) { return r.playerId === pid; })[0];
        if (pr && pr.prono) { sum += pr.prono; items += '<li><span>Pronostics <small>' + pr.exact + ' bien placé(s)</small></span><strong>' + pr.prono + '</strong></li>'; }
        return '<div class="team-card"><header>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong><span class="total">' + Math.round(sum * 100) / 100 + '</span></header><ul>' + items + '</ul></div>';
      }).join('');
    }

    /* Abandons : importés avec les partants, ou déclarés par un admin */
    function renderOuts() {
      if (!host || !l.picks.length) { $('#outs').innerHTML = ''; return; }
      var ids = l.picks.map(function (p) { return p.riderId; }), man = l.outsManual || {};
      var list = ids.filter(function (id) { return man[id] !== undefined; }).map(function (id) {
        return '<li><span>' + esc(L.riderById(l, id).nom) + ' · ' + (man[id] ? 'plus de points dès l’étape ' + man[id] : 'toujours en course') + '</span><button class="link danger" data-rmo="' + esc(id) + '">Retirer</button></li>';
      }).join('');
      $('#outs').innerHTML = '<details class="outs bonus"' + (renderOuts.open ? ' open' : '') + '><summary>Déclarer ou corriger un abandon</summary>' +
        '<p class="hint">Les abandons sont importés tout seuls, avec la liste des partants. Sers-toi de ceci s’il en manque un. Abandon pendant l’étape 5 : écris 6. Non-partant à l’étape 5 : écris 5. Toujours en course : écris 0.</p>' +
        (list ? '<ul>' + list + '</ul>' : '') + '<div class="bonus-form"><select id="o_r" aria-label="Coureur">' + l.order.map(function (pid) {
          return '<optgroup label="' + esc(pseudoOf(l, pid)) + '">' + L.teamOf(l, pid).map(function (t) { return '<option value="' + esc(t.pick.riderId) + '">' + esc(t.rider.nom) + '</option>'; }).join('') + '</optgroup>';
        }).join('') + '</select><input type="number" id="o_n" min="0" max="30" placeholder="1re étape manquée" aria-label="Première étape manquée"><button class="btn small" id="o_ok">Enregistrer</button></div></details>';
      $('#outs details').ontoggle = function () { renderOuts.open = this.open; };
    }
    renderOuts.open = false;
    $('#outs').onclick = function (e) {
      var rm = e.target.closest('[data-rmo]');
      if (rm) delete l.outsManual[rm.getAttribute('data-rmo')];
      else if (e.target.id === 'o_ok') {
        var n = parseInt($('#o_n').value, 10);
        if (!(n >= 0 && n <= 30)) return toast('Écris un numéro d’étape.');
        (l.outsManual = l.outsManual || {})[$('#o_r').value] = n;
      } else return;
      persist(l); resync(); renderCourses(); refresh(); toast('Classement recalculé.');
    };
    var lastFeed = null;
    function resync() { if (lastFeed && lastFeed.id === l.raceId) L.syncRace(l, lastFeed); }

    function renderCourses() {
      if (!l.courses.length) { $('#courses').innerHTML = ''; return; }
      $('#courses').innerHTML = l.courses.map(function (c) {
        var groups = l.order.map(function (pid) {
          var team = L.teamOf(l, pid);
          if (!team.length) return '';
          return '<div class="pts-group-title">' + avatar(l, pid, 22) + esc(pseudoOf(l, pid)) + '</div>' +
            team.map(function (t) {
              var v = c.points[t.pick.riderId];
              return '<label class="pts-row"><span>' + esc(t.rider.nom) + '<span class="who">' + esc(t.rider.equipe) + '</span></span>' +
                '<input type="number" step="any" inputmode="decimal" data-c="' + c.id + '" data-r="' + esc(t.pick.riderId) + '" value="' + (v === undefined ? '' : esc(v)) + '" placeholder="0"' + (host ? '' : ' disabled') + '></label>';
            }).join('');
        }).join('');
        return '<div class="course-card"><header><h3>' + esc(c.nom) + '</h3>' + (host ? '<button class="link danger" data-delc="' + c.id + '">Supprimer</button>' : '') + '</header>' +
          '<div class="pts-grid">' + (groups || '<p class="muted">Aucun coureur drafté.</p>') + '</div>' + (groups ? bonusHTML(c) : '') + '</div>';
      }).join('');
    }

    var openBonus = null;
    function bonusHTML(c) {
      var r = L.rulesOf(l), cats = L.catsOf(r, l.customCats);
      function label(k) { var x = cats.filter(function (y) { return y.k === k; })[0]; return x ? x.label : 'Bonus'; }
      var list = (c.bonus || []).map(function (b, i) {
        var rd = L.riderById(l, b.riderId);
        return '<li><span>' + esc(rd ? rd.nom : '?') + ' · ' + esc(label(b.k)) + ', ' + nth(b.place) + '</span><strong>+' + esc(b.pts) + '</strong>' + (host ? '<button class="link danger" data-rmb="' + i + '" data-c="' + c.id + '">Retirer</button>' : '') + '</li>';
      }).join('');
      var form = '';
      if (openBonus === c.id) {
        var riders = l.order.map(function (pid) {
          var t = L.teamOf(l, pid);
          return t.length ? '<optgroup label="' + esc(pseudoOf(l, pid)) + '">' + t.map(function (x) { return '<option value="' + esc(x.pick.riderId) + '">' + esc(x.rider.nom) + '</option>'; }).join('') + '</optgroup>' : '';
        }).join('');
        var what = cats.slice().sort(function (a, b) { return (a.auto ? 1 : 0) - (b.auto ? 1 : 0); }).filter(function (x) { return r[x.k].length; }).map(function (x) {
          return '<optgroup label="' + esc(x.label) + '">' + r[x.k].map(function (v, i) { return '<option value="' + x.k + ':' + i + '">' + esc(x.label) + ', ' + nth(i) + ' (+' + v + ')</option>'; }).join('') + '</optgroup>';
        }).join('');
        form = '<div class="bonus-form"><select class="b-r" aria-label="Coureur">' + riders + '</select><select class="b-k" aria-label="Catégorie et place">' + what + '</select><button class="btn small" data-okb="' + c.id + '">Ajouter</button></div>';
      }
      return '<div class="bonus">' + (list ? '<ul>' + list + '</ul>' : '') + form + (host ? '<button class="link" data-openb="' + c.id + '">' + (openBonus === c.id ? 'Fermer' : '+ Points par catégorie') + '</button>' : '') + '</div>';
    }

    var pro = pronoPanel(l, $('#proBox'), function () { refresh(); }), tro = trophyPanel(l, $('#troBox'));
    var evo = evolutionChart(l, $('#evoBox'), $('#evo'));
    function refresh() { renderRanking(); evo(); pro(); tro(); renderTeams(); renderOuts(); }
    $('#shareRank').onclick = function () { shareRanking(l); };

    $('#addCourse').onsubmit = function (e) {
      e.preventDefault();
      var nom = this.nom.value.trim(); if (!nom) return;
      l.courses.push({ id: L.uid('c'), nom: nom, points: {} });
      persist(l); this.reset(); renderCourses(); refresh();
    };
    $('#courses').oninput = function (e) {
      var inp = e.target.closest('input[data-c]'); if (!inp) return;
      var c = l.courses.filter(function (x) { return x.id === inp.getAttribute('data-c'); })[0]; if (!c) return;
      var rid = inp.getAttribute('data-r');
      if (inp.value === '') { delete c.points[rid]; if (c.manual) delete c.manual[rid]; }
      else { c.points[rid] = Number(inp.value); if (c.feed) (c.manual = c.manual || {})[rid] = c.points[rid]; }
      persist(l); refresh();
    };
    $('#courses').onclick = function (e) {
      var x = e.target.closest('[data-openb],[data-okb],[data-rmb]');
      if (x) {
        var cid = x.getAttribute('data-openb') || x.getAttribute('data-okb') || x.getAttribute('data-c');
        var co = l.courses.filter(function (y) { return y.id === cid; })[0]; if (!co) return;
        if (x.hasAttribute('data-openb')) openBonus = openBonus === cid ? null : cid;
        else if (x.hasAttribute('data-rmb')) co.bonus.splice(Number(x.getAttribute('data-rmb')), 1);
        else {
          var kv = $('.b-k', x.parentNode).value.split(':'), place = Number(kv[1]);
          (co.bonus = co.bonus || []).push({ riderId: $('.b-r', x.parentNode).value, k: kv[0], place: place, pts: L.rulesOf(l)[kv[0]][place] });
        }
        resync(); persist(l); renderCourses(); refresh(); return;      // une place saisie à la main remplace la place importée
      }
      var b = e.target.closest('[data-delc]'); if (!b) return;
      var c = l.courses.filter(function (x) { return x.id === b.getAttribute('data-delc'); })[0];
      if (c) ask('Supprimer « ' + c.nom + ' » et ses points ?', 'Supprimer').then(function (ok) {
        if (!ok) return;
        l.courses = l.courses.filter(function (x) { return x.id !== c.id; });
        persist(l); renderCourses(); refresh();
      });
    };

    /* ----- Résultats automatiques : mis à jour à chaque ouverture de la page ----- */
    function sync(asked) {
      var id = $('#frCourse').value, info = $('#frInfo');
      if (!id) { info.textContent = 'Choisis la course de ce lobby pour importer ses points.'; return; }
      info.textContent = 'Mise à jour…';
      F.race(id).catch(function () { return { id: id }; }).then(function (d) {
        if (!$('#frInfo')) return;
        if (l.raceId && l.raceId !== id) { l.colles = {}; l.flash = ''; l.pcs = ''; }
        if (l.raceId && l.raceId !== id) l.courses = l.courses.filter(function (c) { return !c.feed; });
        var before = JSON.stringify([l.raceId, l.courses, l.outs]); lastFeed = d;
        l.raceId = id;
        var n = L.syncRace(l, d);
        // Un seul appareil enregistre l'import automatique (celui du créateur), sinon les admins se gênent
        if ((isOwner(l) || (host && asked)) && JSON.stringify([l.raceId, l.courses, l.outs]) !== before) persist(l); else S.save(); renderCourses(); refresh(); drawExtra();
        info.textContent = n ? n + ' résultat(s) à jour. Source : Wikipédia (top 10 uniquement).' : 'Pas encore de résultat pour cette course.';
        if (asked) toast(n ? 'Points mis à jour.' : 'Pas encore de résultat.');
      }).catch(function () { if ($('#frInfo')) info.textContent = 'Pas encore de résultat pour cette course.'; });
    }
    loadRaces().then(function (cs) {
      if (!$('#frCourse')) return;
      races = cs; drawExtra();
      if (!cs.length) { $('#frCourse').innerHTML = '<option value="">Aucune course</option>'; $('#frInfo').textContent = 'Les résultats automatiques sont disponibles sur le site en ligne.'; return; }
      if (host) raceSelect($('#frCourse'), cs, l.raceId, '<option value="">Choisir la course…</option>', '', true);
      else { $('#frCourse').innerHTML = '<option value="">Choisir la course…</option>' + raceOptions(cs.filter(function (c) { return c.id === l.raceId; })); $('#frCourse').value = $('#frCourse optgroup') ? l.raceId : ''; }
      sync(false);
    });
    $('#frGo').onclick = function () { sync(true); };

    /* ----- Coller un résultat : le classement copié devient des points ----- */
    var shown = null, races = [];
    function drawExtra() {
      var c = races.filter(function (x) { return x.id === l.raceId; })[0];
      if (shown === l.raceId || !$('#flash')) return;
      shown = l.raceId;
      if (c) flashBox($('#flash'), c, l, false); else $('#flash').innerHTML = '';
      if (host) drawPaste(c);
    }
    var COLS = [['res', 'Arrivée de l’étape', ''], ['cg', 'Classement général', '/gc'], ['pts', 'Classement par points', '/points'], ['mont', 'Meilleur grimpeur', '/mountain'], ['jeunes', 'Meilleur jeune', '/youth']];
    function keyName(k) {
      var p = k.split('-'), n = function (x) { return COLS.filter(function (y) { return y[0] === x; })[0][1]; };
      return k === 'result' ? 'Résultat de la course' : p[0] === 'f' ? 'Final : ' + n(p[1]) : 'Étape ' + p[1] + ' : ' + n(p[2]);
    }
    function drawPaste(c) {
      var box = $('#colIn'), read = null, one = c ? c.oneday : !!(l.rules && l.rules.course && !l.rules.etape), stages = '';
      for (var i = 0; i <= 21; i++) stages += '<option value="s-' + i + '"' + (i === 1 ? ' selected' : '') + '>' + (i ? 'Étape ' + i : 'Prologue') + '</option>';
      box.innerHTML = '<p class="muted">Les points se calculent tout seuls avec les règles du lobby. Ce que tu colles remplace le résultat automatique.</p><div class="inline-form">' +
        (one ? '<select id="colWhen" aria-label="Quoi"><option value="result">Résultat de la course</option></select>' : '<select id="colWhen" aria-label="Quand">' + stages + '<option value="f">Classements finaux</option></select><select id="colWhat" aria-label="Classement"></select>') + '</div>' +
        '<ol class="paste-steps"><li>Ouvre ce classement : <a id="colLink" target="_blank" rel="noopener">page Cyclingflash</a> (ou un autre site).</li><li>Sur cette page : <strong>Ctrl+A</strong>, puis <strong>Ctrl+C</strong>.</li>' +
        '<li>Clique dans ce cadre, puis <strong>Ctrl+V</strong> :<textarea id="colTxt" aria-label="Classement copié" placeholder="Colle ici"></textarea></li></ol><div id="colSee" role="status"></div><button class="btn small" type="button" id="colOk" disabled>Enregistrer ces points</button><div id="colList"></div>';
      function key() { var w = $('#colWhen').value; return w === 'result' ? w : w + '-' + $('#colWhat').value; }
      function link() {
        var w = $('#colWhen').value, what = $('#colWhat') ? $('#colWhat').value : '', tail = (COLS.filter(function (x) { return x[0] === what; })[0] || ['', '', ''])[2];
        $('#colLink').href = c ? 'https://cyclingflash.com/race/' + flashOf(c, l) + '/result' + (w === 'result' ? '' : w === 'f' ? tail : '/stage-' + w.slice(2) + tail) : 'https://cyclingflash.com/calendar';
      }
      function what() {
        if ($('#colWhat')) { var f = $('#colWhen').value === 'f', was = $('#colWhat').value; $('#colWhat').innerHTML = COLS.filter(function (x) { return !f || x[0] !== 'res'; }).map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join(''); if (was && !(f && was === 'res')) $('#colWhat').value = was; }
        link();
      }
      function see(list) {
        read = list.length ? L.matchResult(list, l.riders).slice(0, 30) : null; $('#colOk').disabled = !read;
        $('#colSee').innerHTML = read ? '<table><tbody>' + read.slice(0, 10).map(function (r) { return '<tr><td class="rank">' + r.rank + '</td><td>' + esc(r.nom) + (r.ok ? '' : ' <small class="muted">pas dans la liste du lobby</small>') + '</td></tr>'; }).join('') + '</tbody></table>'
          : $('#colTxt').value.trim() ? '<p class="notice">Aucun classement reconnu : copie bien toute la page du classement.</p>' : '';
      }
      function list() {
        $('#colList').innerHTML = Object.keys(l.colles || {}).map(function (k) { return '<div class="orow"><span class="oname">' + esc(keyName(k)) + ' <small class="muted">1er : ' + esc((l.colles[k][0] || {}).nom || '') + '</small></span><button type="button" class="link txt danger" data-cx="' + k + '">Retirer</button></div>'; }).join('');
      }
      // Repart de la dernière version en ligne pour ne rien écraser
      function save(change, msg) {
        (l.online ? (l.online.busy || l.online.dirty ? Promise.reject(new Error('busy')) : pull(l)) : Promise.resolve()).then(function () {
          if (!isHost(l)) return toast(ERR.role);
          l.colles = l.colles || {}; change();
          L.syncRace(l, lastFeed && lastFeed.id === l.raceId ? lastFeed : { id: l.raceId || 'perso' });
          persist(l); renderCourses(); refresh(); list(); toast(msg);
        }).catch(function (e) { toast(e.message === 'busy' ? 'Enregistrement en cours, réessaie dans deux secondes.' : OFFLINE); });
      }
      $('#colWhen').onchange = what; if ($('#colWhat')) $('#colWhat').onchange = link; what(); list();
      $('#colTxt').onpaste = function (e) {
        var html = e.clipboardData && e.clipboardData.getData('text/html'), got = html ? resultFromHTML(html) : [];
        if (got.length < 3) return;
        e.preventDefault(); this.value = got.map(function (r) { return r.rank + ' ' + r.nom; }).join('\n'); see(got);
      };
      $('#colTxt').oninput = function () { see(L.parseResult(this.value, l.riders)); };
      $('#colOk').onclick = function () {
        var k = key(), rows = read.map(function (r) { return { rank: r.rank, nom: r.nom }; });
        save(function () { l.colles[k] = rows; }, keyName(k) + ' : points enregistrés.'); $('#colTxt').value = ''; see([]);
      };
      $('#colList').onclick = function (e) {
        var b = e.target.closest('[data-cx]'); if (!b) return;
        var k = b.getAttribute('data-cx');
        save(function () {
          delete l.colles[k];
          var f = (l.raceId || 'perso') + '/' + (k === 'result' ? 'result' : k[0] === 'f' ? 'final' : 'stage-' + k.split('-')[1]);
          l.courses.forEach(function (x) { if (x.feed === f) x.points = Object.assign({}, x.manual); });
          l.courses = l.courses.filter(function (x) { return x.feed !== f || (x.bonus || []).length || Object.keys(x.manual || {}).length; });
        }, 'Résultat retiré.');
      };
    }

    if (!host) {
      $('#addCourse').style.display = 'none'; $('#frCourse').disabled = true;
      $('#coursesNote').textContent = 'Points avant multiplicateur. Seuls les admins du lobby peuvent les corriger.';
    }
    var sig = settingsSig(l);
    if (l.online) cleanup = watch(l, 10000, function (changed) {
      if (!changed) return;
      if (settingsSig(l) !== sig) return route();
      if (document.activeElement && document.activeElement.matches('#courses input')) return refresh();
      renderCourses(); refresh(); if ($('#frCourse').value) sync(false);
    });

    renderCourses(); refresh();
  }

  /* ============================================================
     ÉQUIPE : un groupe d'amis, ses lobbies communs et ses statistiques
     ============================================================ */
  var teamCache = {};      // { équipe: { code: { version, l, who } } }, en mémoire seulement
  var NEED_SQL = 'Les équipes demandent de relancer une fois le texte SQL dans Supabase (étape 3 du tutoriel).';

  // null si la base n'est pas à jour ou injoignable
  function loadTeams() {
    if (!O.ready() || !O.user()) return Promise.resolve(null);
    return O.rpc('cf_teams', { p_pseudo: O.user().pseudo }).then(function (r) { state.teams = r; S.save(); loadTeams.err = ''; return r; })
      .catch(function (e) { loadTeams.err = e.status === 404 ? NEED_SQL : OFFLINE; return null; });
  }
  function teamAct(t, action, arg, done) {
    return O.rpc('cf_team_edit', { p_team: t.id, p_action: action, p_arg: arg || null }).then(function (r) {
      if (!r.ok) { toast(ERR[r.error] || 'Refusé.'); return false; }
      toast(done); return loadTeams().then(function () { return true; });
    }).catch(function () { toast(OFFLINE); return false; });
  }
  function shareTeam(t) {
    share('Équipe ' + t.nom, '🚴 Rejoins mon équipe « ' + t.nom + ' » sur ' + CFG.brand + ' : on fait nos drafts ensemble et on compare nos stats.\nCode : ' + t.code, siteLink('#/equipe/rejoindre/' + t.code));
  }
  // La course est-elle finie ? Sans date connue (course saisie à la main), on considère que oui.
  function raceOver(l) { var end = (state.raceEnds || {})[l.raceId]; return !end || end < today(); }

  // Lobbies de l'équipe, avec les derniers résultats
  function teamEntries(t) {
    var c = teamCache[t.id] = teamCache[t.id] || {}, known = {};
    Object.keys(c).forEach(function (k) { known[k] = c[k].version; });
    return Promise.all([O.rpc('cf_team_lobbies', { p_team: t.id, p_known: known }), loadRaces()]).then(function (res) {
      if (res[0].error) throw new Error(res[0].error);
      var fresh = {}, races = {};
      res[0].lobbies.forEach(function (x) {
        try { fresh[x.code] = { code: x.code, version: x.version, who: x.who, l: x.data ? O.clean(x.data) : c[x.code].l }; } catch (e) { /* lobby illisible : ignoré */ }
      });
      teamCache[t.id] = fresh;
      var list = Object.keys(fresh).map(function (k) { return fresh[k]; });
      return Promise.all(list.map(function (e) {
        var id = e.l.raceId; if (!id) return null;
        races[id] = races[id] || F.race(id).catch(function () { return { id: id }; });
        return races[id].then(function (d) { if (d) L.syncRace(e.l, d); });
      })).then(function () { list.forEach(function (e) { e.over = raceOver(e.l); }); return list; });
    });
  }

  function viewTeamJoin(code) {
    app.onclick = null;
    code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    var here = location.hash;
    app.innerHTML = '<p class="muted">Recherche de l’équipe…</p>';
    O.rpc('cf_team_peek', { p_code: code }).then(function (r) {
      if (location.hash !== here) return;
      if (!r) { app.innerHTML = '<div class="empty"><h3>Aucune équipe avec ce code</h3><p>Le lien a peut-être été changé : demandes-en un nouveau.</p><a class="btn" href="#/equipe">Mes équipes</a></div>'; return; }
      if (r.dedans) { location.replace('#/equipe/' + r.id); return; }
      app.innerHTML = '<section class="panel login"><h1>' + esc(r.nom) + '</h1><p class="sub">' + r.membres + ' membre' + (r.membres > 1 ? 's' : '') + '</p><p>Les membres verront ton pseudo et tes résultats dans les lobbies de l’équipe, jamais ton e-mail.</p><button class="btn" id="goIn">Rejoindre l’équipe</button></section>';
      $('#goIn').onclick = function () {
        this.disabled = true;
        O.rpc('cf_team_join', { p_code: code, p_pseudo: O.user().pseudo }).then(function (x) {
          if (!x.ok) { toast(ERR[x.error] || 'Refusé.'); return route(); }
          toast('Bienvenue dans l’équipe !'); location.replace('#/equipe/' + x.id);
        }).catch(function () { toast(OFFLINE); route(); });
      };
    }).catch(function (e) { if (location.hash === here) app.innerHTML = '<div class="empty"><h3>' + (e.status === 404 ? NEED_SQL : OFFLINE) + '</h3></div>'; });
  }

  function viewTeam(id, memberId) {
    app.onclick = null;
    var here = location.hash;
    if (!O.ready()) { app.innerHTML = '<div class="empty"><h3>Les équipes marchent seulement avec le jeu en ligne.</h3></div>'; return; }
    var have = state.teams || [];
    if (id && have.some(function (t) { return t.id === id; })) draw(have); else app.innerHTML = '<p class="muted">Chargement…</p>';
    loadTeams().then(function (list) {
      if (location.hash !== here) return;
      if (!list) { if (!$('#teamPage')) app.innerHTML = '<div class="empty"><h3>' + loadTeams.err + '</h3></div>'; return; }
      draw(list);
    });
    function draw(list) {
      if (!id && list.length === 1) { location.replace('#/equipe/' + list[0].id); return; }
      var t = list.filter(function (x) { return x.id === id; })[0];
      if (t) return memberId ? viewMember(t, memberId, here) : viewTeamPage(t, list, here);
      app.innerHTML = '<div id="teamPage"><h1>Mes équipes</h1><p class="sub" style="margin-bottom:14px">Un groupe d’amis pour s’inviter en un clic et comparer ses stats. Tu peux faire partie de 20 équipes.</p>' +
        (list.length ? '<div class="grid" style="margin-bottom:16px">' + list.map(function (x) { return '<a class="card team-link" href="#/equipe/' + esc(x.id) + '"><h3>' + esc(x.nom) + '</h3><p class="muted">' + x.membres.length + ' membre' + (x.membres.length > 1 ? 's' : '') + '</p></a>'; }).join('') + '</div>' : '') +
        '<div class="fav-grid"><form class="panel" id="tNew"><h2>Créer une équipe</h2><div class="field"><label for="t_nom">Nom</label><input type="text" id="t_nom" maxlength="40" required placeholder="Ex. Les Grimpeurs du dimanche"></div><button class="btn">Créer</button></form>' +
        '<form class="panel" id="tJoin"><h2>Rejoindre une équipe</h2><div class="field"><label for="t_code">Code à 8 caractères</label><input type="text" id="t_code" class="code-in" maxlength="9" required autocomplete="off"></div><button class="btn">Rejoindre</button></form></div></div>';
      $('#tNew').onsubmit = function (e) {
        e.preventDefault(); var b = $('.btn', this); b.disabled = true;
        O.rpc('cf_team_create', { p_nom: $('#t_nom').value, p_pseudo: O.user().pseudo }).then(function (r) {
          if (!r.ok) { b.disabled = false; return toast(ERR[r.error] || 'Refusé.'); }
          toast('Équipe créée : invite tes amis !'); location.hash = '#/equipe/' + r.id;
        }).catch(function () { b.disabled = false; toast(OFFLINE); });
      };
      $('#tJoin').onsubmit = function (e) { e.preventDefault(); location.hash = '#/equipe/rejoindre/' + $('#t_code').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    }
  }

  function seasonsOf(entries) {
    return entries.map(function (e) { return L.seasonOf(e.l); }).filter(function (y, i, a) { return a.indexOf(y) === i; }).sort().reverse();
  }
  function avg(sum, n) { return n ? Math.round(sum / n * 10) / 10 : '–'; }

  function viewTeamPage(t, list, here) {
    var admin = t.role > 0, owner = t.role === 2, year = null;
    var entries = teamCache[t.id] ? Object.keys(teamCache[t.id]).map(function (k) { return teamCache[t.id][k]; }) : null;
    app.innerHTML = '<div id="teamPage"><nav class="team-tabs" aria-label="Mes équipes">' + list.map(function (x) {
        return '<a class="pill' + (x.id === t.id ? ' on" aria-current="page' : '') + '" href="#/equipe/' + esc(x.id) + '">' + esc(x.nom) + '</a>'; }).join('') + '<a class="pill add" href="#/equipe/toutes">+ Autre équipe</a></nav>' +
      '<div class="draft-head"><div><h1>' + esc(t.nom) + '</h1><p class="sub">Équipe · ' + t.membres.length + ' membre' + (t.membres.length > 1 ? 's' : '') + '</p></div>' +
      '<div class="head-tools"><a class="btn small" href="#/nouveau/' + esc(t.id) + '">+ Lobby avec l’équipe</a><button class="btn small ghost" id="tShare">Inviter des amis</button></div></div>' +
      '<section class="panel"><div class="draft-head" style="margin-bottom:4px"><h2 style="margin:0">Classement</h2><select id="tYear" aria-label="Saison" style="width:auto;display:none"></select></div><div id="tRank"><p class="muted">Chargement des résultats…</p></div></section>' +
      '<section class="panel"><h2>Lobbies de l’équipe</h2><div id="tLob"></div></section>' +
      '<section class="panel"><h2>Membres</h2><div id="tMem"></div><p class="hint">Code : <strong>' + esc(t.code) + '</strong></p>' +
      (admin ? '<div class="tools" style="margin-top:10px"><button class="btn small ghost" id="tName">Renommer</button><button class="btn small ghost" id="tCode">Changer le code</button></div>' : '') +
      '<div class="tools"><button class="link danger" id="tQuit">Quitter l’équipe</button>' + (owner ? '<button class="link danger" id="tKill">Supprimer l’équipe</button>' : '') + '</div></section>' +
      '</div>';
    $('#tMem').innerHTML = t.membres.map(function (m) {
      return '<div class="orow"><span class="oname"><a href="#/equipe/' + esc(t.id) + '/' + esc(m.id) + '">' + esc(m.pseudo) + '</a>' + (m.moi ? ' <span class="muted">(toi)</span>' : '') + (m.role === 2 ? ' <span class="tag">Créateur</span>' : m.role ? ' <span class="tag">Admin</span>' : '') + '</span>' +
        (m.moi || m.role === 2 || !admin ? '' : (m.role ? (owner ? '<button class="link txt" data-a="simple" data-m="' + esc(m.id) + '">Retirer admin</button>' : '') : '<button class="link txt" data-a="admin" data-m="' + esc(m.id) + '">Nommer admin</button>') +
          (m.role && !owner ? '' : '<button class="link txt danger" data-a="retirer" data-m="' + esc(m.id) + '">Exclure</button>')) + '</div>';
    }).join('');

    function render() {
      if (!$('#tRank')) return;
      var done = entries.filter(function (e) { return L.isDone(e.l) && e.l.status !== 'attente'; }), years = seasonsOf(done);
      if (years.length && (year === null || (year && years.indexOf(year) < 0))) year = years[0];
      $('#tYear').style.display = years.length ? '' : 'none';
      $('#tYear').innerHTML = years.map(function (y) { return '<option value="' + y + '"' + (y === year ? ' selected' : '') + '>Saison ' + y + '</option>'; }).join('') + '<option value="0"' + (year ? '' : ' selected') + '>Depuis le début</option>';
      var rows = L.teamStats(done.filter(function (e) { return !year || L.seasonOf(e.l) === year; }), t.membres);
      $('#tRank').innerHTML = !done.length ? '<p class="muted">Les stats apparaîtront après le premier draft de l’équipe.</p>'
        : '<div class="table-wrap"><table><thead><tr><th>#</th><th>Joueur</th><th class="num">Total</th><th class="num">Lobbies</th><th class="num">Victoires</th><th class="num">Podiums</th><th class="num">Points / lobby</th><th class="num">Place moyenne</th></tr></thead><tbody>' + rows.map(function (r) {
          return '<tr><td class="rank' + (r.rank === 1 && r.total ? ' r1' : '') + '">' + (r.played ? r.rank : '–') + '</td><td>' + (r.member ? '<a href="#/equipe/' + esc(t.id) + '/' + esc(r.member) + '"><strong>' + esc(r.pseudo) + '</strong></a>' : esc(r.pseudo) + ' <small class="muted">hors équipe</small>') + '</td><td class="num total">' + r.total + '</td><td class="num">' + r.played + '</td><td class="num">' + r.wins + '</td><td class="num">' + r.podiums + '</td><td class="num">' + avg(r.total, r.played) + '</td><td class="num">' + avg(r.rankSum, r.played) + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="hint">Clique sur un nom pour voir sa fiche. Une victoire compte quand la course est finie ; un podium, à partir de 4 joueurs.</p>';
      $('#tLob').innerHTML = entries.slice().sort(function (a, b) { return b.l.createdAt - a.l.createdAt; }).map(function (e) {
        var l = e.l, top = L.scores(l)[0], st = l.status === 'attente' ? 'Salle d’attente' : !L.isDone(l) ? 'Draft en cours' : top.total > 0 ? (e.over ? '🏆 ' : 'En tête : ') + pseudoOf(l, top.playerId) + ', ' + top.total + ' pts' : 'Draft terminé';
        return '<div class="orow"><span class="oname"><a href="#/rejoindre/' + esc(e.code) + (L.isDone(l) ? '/classement' : '') + '">' + esc(l.nom) + '</a><small class="muted" style="display:block;font-weight:400">' + (l.course ? esc(l.course) + ' · ' : '') + esc(st) + '</small></span>' +
          (admin ? '<button class="link txt" data-off="' + esc(e.code) + '">Détacher</button>' : '') + '</div>';
      }).join('') || '<p class="muted">Aucun lobby pour l’instant. Crée-en un avec le bouton « + Lobby avec l’équipe », ou rattache un ancien lobby depuis ses Réglages.</p>';
    }
    function load() {
      return teamEntries(t).then(function (r) { if (location.hash === here) { entries = r; render(); } })
        .catch(function (e) { if ($('#tRank') && !entries) $('#tRank').innerHTML = '<p class="notice">' + (ERR[e.message] || OFFLINE) + '</p>'; });
    }
    if (entries) render();
    load();
    $('#tYear').onchange = function () { year = Number(this.value); render(); };
    $('#tShare').onclick = function () { shareTeam(t); };
    $('#tLob').onclick = function (e) {
      var b = e.target.closest('[data-off]'); if (!b) return;
      ask('Détacher ce lobby de l’équipe ? Il reste intact, mais ne compte plus dans les stats.', 'Détacher').then(function (ok) {
        if (ok) O.rpc('cf_team_link', { p_code: b.getAttribute('data-off'), p_team: null, p_invites: {} }).then(function (r) { toast(r.ok ? 'Lobby détaché.' : ERR[r.error] || 'Refusé.'); return load(); }).catch(function () { toast(OFFLINE); });
      });
    };
    $('#tMem').onclick = function (e) {
      var b = e.target.closest('[data-a]'); if (!b) return;
      var a = b.getAttribute('data-a'), m = t.membres.filter(function (x) { return x.id === b.getAttribute('data-m'); })[0];
      (a === 'retirer' ? ask('Exclure ' + m.pseudo + ' de l’équipe ? Le code changera, pour que l’ancien lien ne marche plus.', 'Exclure') : Promise.resolve(true)).then(function (ok) {
        if (ok) teamAct(t, a, m.id, a === 'admin' ? m.pseudo + ' est admin.' : a === 'simple' ? m.pseudo + ' n’est plus admin.' : m.pseudo + ' est exclu.').then(function () { route(); });
      });
    };
    if (admin) {
      $('#tName').onclick = function () { askText('Nouveau nom de l’équipe', t.nom).then(function (v) { if (v) teamAct(t, 'nom', v, 'Équipe renommée.').then(function () { route(); }); }); };
      $('#tCode').onclick = function () { ask('Changer le code ? L’ancien lien d’invitation ne marchera plus.', 'Changer').then(function (ok) { if (ok) teamAct(t, 'code', null, 'Nouveau code créé.').then(function () { route(); }); }); };
    }
    $('#tQuit').onclick = function () {
      ask('Quitter « ' + t.nom + ' » ?' + (owner && t.membres.length > 1 ? ' L’équipe passera à un admin, sinon au plus ancien membre.' : '') + (t.membres.length === 1 ? ' Tu es seul : l’équipe sera supprimée.' : ''), 'Quitter').then(function (ok) {
        if (ok) teamAct(t, 'quitter', null, 'Tu as quitté l’équipe.').then(function (d) { if (d) location.hash = '#/equipe'; });
      });
    };
    if (owner) $('#tKill').onclick = function () {
      ask('Supprimer l’équipe pour tout le monde ? Les lobbies ne sont pas supprimés.', 'Supprimer').then(function (ok) { if (ok) teamAct(t, 'supprimer', null, 'Équipe supprimée.').then(function (d) { if (d) location.hash = '#/equipe'; }); });
    };
  }

  // Fiche d'un membre, toutes saisons confondues
  function viewMember(t, mid, here) {
    var m = t.membres.filter(function (x) { return x.id === mid; })[0], me = t.membres.filter(function (x) { return x.moi; })[0];
    if (!m) return viewNotFound();
    function top(o, n) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a] || a.localeCompare(b); }).slice(0, n); }
    function render(entries) {
      var done = entries.filter(function (e) { return L.isDone(e.l) && e.l.status !== 'attente'; }), rows = L.teamStats(done, t.membres);
      var r = rows.filter(function (x) { return x.member === mid; })[0], mine = rows.filter(function (x) { return me && x.member === me.id; })[0];
      function tile(v, k) { return '<div class="tile"><strong>' + v + '</strong><span>' + k + '</span></div>'; }
      var vs = mine && mid !== me.id ? L.faceToFace(mine, r) : null, riders = top(r.riders, 5).filter(function (n) { return r.riders[n] > 0; }), picks = top(r.picks, 5);
      var won = {};
      done.filter(function (e) { return e.over; }).forEach(function (e) {
        L.trophyResults(e.l).forEach(function (x) {
          if (x.winners.some(function (id) { return e.who[id] === mid || (!e.who[id] && L.normName(pseudoOf(e.l, id)) === L.normName(m.pseudo)); })) (won[x.t.k] = won[x.t.k] || { t: x.t, n: 0 }).n++;
        });
      });
      var wins = Object.keys(won).map(function (k) { return won[k]; }).sort(function (a, b) { return b.n - a.n; });
      $('#mBody').innerHTML = '<div class="tiles">' + tile(r.played, 'lobbies joués') + tile(r.wins, 'victoires') + tile(r.podiums, 'podiums') + tile(avg(r.total, r.played), 'points par lobby') + tile(avg(r.rankSum, r.played), 'place moyenne') + '</div>' +
        (wins.length ? '<section class="panel"><h2>Trophées</h2><p class="won">' + wins.map(function (w) { return '<span title="' + esc(w.t.nom) + '">' + esc(w.t.emoji) + ' ' + esc(w.t.nom) + (w.n > 1 ? ' ×' + w.n : '') + '</span>'; }).join('') + '</p></section>' : '') +
        (vs && vs.n ? '<section class="panel"><h2>Face-à-face avec toi</h2><p class="vs"><span>Toi <strong>' + vs.a + '</strong></span><span><strong>' + vs.b + '</strong> ' + esc(m.pseudo) + '</span></p><p class="hint">Nombre de fois où chacun a fini devant l’autre, sur ' + vs.n + (vs.n > 1 ? ' lobbies' : ' lobby') + ' en commun.</p></section>' : '') +
        '<div class="fav-grid"><section class="panel"><h2>Coureurs qui rapportent le plus</h2>' + (riders.length ? '<ol class="tops">' + riders.map(function (n) { return '<li><span>' + esc(n) + '</span><strong>' + r.riders[n] + ' pts</strong></li>'; }).join('') + '</ol>' : '<p class="muted">Pas encore de points.</p>') + '</section>' +
        '<section class="panel"><h2>Coureurs les plus choisis</h2>' + (picks.length ? '<ol class="tops">' + picks.map(function (n) { return '<li><span>' + esc(n) + '</span><strong>' + r.picks[n] + ' fois</strong></li>'; }).join('') + '</ol>' : '<p class="muted">Aucun draft pour l’instant.</p>') + '</section></div>' +
        '<section class="panel"><h2>Ses lobbies</h2>' + (r.played ? '<div class="table-wrap"><table><thead><tr><th>Lobby</th><th class="num">Points</th><th class="num">Place</th></tr></thead><tbody>' + done.map(function (e, i) { return [e, r.per[i], i]; }).filter(function (x) { return x[1]; }).sort(function (a, b) { return b[0].l.createdAt - a[0].l.createdAt; }).map(function (x) {
          return '<tr><td><a href="#/rejoindre/' + esc(x[0].code) + '/classement">' + esc(x[0].l.nom) + '</a>' + (r.best && r.best.i === x[2] && r.played > 1 ? ' <span class="tag">Meilleur score</span>' : '') + (x[0].over ? '' : ' <span class="tag">En cours</span>') + '</td><td class="num total">' + x[1].total + '</td><td class="num">' + x[1].rank + ' / ' + x[1].n + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">Aucun résultat pour l’instant.</p>') + '</section>';
    }
    app.innerHTML = '<div id="teamPage"><div class="draft-head"><div><h1>' + esc(m.pseudo) + '</h1><p class="sub">Équipe ' + esc(t.nom) + '</p></div><a class="btn ghost small" href="#/equipe/' + esc(t.id) + '">← L’équipe</a></div><div id="mBody"><p class="muted">Chargement…</p></div></div>';
    teamEntries(t).then(function (r) { if (location.hash === here && $('#mBody')) render(r); }).catch(function (e) { if ($('#mBody')) $('#mBody').innerHTML = '<p class="notice">' + (ERR[e.message] || OFFLINE) + '</p>'; });
  }

  /* ============================================================
     CLASSEMENT DE LA SAISON
     ============================================================ */
  function viewSeason(year) {
    app.onclick = null;
    var all = state.lobbies.filter(function (l) { return l.picks.length; });
    var years = all.map(L.seasonOf).filter(function (y, i, a) { return a.indexOf(y) === i; }).sort().reverse();
    if (!years.length) {
      app.innerHTML = '<h1>Saison</h1><div class="empty" style="margin-top:14px"><p>Le classement de la saison additionne les points de tous vos lobbies. Il apparaîtra après le premier draft.</p><a class="btn" href="#/nouveau">Créer un lobby</a></div>';
      return;
    }
    year = years.indexOf(Number(year)) >= 0 ? Number(year) : years[0];
    var list = all.filter(function (l) { return L.seasonOf(l) === year; }).sort(function (a, b) { return a.createdAt - b.createdAt; });
    var off = state.seasonOff = state.seasonOff || {};

    app.innerHTML = '<div class="draft-head"><div><h1>Saison ' + year + '</h1><p class="sub">Points de tous vos lobbies additionnés</p></div>' +
      '<div class="head-tools"><button class="btn small" id="shareSeason">Partager</button></div>' + (years.length > 1 ? '<select id="yr" aria-label="Année" style="width:auto">' + years.map(function (y) { return '<option' + (y === year ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select>' : '') + '</div>' +
      '<section class="panel"><h2>Classement</h2><div id="season"></div><p class="hint">Les joueurs sont reconnus par leur pseudo : gardez le même d’un lobby à l’autre. Une victoire compte quand la course est finie.</p></section>' +
      '<section class="panel"><h2>Lobbies comptés</h2><div id="pickL"></div></section>';

    function render() {
      var used = list.filter(function (l) { return !off[l.id]; });
      $('#pickL').innerHTML = list.map(function (l) {
        return '<label class="check"><input type="checkbox" data-l="' + esc(l.id) + '"' + (off[l.id] ? '' : ' checked') + '><span>' + esc(l.nom) + (l.course ? ' <span class="muted">· ' + esc(l.course) + '</span>' : '') + '</span></label>';
      }).join('');
      if (!used.length) { $('#season').innerHTML = '<p class="muted">Coche au moins un lobby.</p>'; return; }
      $('#season').innerHTML = '<div class="table-wrap"><table><thead><tr><th>#</th><th>Joueur</th><th class="num">Total</th><th class="num">Victoires</th>' +
        used.map(function (l) { return '<th class="num"><a href="#/resultats/' + l.id + '">' + esc(l.nom.length > 16 ? l.nom.slice(0, 15) + '…' : l.nom) + '</a></th>'; }).join('') + '</tr></thead><tbody>' +
        L.seasonTable(used, raceOver).map(function (r) {
          return '<tr><td class="rank' + (r.rank === 1 ? ' r1' : '') + '">' + r.rank + '</td><td><strong>' + esc(r.pseudo) + '</strong></td><td class="num total">' + r.total + '</td><td class="num">' + r.wins + '</td>' +
            r.per.map(function (v) { return '<td class="num">' + (v === null ? '<span class="muted">–</span>' : v) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    }
    render();
    $('#pickL').onchange = function (e) {
      var id = e.target.getAttribute('data-l'); if (!id) return;
      if (e.target.checked) delete off[id]; else off[id] = true;
      S.save(); render();
    };
    $('#shareSeason').onclick = function () {
      var used = list.filter(function (l) { return !off[l.id]; });
      share('Saison ' + year, '🏆 Saison ' + year + '\n' + L.seasonTable(used, raceOver).map(function (r) { return r.rank + '. ' + r.pseudo + ' : ' + r.total + ' pts'; }).join('\n'), siteLink('#/saison/' + year));
    };
    if ($('#yr')) $('#yr').onchange = function () { location.hash = '#/saison/' + this.value; };

    // Rafraîchit chaque lobby : dernière version en ligne, puis derniers résultats
    var here = location.hash;
    list.forEach(function (l) {
      freshen(l).then(function () { if (location.hash === here && $('#season')) render(); });
    });
  }

  /* Trophées du lobby */
  function trophyPanel(l, box) {
    var host = isHost(l);
    function draw() {
      var list = L.trophyResults(l), over = L.isOver(l), fed = l.courses.some(function (c) { return /\/(final|result)$/.test(c.feed || ''); });
      box.style.display = list.length ? '' : 'none'; if (!list.length) return;
      box.innerHTML = '<h2>Trophées' + (over ? '' : ' <span class="badge">Provisoires</span>') + '</h2><div class="tcards">' + list.map(function (x) {
        var names = x.winners.map(function (id) { return esc(pseudoOf(l, id)); }).join(', ');
        return '<div class="tcard' + (x.winners.length ? '' : ' none') + '"><span class="temo">' + esc(x.t.emoji) + '</span><div><strong>' + esc(x.t.nom) + '</strong><span>' + (names || (x.manual ? 'À attribuer' : 'Personne pour l’instant')) + '</span>' +
          (x.winners.length && !x.manual ? '<small>' + esc(x.value + ' ' + x.unit + (x.note ? ' · ' + x.note : '')) + '</small>' : '') +
          (x.manual && host ? '<select data-tk="' + esc(x.t.k) + '" aria-label="Gagnant : ' + esc(x.t.nom) + '"><option value="">Choisir…</option>' + l.order.map(function (id) { return '<option value="' + id + '"' + (id === x.t.who ? ' selected' : '') + '>' + esc(pseudoOf(l, id)) + '</option>'; }).join('') + '</select>' : '') + '</div></div>';
      }).join('') + '</div>' + (host && !fed && l.courses.length ? '<label class="check" style="margin-top:12px"><input type="checkbox" id="overBox"' + (l.over ? ' checked' : '') + '><span>La course est terminée (trophées et pronostics définitifs)</span></label>' : '');
    }
    box.onchange = function (e) {
      if (e.target.id === 'overBox') { l.over = e.target.checked; persist(l); route(); return; }
      var k = e.target.getAttribute('data-tk'); if (!k) return;
      l.trophies.forEach(function (t) { if (t.k === k) t.who = e.target.value; }); persist(l); draw();
    };
    return draw;
  }

  /* Pronostics : chacun classe les joueurs ; secrets jusqu'à la fermeture */
  function pronoPanel(l, box, changed) {
    var on = l.online, order = null, busy = false;
    function draw() {
      box.style.display = l.prono && on ? '' : 'none'; if (!l.prono || !on) return;
      var shut = on.pronoShut || l.pronoClos, done = on.pronoDone || [], n = l.order.length, head = '<h2>Pronostics <span class="muted" style="text-transform:none;letter-spacing:0">' + (l.prono.pts ? esc(l.prono.pts) + ' pts par joueur bien placé' : 'pour le plaisir, sans points') + '</span></h2>';
      if (!shut) {
        if (!order) order = (on.pronoMine && on.pronoMine.length === n ? on.pronoMine : l.order).slice();
        box.innerHTML = head + '<p class="muted">' + done.length + ' / ' + n + ' joueurs ont répondu. ' + (l.prono.limit ? 'Fermeture le ' + new Date(l.prono.limit).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + '.' : 'Un admin les fermera au départ.') + ' Personne ne voit ceux des autres avant.</p>' +
          (on.seat ? '<p style="margin:10px 0 6px"><strong>Dans quel ordre finiront les joueurs ?</strong></p><div id="proList">' + order.map(function (id, i) {
            return '<div class="orow"><span class="num">' + (i + 1) + '</span>' + avatar(l, id, 28) + '<span class="oname">' + esc(pseudoOf(l, id)) + '</span><button type="button" data-pu="' + i + '" aria-label="Monter ' + esc(pseudoOf(l, id)) + '"' + (i ? '' : ' disabled') + '>▲</button><button type="button" data-pd="' + i + '" aria-label="Descendre ' + esc(pseudoOf(l, id)) + '"' + (i < n - 1 ? '' : ' disabled') + '>▼</button></div>';
          }).join('') + '</div><button class="btn small" id="proOk"' + (busy ? ' disabled' : '') + '>' + (on.pronoMine ? 'Modifier mon pronostic' : 'Valider mon pronostic') + '</button>' + (on.pronoMine ? ' <span class="badge done">Enregistré</span>' : '') : '') +
          (isHost(l) ? '<p class="hint" style="margin-top:10px"><button class="link" id="proShut">Fermer les pronostics maintenant</button></p>' : '');
        return;
      }
      var all = l.pronos || on.pronos || {}, who = l.order.filter(function (id) { return all[id]; });
      var base = L.scores(Object.assign({}, l, { prono: null })), rows = L.scores(l), over = L.isOver(l), started = base.some(function (r) { return r.total > 0; });
      function good(id, i) { var r = base.filter(function (x) { return x.playerId === id; })[0]; if (!r || !started) return false; var tied = base.filter(function (x) { return x.rank === r.rank; }).length; return i + 1 >= r.rank && i + 1 < r.rank + tied; }
      box.innerHTML = head + (!who.length ? '<p class="muted">Personne n’a fait de pronostic.</p>' : '<div class="table-wrap"><table class="rt pro"><thead><tr><th>Place</th>' + who.map(function (id) { return '<th>' + esc(pseudoOf(l, id)) + '</th>'; }).join('') + '</tr></thead><tbody>' + l.order.map(function (_, i) {
        return '<tr><th scope="row">' + nth(i) + '</th>' + who.map(function (id) { var x = all[id][i], ok = good(x, i); return '<td class="' + (ok ? 'ok' : '') + '">' + (ok ? '✓ ' : '') + esc(pseudoOf(l, x)) + '</td>'; }).join('') + '</tr>';
      }).join('') + '<tr><th scope="row">' + (l.prono.pts ? 'Points' : 'Bien placés') + '</th>' + who.map(function (id) { var k = all[id].filter(good).length; return '<td class="total">' + (l.prono.pts ? Math.round(k * l.prono.pts * 100) / 100 : k + ' / ' + l.order.length) + '</td>'; }).join('') + '</tr></tbody></table></div><p class="hint">' + (over ? (l.prono.pts ? 'Points ajoutés au classement.' : 'Sans effet sur le classement.') : '✓ = bien placé si la course s’arrêtait maintenant.' + (l.prono.pts ? ' Les points s’ajoutent à la fin.' : '')) + '</p>');
    }
    box.onclick = function (e) {
      var u = e.target.closest('[data-pu],[data-pd]');
      if (u) { var up = u.hasAttribute('data-pu'), i = Number(u.getAttribute(up ? 'data-pu' : 'data-pd')), j = up ? i - 1 : i + 1, t = order[i]; order[i] = order[j]; order[j] = t; draw(); return; }
      if (e.target.id === 'proOk') {
        busy = true; draw();
        O.rpc('cf_prono', { p_code: on.code, p_order: order }).then(function (r) {
          busy = false; toast(r.ok ? 'Pronostic enregistré.' : ERR[r.error] || 'Refusé.');
          return pull(l).then(function () { changed(); });
        }).catch(function () { busy = false; draw(); toast(OFFLINE); });
      }
      if (e.target.id === 'proShut') ask('Fermer les pronostics ? Ils seront visibles par tous et plus personne ne pourra les changer.', 'Fermer').then(function (ok) {
        if (!ok) return;
        l.pronoClos = true; persist(l); toast('Pronostics fermés.');
        setTimeout(function () { pull(l).then(function () { if (box.isConnected) changed(); }).catch(function () {}); }, 1500);
      });
    };
    return draw;
  }

  /* ============================================================
     GRAPHIQUE : place de chaque joueur après chaque étape
     ============================================================ */
  function evolutionChart(l, box, el) {
    var sel = null, step = null, last = 0;
    function short(name, k, n) { var m = name.match(/[ée]tape\s*(\d+)/i); return m ? m[1] : /finaux/i.test(name) ? 'Fin' : name === 'Pronostics' ? 'Prono' : String(k + 1); }
    function draw() {
      var ev = L.evolution(l), n = ev.steps.length, rows = ev.rows, P = rows.length;
      box.style.display = n > 1 ? '' : 'none';
      if (n < 2) return;
      if (step === null || step >= n || step === last - 1) step = n - 1;
      last = n;
      if (!sel) sel = (l.online && l.online.seat) || rows.filter(function (r) { return r.pos[n - 1] === 1; })[0].playerId;
      var W = Math.max(300, el.clientWidth || 600), H = 26 + P * 30, x0 = 30, x1 = W - Math.min(130, W * 0.3);
      function X(k) { return x0 + (x1 - x0) * k / (n - 1); }
      function Y(p) { return 14 + (p - 1) * 30; }
      var every = Math.ceil(n / Math.max(4, Math.floor((x1 - x0) / 26))), svg = '';
      for (var k = 0; k < n; k++) if (k % every === 0 && (k === n - 1 || n - 1 - k >= every) || k === n - 1) svg += '<text class="ax" x="' + X(k) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(short(ev.steps[k], k, n)) + '</text>';
      for (var p = 1; p <= P; p++) svg += '<text class="ax" x="8" y="' + (Y(p) + 4) + '">' + p + '</text>';
      svg += '<line class="cross" x1="' + X(step) + '" x2="' + X(step) + '" y1="4" y2="' + (H - 20) + '"/>';
      rows.slice().sort(function (a, b) { return (a.playerId === sel) - (b.playerId === sel); }).forEach(function (r) {
        var on = r.playerId === sel, name = pseudoOf(l, r.playerId), max = Math.floor((W - x1 - 14) / 8);
        svg += '<g class="ev' + (on ? ' on' : '') + '" data-p="' + esc(r.playerId) + '"><polyline points="' + r.pos.map(function (q, k) { return X(k) + ',' + Y(q); }).join(' ') + '"/>' +
          '<circle cx="' + X(step) + '" cy="' + Y(r.pos[step]) + '" r="' + (on ? 5 : 4) + '"/>' +
          '<text x="' + (x1 + 10) + '" y="' + (Y(r.pos[n - 1]) + 4) + '">' + esc(name.length > max ? name.slice(0, max - 1) + '…' : name) + '</text></g>';
      });
      var list = rows.slice().sort(function (a, b) { return a.pos[step] - b.pos[step]; });
      var lead = {}; ev.steps.forEach(function (_, k) { var r = rows.filter(function (x) { return x.pos[k] === 1; })[0]; if (r.cum[k] > 0) lead[r.playerId] = (lead[r.playerId] || 0) + 1; });
      el.innerHTML = '<svg class="evo" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Place de chaque joueur après chaque étape">' + svg + '</svg>' +
        '<label class="evo-range"><span>Après : <strong>' + esc(ev.steps[step]) + '</strong></span><input type="range" min="0" max="' + (n - 1) + '" value="' + step + '" aria-label="Choisir l’étape"></label><button type="button" class="btn small ghost" id="evoShare" style="margin-bottom:8px">Partager le résumé de cette étape</button>' +
        '<div class="table-wrap"><table class="evo-table"><thead><tr><th>#</th><th>Joueur</th><th class="num">Total</th><th class="num">Ce jour</th><th class="num">Place</th></tr></thead><tbody>' + list.map(function (r) {
          var d = step ? r.pos[step - 1] - r.pos[step] : 0;
          return '<tr class="' + (r.playerId === sel ? 'sel' : '') + '" data-p="' + esc(r.playerId) + '"><td class="rank">' + r.pos[step] + '</td><td>' + esc(pseudoOf(l, r.playerId)) + '</td><td class="num total">' + r.cum[step] + '</td><td class="num">+' + r.day[step] + '</td><td class="num">' + (d > 0 ? '▲ ' + d : d < 0 ? '▼ ' + -d : '=') + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="hint">Glisse le curseur pour changer d’étape, clique sur un nom pour suivre un joueur. Temps passé en tête : ' +
        Object.keys(lead).sort(function (a, b) { return lead[b] - lead[a]; }).map(function (id) { return esc(pseudoOf(l, id)) + ' ' + lead[id]; }).join(', ') + '.</p>';
      var svgEl = $('svg', el), range = $('input', el);
      range.oninput = function () { step = Number(range.value); draw(); $('input', el).focus(); };
      svgEl.onpointermove = svgEl.onpointerdown = function (e) {
        var b = svgEl.getBoundingClientRect(), k = Math.round(((e.clientX - b.left) * W / b.width - x0) / (x1 - x0) * (n - 1));
        k = Math.max(0, Math.min(n - 1, k));
        if (k !== step && (e.clientX - b.left) * W / b.width <= x1 + 6) { step = k; draw(); }
      };
      $('#evoShare', el).onclick = function () { shareStage(l, step); };
      el.onclick = function (e) { var g = e.target.closest('[data-p]'); if (g) { sel = g.getAttribute('data-p'); draw(); } };
    }
    return draw;
  }

  /* ============================================================
     COURSES : calendrier hommes et femmes, puis page d'une course
     ============================================================ */
  function when(c) { return c.start ? dm(c.start) + (c.end !== c.start ? ' → ' + dm(c.end) : '') : ''; }
  function raceTag(c) { return '<span class="tag">' + esc(nivName(c)) + '</span>'; }

  function viewRaces() {
    app.onclick = null;
    var f = raceFilter(), past = false, max = 60, cs = null;
    app.innerHTML = '<h1>Courses</h1><p class="sub" style="margin-bottom:14px">Hommes et femmes, du WorldTour aux courses continentales.</p>' +
      filterHTML(f) + '<div class="seg"><button type="button" data-past="0" class="on">En cours et à venir</button><button type="button" data-past="1">Terminées</button></div>' +
      '<p class="hint">🟢 résultats complets · 🟡 partiels · 🔴 à saisir à la main · ⚪ pas encore connu</p><div id="raceList"><p class="muted">Chargement…</p></div>';
    function draw() {
      if (!$('#raceList') || !cs) return;
      var t = today(), list = filterRaces(cs, f).filter(function (c) { return past === !!(c.end && c.end < t); });
      if (past) list.reverse();
      $('#raceList').innerHTML = (list.length ? '<section class="panel">' + list.slice(0, max).map(function (c) {
        var q = quality(c, cs);
        return '<a class="race-row" href="#/courses/' + esc(c.id) + '"><span class="race-d">' + esc(when(c)) + (c.start && c.start.slice(0, 4) !== t.slice(0, 4) ? ' <small>' + c.start.slice(0, 4) + '</small>' : '') + '</span>' +
          '<span class="race-n">' + esc(c.nom) + '</span>' + raceTag(c) + '<span title="' + esc(q.txt) + '" aria-label="' + esc(q.txt) + '" role="img">' + q.ic + '</span></a>';
      }).join('') + '</section>' : '<div class="empty"><p>Aucune course ici. Essaie un autre niveau, ou regarde les courses ' + (past ? 'à venir' : 'terminées') + '.</p></div>') +
        (list.length > max ? '<button class="btn ghost" id="moreR">Voir la suite (' + (list.length - max) + ')</button>' : '');
      if ($('#moreR')) $('#moreR').onclick = function () { max += 100; draw(); };
    }
    bindFilter($('.race-filt'), f, function () { max = 60; draw(); });
    app.onclick = function (e) {
      var b = e.target.closest('[data-past]'); if (!b) return;
      past = b.getAttribute('data-past') === '1'; max = 60;
      $$('.seg button').forEach(function (x) { x.classList.toggle('on', x === b); }); draw();
    };
    loadRaces().then(function (x) {
      cs = x; if (cs.length) return draw();
      if ($('#raceList')) $('#raceList').innerHTML = '<div class="empty"><p>La liste des courses est disponible sur le site en ligne.</p></div>';
    });
  }

  function viewRace(id) {
    app.onclick = null;
    app.innerHTML = '<p class="muted">Chargement…</p>';
    var here = location.hash;
    loadRaces().then(function (cs) {
      var c = cs.filter(function (x) { return x.id === id; })[0];
      if (location.hash !== here) return;
      if (!c) return viewNotFound();
      return Promise.all([F.race(id).catch(function () { return {}; }), ridersFor(id)]).then(function (res) { if (location.hash === here) render(c, res[0], res[1], quality(c, cs)); });
    });
    function render(c, d, known, q) {
      var owner = {}, lobbies = state.lobbies.filter(function (l) { return l.raceId === id; });
      lobbies.forEach(function (l) {      // mes coureurs : ceux de ma place (ou de tous, sur un seul appareil)
        l.picks.forEach(function (p) {
          var r = L.riderById(l, p.riderId); if (!r || (l.online && p.playerId !== l.online.seat)) return;
          var k = L.normName(r.nom), n = l.online ? 'à toi' : pseudoOf(l, p.playerId); owner[k] = owner[k] || []; if (owner[k].indexOf(n) < 0) owner[k].push(n);
        });
      });
      function name(nom) { var o = owner[L.normName(nom)]; return esc(nom) + (o ? ' <span class="tag now">' + esc(o.join(', ')) + '</span>' : ''); }
      function table(rows, all) {
        return '<div class="table-wrap"><table><tbody>' + rows.slice(0, all ? 15 : 10).map(function (r) { return '<tr><td class="rank">' + r.rank + '</td><td>' + name(r.nom) + '</td><td class="muted">' + esc(r.equipe || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
      }
      var fin = d.finals || {}, st = d.stages || {}, ns = Object.keys(st).sort(function (a, b) { return a - b; }), list = d.startlist || [];
      var noms = { cg: 'Classement général', pts: 'Classement par points', mont: 'Meilleur grimpeur', jeunes: 'Meilleur jeune' };
      var win = (d.result && d.result[0] && d.result[0].nom) || (fin.cg && fin.cg[0] && fin.cg[0].nom) || c.vainqueur;
      var feed = L.ridersFromFeed(list, known), teams = {};
      feed.forEach(function (r, i) { r.out = list[i].out; (teams[r.equipe] = teams[r.equipe] || []).push(r); });
      app.innerHTML = '<div class="draft-head"><div><h1>' + esc(c.nom) + '</h1><p class="sub">' + esc(when(c)) + ' · ' + (sexeOf(c) === 'F' ? 'Femmes' : 'Hommes') + ' · ' + esc(nivName(c)) + (c.zone ? ' · ' + esc({ Africa: 'Afrique', America: 'Amérique', Asia: 'Asie', Oceania: 'Océanie' }[c.zone] || c.zone) : '') + '</p></div>' +
        '<a class="btn ghost small" href="#/courses">← Courses</a></div>' +
        '<p class="notice">' + q.ic + ' ' + esc(q.txt) + '.' + (q.k === 'calendrier' ? ' Tu peux jouer cette course, mais les points seront à saisir à la main.' : '') + '</p>' +
        '<div class="tools"><a class="btn" href="#/nouveau/course/' + esc(id) + '">Créer un lobby</a>' + lobbies.map(function (l) { return '<a class="btn ghost" href="#/' + (L.isDone(l) ? 'resultats' : 'draft') + '/' + l.id + '">' + esc(l.nom) + '</a>'; }).join('') + '</div>' +
        '<div id="flash"></div>' +
        (win ? '<p style="margin:14px 0"><strong>' + (sexeOf(c) === 'F' ? 'Gagnante' : 'Vainqueur') + ' :</strong> ' + name(win) + '</p>' : '') +
        (d.result && d.result.length ? '<section class="panel"><h2>Résultat</h2>' + table(d.result, true) + '</section>' : '') +
        ['cg', 'pts', 'mont', 'jeunes'].map(function (k) { return fin[k] && fin[k].length ? '<details class="panel"' + (k === 'cg' ? ' open' : '') + '><summary>' + noms[k] + '</summary>' + table(fin[k]) + '</details>' : ''; }).join('') +
        (ns.length ? '<section class="panel"><h2>Étapes</h2>' + ns.map(function (n) {
          var r = st[n].res || [], t = st[n].ttt || [];
          return '<details class="stage"><summary>' + (n === '0' ? 'Prologue' : 'Étape ' + n) + ' <span class="muted">' + esc(r[0] ? r[0].nom : t[0] ? t[0].equipe || 'par équipes' : 'pas de résultat') + '</span></summary>' + (r.length ? table(r, true) : '<p class="muted">' + (t.length ? 'Contre-la-montre par équipes.' : 'Résultat pas encore publié.') + '</p>') + '</details>';
        }).join('') + '</section>' : '') +
        '<section class="panel"><h2>Partants' + (list.length ? ' (' + list.length + ')' : '') + '</h2>' + (list.length ? '<div class="start-grid">' + Object.keys(teams).sort().map(function (t) {
          return '<div><h3>' + esc(t) + '</h3>' + teams[t].map(function (r) { return '<p class="' + (r.out ? 'gone' : '') + '">' + name(r.nom) + (r.categorie !== 'Autre' ? ' <small class="muted">' + esc(r.categorie) + '</small>' : '') + (r.out ? ' <small>abandon ét. ' + esc(r.out) + '</small>' : '') + '</p>'; }).join('') + '</div>';
        }).join('') + '</div>' : '<p class="muted">Pas de liste publiée pour cette course.</p>') + '</section>';
      flashBox($('#flash'), c, null, !(d.result && d.result.length) && !(fin.cg && fin.cg.length) && !ns.length);
    }
  }

  function viewWomen() {
    var here = location.hash;
    app.innerHTML = '<p class="muted">Chargement…</p>';
    loadWomen().then(function (list) {
      if (location.hash !== here) return;
      function draw() {
        app.innerHTML = '<h1>Coureuses</h1><p class="sub" style="margin-bottom:16px">' + (list.length ? list.length + ' coureuses · points estimés d’après les résultats récupérés' : 'La liste arrivera après la prochaine mise à jour des données') + '</p>' +
          '<div class="tools"><a class="btn small ghost" href="#/coureurs">Voir les coureurs</a></div>' +
          (list.length ? '<div class="panel"><div class="table-wrap"><table><thead><tr><th>Nom</th><th>Équipe</th><th>Catégorie</th><th class="num">Points</th></tr></thead><tbody>' + list.map(function (r) {
            return '<tr><td><span class="player-cell">' + star(r.nom) + esc(r.nom) + '</span></td><td>' + esc(r.equipe) + '</td><td><span class="tag">' + esc(r.categorie) + '</span></td><td class="num">' + esc(r.points_base) + '</td></tr>'; }).join('') + '</tbody></table></div></div>' : '');
      }
      draw();
      app.onclick = function (e) { var b = e.target.closest('[data-fav]'); if (b) { toggleFav(b.getAttribute('data-fav')); var on = favIndex(b.getAttribute('data-fav')) >= 0; b.classList.toggle('on', on); b.textContent = on ? '★' : '☆'; b.setAttribute('aria-pressed', on); } };
    });
  }

  /* ============================================================
     FAVORIS : liste ordonnée à préparer avant le draft
     ============================================================ */
  function viewFavs(id) {
    app.onclick = null;
    var l = id ? findLobby(id) : null, q = '', cat = 'Tous';
    var src = l ? l.riders : state.riders;
    var open = state.lobbies.filter(function (x) { return !L.isDone(x); });
    app.innerHTML = '<div class="draft-head"><div><h1>Mes favoris</h1><p class="sub">Toi seul vois cette liste. Le premier est ton préféré.</p></div>' +
      (l ? '<a class="btn ghost small" href="#/draft/' + l.id + '">← ' + esc(l.nom) + '</a>' : '') + '</div>' +
      '<div class="fav-grid"><section class="panel"><h2>Ma liste</h2><div id="favList"></div></section>' +
      '<section class="panel"><h2>Ajouter des coureurs</h2>' + (open.length ? '<div class="field"><select id="favSrc" aria-label="Quels coureurs"><option value="">Tous les coureurs</option>' + open.map(function (x) {
        return '<option value="' + x.id + '"' + (l === x ? ' selected' : '') + '>Coureurs du lobby ' + esc(x.nom) + '</option>'; }).join('') + '</select></div>' : '') +
      '<input type="search" id="favQ" placeholder="Rechercher un coureur ou une équipe…" autocomplete="off"><div class="filters" id="favCats"></div><div class="rider-list" id="favAll"></div></section></div>';
    function render() {
      var known = {}; src.forEach(function (r) { known[L.normName(r.nom)] = r; });
      $('#favList').innerHTML = favs().map(function (nom, i) {
        var r = known[L.normName(nom)];
        return '<div class="orow"><span class="num">' + (i + 1) + '</span><span class="oname">' + esc(nom) + (r ? '' : ' <small class="muted">' + (l ? 'pas dans ce lobby' : 'hors liste') + '</small>') + '</span>' +
          '<button type="button" data-fup="' + i + '" aria-label="Monter ' + esc(nom) + '"' + (i ? '' : ' disabled') + '>▲</button><button type="button" data-fdown="' + i + '" aria-label="Descendre ' + esc(nom) + '"' + (i < favs().length - 1 ? '' : ' disabled') + '>▼</button>' +
          '<button type="button" data-frm="' + i + '" aria-label="Retirer ' + esc(nom) + '">✕</button></div>';
      }).join('') || '<p class="muted">Vide pour l’instant. Clique sur ☆ à côté d’un coureur.</p>';
      var cats = ['Tous'].concat(Array.from(new Set(src.map(catOf))).sort());
      $('#favCats').innerHTML = cats.length > 2 ? cats.map(function (c) { return '<button class="pill' + (c === cat ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') : '';
      var list = src.filter(function (r) { return (cat === 'Tous' || catOf(r) === cat) && (!q || norm(r.nom + ' ' + r.equipe).indexOf(q) >= 0); })
        .sort(function (a, b) { return b.points_base - a.points_base || a.nom.localeCompare(b.nom); });
      $('#favAll').innerHTML = list.slice(0, 100).map(function (r) {
        return '<div class="rwrap"><div class="rider static"><span class="r-main"><span class="r-name">' + esc(r.nom) + '</span><span class="r-team">' + esc(r.equipe) + (catOf(r) !== 'Autre' ? ' · ' + esc(catOf(r)) : '') + '</span></span><span class="r-pts">' + esc(r.points_base) + ' pts</span></div>' + star(r.nom) + '</div>';
      }).join('') + (list.length > 100 ? '<p class="hint">100 premiers affichés : utilise la recherche pour les autres.</p>' : '');
    }
    render();
    $('#favQ').oninput = function () { q = norm(this.value); render(); };
    if ($('#favSrc')) $('#favSrc').onchange = function () { location.hash = '#/favoris' + (this.value ? '/' + this.value : ''); };
    app.onclick = function (e) {
      var f = e.target.closest('[data-fav]'), c = e.target.closest('[data-cat]'), m = e.target.closest('[data-fup],[data-fdown],[data-frm]');
      if (f) { var top = $('#favAll').scrollTop; toggleFav(f.getAttribute('data-fav')); render(); $('#favAll').scrollTop = top; }
      else if (c) { cat = c.getAttribute('data-cat'); render(); }
      else if (m) {
        var a = favs(), i;
        if (m.hasAttribute('data-frm')) a.splice(Number(m.getAttribute('data-frm')), 1);
        else {
          i = Number(m.getAttribute('data-fup') || m.getAttribute('data-fdown'));
          var j = m.hasAttribute('data-fup') ? i - 1 : i + 1, t = a[i]; a[i] = a[j]; a[j] = t;
        }
        saveFavs(); render();
      }
    };
  }

  /* ============================================================
     RÉGLAGES D'UN LOBBY (admins), même après le lancement
     ============================================================ */
  function viewSettings(id) {
    var l = findLobby(id);
    app.onclick = null;
    if (!l) return viewNotFound();
    if (!isHost(l)) { app.innerHTML = '<div class="empty"><h3>Réservé aux admins du lobby</h3><a class="btn" href="#/draft/' + l.id + '">Retour au draft</a></div>'; return; }
    var on = l.online, fresh = !l.picks.length, races = [];

    app.innerHTML = '<div class="draft-head"><div><h1>Réglages</h1><p class="sub">' + esc(l.nom) + '</p></div><a class="btn ghost small" href="#/draft/' + l.id + '">← Retour</a></div>' +
      (on ? '<section class="panel"><h2>Joueurs et rôles</h2><p class="hint" style="margin-bottom:10px">Un admin peut démarrer le draft, choisir pour un absent, corriger les points et changer ces réglages. Seul le créateur peut supprimer le lobby ou retirer un admin.</p><div id="roles"></div><div id="s_team"></div></section>' : '') +
      '<form id="setForm"><section class="panel"><h2>Le lobby</h2>' +
      '<div class="row2"><div class="field"><label for="s_nom">Nom du lobby</label><input type="text" id="s_nom" required maxlength="60" value="' + esc(l.nom) + '"></div>' +
      '<div class="field"><label for="s_race">Course (pour les points automatiques)</label><select id="s_race"><option value="">' + esc(l.course || 'Autre course') + '</option></select></div></div>' +
      '<div class="row2"><div class="field"><label for="s_timer">Temps par pick (secondes)</label><input type="number" id="s_timer" min="0" max="600" value="' + esc(l.timerSec) + '"><p class="hint">0 = sans limite.</p></div>' +
      '<div class="field"><label for="s_turn">D’un tour à l’autre</label><select id="s_turn"' + (fresh ? '' : ' disabled') + '>' + [['serpent', 'Aller-retour (serpent)'], ['inverse', '1-2-3, puis toujours 3-2-1'], ['rotation', 'Le 1er passe dernier'], ['fixe', 'Toujours le même ordre']].map(function (x) {
        return '<option value="' + x[0] + '"' + (x[0] === L.turnMode(l) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' + (fresh ? '' : '<p class="hint">Bloqué : le draft a commencé.</p>') + '</div></div>' +
      '<div class="field"><label>Joueurs' + (fresh ? ' et ordre de passage' : '') + '</label><div id="s_players"></div>' + (fresh ? '' : '<p class="hint">L’ordre est bloqué depuis le premier pick. Les noms restent modifiables.</p>') + '</div></section>' +
      '<section class="panel"><h2>Les coureurs</h2><div class="field"><label for="f_picks">Nombre de coureurs par joueur</label>' + stepperHTML(l.maxPicks) + '</div>' + multHTML() + subsHTML(l.subs || 0) + '</section>' +
      '<section class="panel"><h2>Trophées et pronostics</h2><div id="funBox"></div></section>' +
      '<section class="panel"><h2>Les points</h2>' + rulesHTMLField() + '<p class="hint">Un changement recalcule tout le classement.</p></section>' +
      '<button class="btn" type="submit" id="s_ok">Enregistrer les réglages</button></form>' +
      '<section class="panel" style="margin-top:16px"><h2>Corriger</h2>' +
      (l.picks.length ? '<div class="field"><label for="x_old">Changer un choix déjà fait</label><div class="bonus-form"><select id="x_old">' + l.picks.map(function (p, i) { var r = L.riderById(l, p.riderId); return '<option value="' + i + '">' + (i + 1) + '. ' + esc(pseudoOf(l, p.playerId)) + ' : ' + esc(r ? r.nom : '?') + '</option>'; }).join('') +
        '</select><select id="x_new" aria-label="Nouveau coureur">' + L.available(l).slice().sort(function (a, b) { return a.nom.localeCompare(b.nom); }).map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.nom + ' (' + r.equipe + ')') + '</option>'; }).join('') + '</select><button class="btn small" type="button" id="x_go">Changer</button></div></div>' : '') +
      '<div class="field"><label>Liste des coureurs du lobby</label><div class="tools"><button class="btn small ghost" type="button" id="p_go">Prendre les partants officiels</button><button class="btn small ghost" type="button" id="p_add">Ajouter un coureur manquant</button></div>' +
      '<details id="p_paste"><summary>Coller une startlist</summary><div id="sl_box"></div><button class="btn small" type="button" id="p_use" disabled>Utiliser cette liste</button></details>' +
      '<p class="hint">' + l.riders.length + ' coureurs. Utile quand les partants sont publiés après la création du lobby. Les coureurs déjà choisis sont gardés.</p></div></section>';

    var typeNow = function () { var c = races.filter(function (x) { return x.id === $('#s_race').value; })[0]; return c ? raceType(c) : l.rules && !l.rules.etape && l.rules.course ? 'jour' : l.rules && l.rules.cg && l.rules.cg[0] === 100 ? 'etapes' : 'gt'; };
    var picks = pickEditor(function () {}), points = rulesEditor(typeNow), fun = funEditor($('#funBox'), l.trophies || [], l.prono ? l.prono.pts : null);
    if (!on) $('#p_on').disabled = true;
    picks.set(l.maxPicks, 'perso', Array.from({ length: l.maxPicks }, function (_, i) { return L.multAt(l, i); }));
    $('#f_mult option[value=conseil]').textContent = 'Conseillé (4 à ×1, 4 à ×2, puis ×3)';
    points.set(L.rulesOf(l), l.customCats);

    var order = l.order.slice(), names = {};
    l.players.forEach(function (p) { names[p.id] = p.pseudo; });
    function drawPlayers() {
      $('#s_players').innerHTML = order.map(function (pid, i) {
        return '<div class="orow"><span class="num">' + (i + 1) + '</span><input type="text" maxlength="40" data-n="' + pid + '" value="' + esc(names[pid]) + '" aria-label="Nom du joueur ' + (i + 1) + '">' +
          (fresh ? '<button type="button" data-u="' + i + '" aria-label="Monter"' + (i ? '' : ' disabled') + '>▲</button><button type="button" data-d="' + i + '" aria-label="Descendre"' + (i < order.length - 1 ? '' : ' disabled') + '>▼</button>' : '') + '</div>';
      }).join('');
    }
    drawPlayers();
    $('#s_players').oninput = function (e) { names[e.target.getAttribute('data-n')] = e.target.value; };
    $('#s_players').onclick = function (e) {
      var b = e.target.closest('[data-u],[data-d]'); if (!b) return;
      var up = b.hasAttribute('data-u'), i = Number(b.getAttribute(up ? 'data-u' : 'data-d')), j = up ? i - 1 : i + 1, t = order[i];
      order[i] = order[j]; order[j] = t; drawPlayers();
    };

    loadRaces().then(function (cs) {
      if (!$('#s_race')) return;
      races = cs;
      if (!cs.length) return;
      raceSelect($('#s_race'), cs, l.raceId, '', '<option value="">' + esc(l.raceId ? 'Autre course' : l.course || 'Autre course') + '</option>', true);
      if (!cs.some(function (c) { return c.id === l.raceId; })) $('#s_race').value = '';
    });

    // Repart de la dernière version en ligne, applique le changement, puis enregistre
    function commit(change, done) {
      (on ? (on.busy || on.dirty ? Promise.reject(new Error('busy')) : pull(l)) : Promise.resolve()).then(function () {
        var err = isHost(l) ? change() : ERR.role;
        if (err) return toast(err);
        persist(l); toast(done); route();
      }).catch(function (e) { toast(e.message === 'busy' ? 'Enregistrement en cours, réessaie dans deux secondes.' : OFFLINE); });
    }

    $('#setForm').onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); };
    $('#setForm').onsubmit = function (e) {
      e.preventDefault();
      var m = picks.read(), r = points.read(), n = picks.count(), subs = Number($('#f_subs').value), seen = {}, bad = '';
      if (m.err || r.err) return toast(m.err || r.err);
      order.forEach(function (pid) {
        var k = String(names[pid]).trim().toLowerCase();
        if (!k) bad = 'Chaque joueur doit avoir un nom.'; else if (seen[k]) bad = 'Deux joueurs ont le même nom.'; seen[k] = true;
      });
      if (bad) return toast(bad);
      var nom = $('#s_nom').value.trim() || l.nom, timer = Math.max(0, Math.min(600, parseInt($('#s_timer').value, 10) || 0)), turn = $('#s_turn').value;
      var race = races.filter(function (c) { return c.id === $('#s_race').value; })[0], known = races.length > 0;
      function go() {
        commit(function () {
          if (fresh && l.picks.length) { fresh = false; if (order.join() !== l.order.join() || turn !== L.turnMode(l)) return 'Le draft vient de commencer : l’ordre ne peut plus changer.'; }
          var err = L.resize(l, n, subs, on ? O.now() : Date.now()); if (err) return err;
          l.nom = nom; l.timerSec = timer; l.mults = m.mults;
          if (!l.picks.length) { l.order = order.slice(); l.turn = turn; l.snake = turn === 'serpent'; }
          l.players.forEach(function (p) { p.pseudo = String(names[p.id]).trim(); });
          if (known && (race ? race.id : '') !== (l.raceId || '')) {
            l.colles = {}; l.flash = ''; l.pcs = ''; l.raceId = race ? race.id : ''; if (race) l.course = race.nom;
            l.courses = l.courses.filter(function (c) { return !c.feed; }); l.outs = {};
          }
          var ex = fun.read();
          ex.trophies.forEach(function (t) { var o = (l.trophies || []).filter(function (x) { return x.k === t.k; })[0]; if (o && o.who) t.who = o.who; });
          l.trophies = ex.trophies;
          // L'heure limite suit la course ; des pronostics déjà fermés le restent
          if (ex.pts === null) l.prono = null;
          else if (l.prono) { l.prono.pts = ex.pts; if (race && known && !on.pronoShut) l.prono.limit = pronoLimit(race); }
          else l.prono = { pts: ex.pts, limit: pronoLimit(race) };
          L.setRules(l, r.rules, r.custom);
          return '';
        }, 'Réglages enregistrés.');
      }
      if (on && fun.read().pts !== null && !l.prono && on.pronoMine === undefined) return toast('Les pronostics demandent de relancer le texte SQL dans Supabase (étape 3 du tutoriel).');
      if (on && subs && !on.admins) return toast('Les remplaçants demandent de relancer le texte SQL dans Supabase (étape 3 du tutoriel).');
      if (L.isDone(l) && l.order.length * (n + subs) > l.picks.length) ask('Le draft va reprendre : chaque joueur devra compléter sa sélection. Continuer ?', 'Continuer').then(function (ok) { if (ok) go(); });
      else go();
    };

    if ($('#x_go')) $('#x_go').onclick = function () {
      var i = Number($('#x_old').value), was = l.picks[i].riderId, rid = $('#x_new').value, a = L.riderById(l, was), b = L.riderById(l, rid);
      if (!b) return;
      ask('Remplacer ' + (a ? a.nom : '?') + ' par ' + b.nom + ' dans la sélection de ' + pseudoOf(l, l.picks[i].playerId) + ' ? Ce changement compte depuis le début de la course.', 'Remplacer').then(function (ok) {
        if (ok) commit(function () { return l.picks[i] && l.picks[i].riderId === was && L.swapPick(l, i, rid) ? '' : 'Ce choix a changé entre-temps : recommence.'; }, 'Choix modifié.');
      });
    };
    $('#p_go').onclick = function () {
      if (!l.raceId) return toast('Choisis d’abord la course du lobby, puis enregistre.');
      Promise.all([F.race(l.raceId), ridersFor(l.raceId)]).then(function (res) {
        var list = res[0].startlist || [], known = res[1];
        if (!list.length) return toast('Partants pas encore publiés pour cette course.');
        if (list.length < l.order.length * L.rounds(l)) return toast('Pas assez de partants pour ce lobby.');
        commit(function () { L.replacePool(l, L.ridersFromFeed(list, known)); l.listePerso = false; return ''; }, list.length + ' partants.');
      }).catch(function () { toast('Partants pas encore publiés pour cette course.'); });
    };
    var got = null;
    pasteBox($('#sl_box'), function (list) { got = list; $('#p_use').disabled = !list; });
    $('#p_use').onclick = function () {
      ridersFor(l.raceId).then(function (known) {
        if (!got) return;
        if (got.length < l.order.length * L.rounds(l)) return toast('Pas assez de partants pour ce lobby.');
        var list = L.matchRiders(got, known);
        commit(function () { L.replacePool(l, L.ridersFromFeed(list, known)); l.listePerso = true; return ''; }, list.length + ' partants.');
      });
    };
    $('#p_add').onclick = function () {
      askText('Nom du coureur à ajouter', 'Prénom Nom').then(function (nom) {
        if (!nom) return;
        var k = L.normName(nom), known = state.riders.filter(function (r) { return L.normName(r.nom) === k; })[0];
        commit(function () {
          if (l.riders.some(function (r) { return L.normName(r.nom) === k; })) return 'Ce coureur est déjà dans la liste.';
          l.riders.push(known ? Object.assign({}, known, { id: L.uid('r') }) : { id: L.uid('r'), nom: nom, equipe: '—', categorie: 'Autre', points_base: 0 }); return '';
        }, nom + ' ajouté.');
      });
    };

    /* Rôles */
    if (!on) return;
    function drawRoles() {
      if (!on.admins) { $('#roles').innerHTML = '<p class="notice">Pour nommer des admins, relance une fois le texte SQL dans Supabase (étape 3 du tutoriel).</p>'; return; }
      $('#roles').innerHTML = l.order.map(function (pid) {
        var here = on.seats.indexOf(pid) >= 0, adm = isAdminSeat(l, pid), creator = on.creator === pid;
        return '<div class="orow">' + avatar(l, pid, 32) + '<span class="oname">' + esc(pseudoOf(l, pid)) + roleTag(l, pid) + '</span>' +
          (creator ? '' : !here ? '<span class="muted">pas encore là</span>' : !adm ? '<button type="button" class="link txt" data-role="' + pid + '" data-v="1">Nommer admin</button>'
            : isOwner(l) || pid === on.seat ? '<button type="button" class="link txt danger" data-role="' + pid + '">Retirer admin</button>' : '') + '</div>';
      }).join('');
    }
    drawRoles();
    $('#roles').onclick = function (e) {
      var b = e.target.closest('[data-role]'); if (!b) return;
      b.disabled = true;
      O.rpc('cf_role', { p_code: on.code, p_player: b.getAttribute('data-role'), p_admin: b.hasAttribute('data-v') }).then(function (r) {
        if (!r.ok) toast(ERR[r.error] || 'Refusé.');
        return pull(l);
      }).then(function () { if (isHost(l)) drawRoles(); else route(); }).catch(function () { b.disabled = false; toast(OFFLINE); });
    };
    loadTeams().then(function (list) { return pull(l).catch(function () {}).then(function () { return list; }); }).then(function (list) {
      if (!$('#s_team') || !list) return;
      var cur = on.team ? on.team.id : '';
      if (!list.length) return;
      $('#s_team').innerHTML = '<div class="field" style="margin-top:12px"><label for="s_eq">Compte dans les stats de l’équipe</label><select id="s_eq"><option value="">Aucune</option>' + list.map(function (t) {
        return '<option value="' + esc(t.id) + '"' + (t.id === cur ? ' selected' : '') + '>' + esc(t.nom) + '</option>'; }).join('') + '</select></div>';
      $('#s_eq').onchange = function () {
        O.rpc('cf_team_link', { p_code: on.code, p_team: this.value || null, p_invites: {} }).then(function (r) { toast(r.ok ? 'C’est enregistré.' : ERR[r.error] || 'Refusé.'); return pull(l); }).catch(function () { toast(OFFLINE); });
      };
    });
    // Rafraîchit les présences sans toucher au formulaire en cours de saisie
    cleanup = watch(l, 5000, function () { if (!isHost(l)) route(); else if ($('#roles')) drawRoles(); });
  }

  /* ============================================================
     COUREURS (liste de référence pour les nouveaux lobbies)
     ============================================================ */
  function viewRiders() {
    app.onclick = null;

    function render() {
      var rows = state.riders.slice().sort(function (a, b) { return b.points_base - a.points_base; }).map(function (r) {
        return '<tr><td><span class="player-cell">' + star(r.nom) + esc(r.nom) + '</span></td><td>' + esc(r.equipe) + '</td><td><span class="tag">' + esc(r.categorie) + '</span></td>' +
          '<td class="num">' + esc(r.points_base) + '</td><td class="num"><button class="link danger" data-delr="' + esc(r.id) + '">Retirer</button></td></tr>';
      }).join('');

      app.innerHTML =
        '<h1>Coureurs</h1><p class="sub" style="margin-bottom:16px">' + state.riders.length + ' coureurs · liste utilisée pour les <strong>nouveaux</strong> lobbies (un lobby existant garde sa propre copie).</p>' +
        '<div class="tools"><a class="btn small" href="#/favoris">★ Mes favoris (' + favs().length + ')</a><a class="btn small ghost" href="#/coureuses">Voir les coureuses</a></div>' +
        (state.autoInfo && !state.listMode
          ? '<div class="notice"><strong>Liste automatique.</strong> ' + esc(state.autoInfo) + ' Elle se met à jour toute seule.</div>'
          : state.listMode
            ? '<div class="notice"><strong>Liste ' + (state.listMode === 'startlist' ? 'd’une course' : 'personnalisée') + '.</strong> Elle n’est plus mise à jour automatiquement. <button class="link" id="autoBack">Revenir à la liste automatique</button></div>'
            : '<div class="notice"><strong>Données d’exemple.</strong> Elles seront remplacées par la liste automatique dès que le site en ligne l’aura récupérée.</div>') +
        '<details class="panel"><summary>Ajouter un coureur</summary><form id="addRider" class="add-form">' +
        '<div><label>Nom *</label><input type="text" name="nom" required></div><div><label>Équipe</label><input type="text" name="equipe"></div>' +
        '<div><label>Catégorie</label><input type="text" name="categorie" placeholder="GC, Sprint…"></div>' +
        '<div><label>Points</label><input type="number" step="any" name="points_base" value="50"></div><button class="btn" type="submit">Ajouter</button></form></details>' +
        '<details class="panel"><summary>Importer / exporter (CSV)</summary>' +
        '<p class="muted">Colonnes : <code>nom;equipe;categorie;points_base</code> (séparateur ; , ou tabulation, en-tête facultatif). Tu peux coller le contenu d’un Excel/Sheets ou choisir un fichier.</p>' +
        '<textarea id="csvText" placeholder="nom;equipe;categorie;points_base&#10;Tadej Pogačar;UAE Team Emirates;GC;98"></textarea>' +
        '<div class="tools" style="margin-top:10px"><label class="btn small ghost" style="margin:0;cursor:pointer">Choisir un fichier<input type="file" id="csvFile" accept=".csv,.txt,text/csv" hidden></label>' +
        '<button class="btn small" id="csvReplace">Importer et remplacer la liste</button><button class="btn small ghost" id="csvAdd">Importer et ajouter</button>' +
        '<button class="btn small ghost" id="csvExport">Exporter en CSV</button></div></details>' +
        '<details class="panel" id="rankPanel"><summary>Coller le classement PCS</summary>' +
        '<p class="muted">Sur ProCyclingStats, ouvre « Rankings », sélectionne le tableau à la souris, copie (Ctrl+C) et colle ici (Ctrl+V). Tu peux coller plusieurs pages à la suite.</p>' +
        '<textarea id="rankText" placeholder="1   1   -   POGAČAR Tadej   UAE Team Emirates - XRG   …"></textarea><p class="hint" id="rankInfo"></p>' +
        '<div class="tools" style="margin-top:10px"><button class="btn small" id="rankReplace">Remplacer la liste</button><button class="btn small ghost" id="rankMerge">Ajouter / mettre à jour</button></div></details>' +
        '<div class="panel"><div class="table-wrap"><table><thead><tr><th>Nom</th><th>Équipe</th><th>Catégorie</th><th class="num">Points</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p style="margin-top:12px"><button class="link danger" id="resetRiders">Remettre la liste d’exemple</button></p></div>';

      if ($('#autoBack')) $('#autoBack').onclick = function () { state.listMode = ''; state.autoKey = ''; S.save(); loadAutoRiders(true); };
      $('#rankText').oninput = function () {
        var r = L.parseRanking(this.value);
        $('#rankInfo').textContent = !this.value.trim() ? '' : r.length
          ? r.length + ' coureurs reconnus. Premier : ' + r[0].nom + ' (' + r[0].equipe + ', ' + r[0].points_base + ' pts).'
          : 'Aucun coureur reconnu : sélectionne bien les lignes du tableau, avec les noms et les points.';
      };
      function importRanking(replace) {
        var r = L.parseRanking($('#rankText').value);
        if (!r.length) return toast('Aucun coureur reconnu dans le texte collé.');
        function apply() {
          // La catégorie déjà saisie d'un coureur connu est conservée dans les deux cas.
          var known = {};
          state.riders.forEach(function (x) { known[L.normName(x.nom)] = x.categorie; });
          r.forEach(function (x) { x.categorie = known[L.normName(x.nom)] || x.categorie; });
          state.riders = replace ? r : L.mergeRiders(state.riders, r); state.listMode = 'manuel';
          S.save(); toast(r.length + ' coureurs importés.'); render();
        }
        if (!replace) return apply();
        ask('Remplacer les ' + state.riders.length + ' coureurs actuels par ' + r.length + ' coureurs du classement ?', 'Remplacer').then(function (ok) { if (ok) apply(); });
      }
      $('#rankReplace').onclick = function () { importRanking(true); };
      $('#rankMerge').onclick = function () { importRanking(false); };

      $('#addRider').onsubmit = function (e) {
        e.preventDefault();
        var f = this, pts = parseFloat(f.points_base.value);
        state.riders.push({ id: L.uid('r'), nom: f.nom.value.trim(), equipe: f.equipe.value.trim() || '—', categorie: f.categorie.value.trim() || 'Autre', points_base: isFinite(pts) ? pts : 50 });
        S.save(); toast('Coureur ajouté.'); render();
      };

      function doImport(replace) {
        var res = L.parseRidersCSV($('#csvText').value);
        if (!res.riders.length) return toast(res.errors[0] || 'Rien à importer.');
        function apply() {
          state.riders = replace ? res.riders : state.riders.concat(res.riders); state.listMode = 'manuel';
          S.save();
          toast(res.riders.length + ' coureurs importés' + (res.errors.length ? ' (' + res.errors.length + ' ligne(s) ignorée(s))' : '') + '.');
          render();
        }
        if (!replace) return apply();
        ask('Remplacer les ' + state.riders.length + ' coureurs actuels par ' + res.riders.length + ' coureurs ?', 'Remplacer').then(function (ok) { if (ok) apply(); });
      }
      $('#csvReplace').onclick = function () { doImport(true); };
      $('#csvAdd').onclick = function () { doImport(false); };
      $('#csvExport').onclick = function () { download('coureurs.csv', L.ridersToCSV(state.riders), 'text/csv'); };
      $('#csvFile').onchange = function (e) { var f = e.target.files[0]; if (f) readFile(f, function (t) { $('#csvText').value = t; }); };
      $('#resetRiders').onclick = function () {
        ask('Remettre la liste d’exemple ? Tes coureurs actuels seront remplacés.', 'Remettre').then(function (ok) {
          if (ok) { S.resetRiders(window.CF_SEED_RIDERS); state = S.get(); render(); }
        });
      };
      app.onclick = function (e) {
        var f = e.target.closest('[data-fav]');
        if (f) { toggleFav(f.getAttribute('data-fav')); f.outerHTML = star(f.getAttribute('data-fav')); $('.tools .btn').textContent = '★ Mes favoris (' + favs().length + ')'; return; }
        var b = e.target.closest('[data-delr]'); if (!b) return;
        state.riders = state.riders.filter(function (r) { return r.id !== b.getAttribute('data-delr'); });
        S.save(); render();
      };
    }
    render();
  }

  /* Liste automatique : chargée à l'ouverture, sauf si une autre liste a été choisie à la main. */
  function loadAutoRiders(asked) {
    F.riders().then(function (d) {
      var list = (d && d.coureurs) || [];
      if (state.listMode || list.length < 100) { if (asked) toast('Liste automatique pas encore disponible.'); return; }
      var key = list.length + ':' + JSON.stringify(list).split('').reduce(function (h, c) { return (h * 31 + c.charCodeAt(0)) | 0; }, 7);
      if (state.autoKey === key) return;
      state.riders = L.ridersFromFeed(list, state.riders, true);
      state.autoKey = key;
      state.autoInfo = list.length + ' coureurs, saison ' + d.saison + ', source : ' + d.source + '.';
      S.save();
      if (/^#\/(coureurs)?$/.test(location.hash || '#/')) route();
    }).catch(function () { if (asked) { toast('Liste automatique indisponible ici : elle marche sur le site en ligne.'); route(); } });
  }

  window.addEventListener('hashchange', route);
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.go && e.data.go.indexOf(location.href.split('#')[0]) === 0) location.href = e.data.go; });
  // Après une fermeture brutale : on renvoie ce que l'hôte n'avait pas eu le temps d'enregistrer
  state.lobbies.forEach(function (l) {
    if (!l.online) return;
    l.online.busy = false;
    if (l.online.dirty) { l.online.dirty = false; if (l.online.host) push(l); }
  });
  if (O.ready() && /access_token=|error_code=|error=/.test(location.hash)) {
    O.account.fromLink().then(function (r) {
      if (r.ok) {
        var reset = r.type === 'recovery', next = reset ? '#/compte' : state.after || '#/';
        dropOnline(O.user().id); state.known = true; delete state.after; S.save();
        history.replaceState(null, '', location.pathname + location.search + next); route(); loadMine(); loadFavs();
        toast(reset ? 'Choisis ton nouveau mot de passe.' : 'E-mail confirmé. Bienvenue ' + O.user().pseudo + ' !');
        if (reset && $('#c_pass')) $('#c_pass').focus();
      }
      else { route(); toast(AUTH_ERR[r.error] || (r.error === 'reseau' ? OFFLINE : AUTH_ERR.otp_expired)); }
    });
  } else { route(); loadMine(); loadFavs(); }
  loadAutoRiders();
})();
