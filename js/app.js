/* ============================================================
   Interface : routeur + vues
   Routes : #/  #/nouveau  #/draft/:id  #/resultats/:id  #/coureurs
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

  function loadRaces() {
    return F.index().then(function (i) { return ((i && i.courses) || []).filter(function (c) { return c.page; }); }).catch(function () { return []; });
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
        return '<th>' + esc(c.label) + '<small>' + (c.auto ? 'auto' : 'à la main') + '</small>' +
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
      '« Auto » : importé tout seul. « À la main » : à ajouter dans la page Classement.</p>';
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
    version: 'Le lobby a changé entre-temps : vérifie et recommence.', invalide: 'Enregistrement refusé.'
  };
  var OFFLINE = 'Connexion impossible. Vérifie ta connexion internet et réessaie.';

  function isHost(l) { return !l.online || !!l.online.host; }
  function shared(l) { var c = Object.assign({}, l); delete c.online; return c; }

  function adopt(l, d, version) {
    var on = l.online;
    O.clean(d);
    Object.keys(l).forEach(function (k) { delete l[k]; });
    Object.assign(l, d); l.online = on; on.version = version;
    S.save();
  }

  // Va chercher la dernière version. Renvoie true si le lobby a changé.
  function pull(l) {
    var on = l.online;
    if (on.busy || on.dirty) return Promise.resolve(false);
    return O.rpc('cf_get', { p_code: on.code, p_version: on.version || 0 }).then(function (r) {
      if (!r) { on.gone = true; throw new Error('gone'); }
      on.seats = r.seats || []; on.host = !!r.host; on.seat = r.seat || null;
      if (!r.data || on.busy || on.dirty) return false;
      adopt(l, r.data, r.version);
      return true;
    });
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
      if (r.ok) { on.version = r.version; S.save(); if (on.dirty) push(l); return; }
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
    var stop = false, t = null, down = false;
    function loop() {
      if (stop) return;
      (document.hidden ? Promise.resolve(null) : pull(l)).then(function (c) {
        if (stop) return;
        if (down) { down = false; toast('Connexion rétablie.'); }
        if (c !== null) onChange(c);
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
    toast('Ce lobby a été supprimé par l’hôte.'); location.hash = '#/';
  }

  function removeLobby(l) {
    function local() { state.lobbies = state.lobbies.filter(function (x) { return x.id !== l.id; }); S.save(); }
    if (!l.online) { local(); return Promise.resolve(true); }
    return O.rpc(l.online.host ? 'cf_delete' : 'cf_leave', { p_code: l.online.code }).then(function () { local(); return true; })
      .catch(function () { toast(OFFLINE); return false; });
  }

  function claim(l, pid) {
    var on = l.online;
    return O.rpc('cf_join', { p_code: on.code, p_player: pid }).then(function (r) {
      if (!r.ok) { toast(ERR[r.error] || 'Refusé.'); return false; }
      on.seat = pid; S.save(); return true;
    }).catch(function () { toast(OFFLINE); return false; });
  }

  function inviteLink(l) { return location.href.split('#')[0] + '#/rejoindre/' + l.online.code; }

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
      a.classList.toggle('on', a.getAttribute('data-nav') === (parts[0] === 'coureurs' ? 'coureurs' : parts[0] === 'compte' ? 'compte' : ''));
    });
    drawAccount();
    if (O.ready() && !O.user()) return viewLogin();
    if (parts[0] === 'compte') return viewAccount();
    if (!parts.length) return viewHome();
    if (parts[0] === 'nouveau') return viewNew();
    if (parts[0] === 'rejoindre') return viewJoin(parts[1] || '');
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

  function drawAccount() {
    var nav = $('.top nav'), u = O.ready() ? O.user() : null, a = $('#navAccount');
    nav.style.display = O.ready() && !u ? 'none' : '';
    if (a) a.remove();
    if (u) {
      nav.insertAdjacentHTML('beforeend', '<a href="#/compte" id="navAccount" data-nav="compte"' + (/^#\/compte/.test(location.hash) ? ' class="on"' : '') + ' title="Mon compte">' + esc(initials(u.pseudo)) + '</a>');
    }
  }

  function viewLogin(signIn) {
    app.onclick = null;
    var up = !signIn && (/rejoindre/.test(location.hash) || !state.known);
    function render() {
      app.innerHTML = '<section class="panel login"><h1>' + (up ? 'Créer mon compte' : 'Se connecter') + '</h1>' +
        '<p class="sub">' + (/rejoindre/.test(location.hash) ? 'Tu es invité à un draft ! ' : '') + 'Il faut un compte pour entrer sur le site.</p>' +
        '<form id="lf">' + (up ? '<div class="field"><label for="a_pseudo">Pseudo</label><input type="text" id="a_pseudo" required maxlength="24" autocomplete="nickname"></div>' : '') +
        '<div class="field"><label for="a_email">E-mail</label><input type="email" id="a_email" required autocomplete="email"></div>' +
        '<div class="field"><label for="a_pass">Mot de passe</label><input type="password" id="a_pass" required minlength="' + (up ? 8 : 1) + '" autocomplete="' + (up ? 'new-password' : 'current-password') + '">' +
        (up ? '<p class="hint">8 caractères minimum. N’utilise pas celui de ta boîte mail.</p>' : '') + '</div>' +
        '<p class="form-err" id="a_err" role="alert"></p><button class="btn">' + (up ? 'Créer mon compte' : 'Se connecter') + '</button></form>' +
        '<p class="swap">' + (up ? 'Déjà un compte ?' : 'Pas encore de compte ?') + ' <button class="link" id="swap">' + (up ? 'Se connecter' : 'Créer mon compte') + '</button></p>' +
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
          dropOnline(u.id); state.known = true; S.save(); toast('Bienvenue ' + u.pseudo + ' !'); route(); loadMine();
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
    var m = location.hash.match(/^#\/rejoindre\/\w+/); if (m) { state.after = m[0]; S.save(); }
    app.innerHTML = '<section class="panel login"><h1>Confirme ton e-mail</h1><p>' + (sent ? 'Un e-mail vient d’être envoyé à ' : 'Ton compte attend la confirmation de ') + '<strong>' + esc(email) + '</strong>.</p>' +
      '<p>Ouvre-le et clique sur le lien : tu arriveras directement sur le site. Regarde aussi dans les indésirables.</p>' +
      '<p class="hint">Rien reçu ? Si tu as déjà un compte avec cette adresse, connecte-toi simplement.</p>' +
      '<div class="tools"><button class="btn small" id="again">Renvoyer l’e-mail</button><button class="btn ghost small" id="back">Se connecter</button></div></section>';
    $('#again').onclick = function () {
      this.disabled = true;
      O.account.resend(email).then(function () { toast('E-mail renvoyé.'); }).catch(function (x) { toast(x.status === 429 ? 'Attends une minute avant de redemander.' : authError(x)); });
    };
    $('#back').onclick = function () { state.known = true; S.save(); viewLogin(true); };
  }

  function viewForgot(email) {
    app.innerHTML = '<section class="panel login"><h1>Mot de passe oublié</h1><p class="sub">Tu vas recevoir un e-mail avec un lien pour en choisir un nouveau.</p>' +
      '<form id="ff"><div class="field"><label for="r_email">E-mail de ton compte</label><input type="email" id="r_email" required autocomplete="email" value="' + esc(email) + '"></div>' +
      '<p class="form-err" id="r_err" role="alert"></p><button class="btn">Envoyer l’e-mail</button></form><p class="swap"><button class="link" id="back">Retour à la connexion</button></p></section>';
    $('#back').onclick = function () { viewLogin(true); };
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
    state.lobbies = state.lobbies.filter(function (l) { return !l.online; }); state.uid = uid || ''; S.save();
  }

  // Retrouve les lobbies du compte, par exemple sur un nouveau téléphone
  function loadMine() {
    if (!O.ready() || !O.user()) return;
    O.rpc('cf_mine').then(function (codes) {
      var miss = codes.filter(function (c) { return !state.lobbies.some(function (l) { return l.online && l.online.code === c; }); });
      return Promise.all(miss.map(function (c) {
        return O.rpc('cf_get', { p_code: c, p_version: 0 }).then(function (r) {
          if (!r || state.lobbies.some(function (l) { return l.online && l.online.code === c; })) return 0;
          var l = O.clean(r.data); l.online = { code: c, version: r.version, host: !!r.host, seat: r.seat || null, seats: r.seats || [] };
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
      '<form class="panel login" id="cf2"><div class="field"><label for="c_pass">Nouveau mot de passe</label><input type="password" id="c_pass" required minlength="8" autocomplete="new-password"></div><button class="btn small">Changer</button></form>' +
      '<div class="tools"><button class="btn ghost small" id="out">Se déconnecter</button><button class="link danger" id="kill">Supprimer mon compte</button></div>';
    $('#cf1').onsubmit = function (e) { e.preventDefault(); O.account.update({ data: { pseudo: $('#c_pseudo').value.trim() } }).then(function () { toast('Pseudo enregistré.'); drawAccount(); }).catch(function (x) { toast(authError(x)); }); };
    $('#cf2').onsubmit = function (e) { e.preventDefault(); O.account.update({ password: $('#c_pass').value }).then(function () { $('#c_pass').value = ''; toast('Mot de passe changé.'); }).catch(function (x) { toast(authError(x)); }); };
    $('#out').onclick = function () { O.account.signOut(); leaveSession('À bientôt !'); };
    $('#kill').onclick = function () {
      ask('Supprimer ton compte ? Les lobbies en ligne que tu as créés seront supprimés pour tous les joueurs. C’est définitif.', 'Supprimer').then(function (ok) {
        if (ok) O.account.remove().then(function () { state.known = false; leaveSession('Compte supprimé.'); }).catch(function (x) { toast(authError(x)); });
      });
    };
  }

  /* ============================================================
     ACCUEIL
     ============================================================ */
  function viewHome() {
    var lobbies = state.lobbies.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    var cards = lobbies.map(function (l) {
      var avs = l.order.map(function (pid) { return avatar(l, pid, 32); }).join('');
      return '<article class="card">' +
        '<div class="lc-top"><div><h3>' + esc(l.nom) + '</h3>' + (l.course ? '<p class="muted">' + esc(l.course) + '</p>' : '') + (l.online ? '<p class="muted">En ligne · code <strong>' + esc(l.online.code) + '</strong></p>' : '') + '</div>' + statusBadge(l) + '</div>' +
        '<div class="avatars">' + avs + '</div>' +
        '<div class="lc-actions">' +
        '<a class="btn small" href="#/draft/' + l.id + '">' + (L.isDone(l) ? 'Voir le draft' : 'Draft') + '</a>' +
        '<a class="btn small ghost" href="#/resultats/' + l.id + '">Classement</a>' +
        '<button class="link danger" data-del="' + l.id + '">' + (isHost(l) ? 'Supprimer' : 'Quitter') + '</button>' +
        '</div></article>';
    }).join('');

    app.innerHTML =
      '<section class="hero"><h1>Le fantasy cyclisme entre potes</h1>' +
      '<p>Crée un lobby, drafte tes coureurs à tour de rôle (ordre serpent) et suis le classement étape après étape.</p>' +
      '<div class="hero-actions"><a class="btn" href="#/nouveau">+ Créer un lobby</a>' + (O.ready() ? '<a class="btn" href="#/rejoindre">Rejoindre avec un code</a>' : '') + '</div></section>' +
      '<h2>Mes lobbies</h2>' +
      (cards ? '<div class="grid">' + cards + '</div>'
        : '<div class="empty"><p>Aucun lobby pour l’instant.</p><a class="btn" href="#/nouveau">Créer mon premier lobby</a></div>') +
      '<details class="panel" style="margin-top:24px"><summary>Sauvegarde des données</summary>' +
      '<p class="muted">Tout est enregistré dans ce navigateur. Exporte une sauvegarde pour la garder ou la transférer sur un autre appareil.</p>' +
      '<div class="tools"><button class="btn small ghost" id="bkExport">Exporter la sauvegarde</button>' +
      '<label class="btn small ghost" style="margin:0;cursor:pointer">Importer une sauvegarde<input type="file" id="bkImport" accept=".json,application/json" hidden></label></div>' +
      (S.isMemoryOnly() ? '<p class="notice">Le stockage du navigateur est indisponible ici : les données seront perdues à la fermeture de la page.</p>' : '') +
      '</details>';

    app.onclick = function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        var l = findLobby(del.getAttribute('data-del'));
        if (l) ask(isHost(l) ? 'Supprimer le lobby « ' + l.nom + ' »' + (l.online ? ' pour tous les joueurs' : '') + ' ? Cette action est définitive.'
          : 'Quitter « ' + l.nom + ' » ? Ta place redevient libre, tu pourras revenir avec le code.', isHost(l) ? 'Supprimer' : 'Quitter').then(function (ok) {
          if (ok) removeLobby(l).then(function () { viewHome(); });
        });
      }
    };
    $('#bkExport').onclick = function () {
      download('cyclofantasy-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json', S.exportJSON(), 'application/json');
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

  /* ============================================================
     NOUVEAU LOBBY
     ============================================================ */
  function viewNew() {
    app.onclick = null;
    app.innerHTML =
      '<h1>Créer un lobby</h1><p class="sub" style="margin-bottom:16px">Choisis la course, les joueurs et les règles.</p>' +
      '<form id="newForm">' +
      '<section class="panel"><h2>1. La course</h2>' +
      '<div class="row2"><div class="field"><label for="f_race">Course</label><select id="f_race"><option value="">Autre course (écrire le nom)</option></select>' +
      '<p class="hint" id="raceInfo">Chargement des courses…</p></div>' +
      '<div class="field" id="courseBox"><label for="f_course">Nom de la course</label><input type="text" id="f_course" maxlength="60" placeholder="Ex. Tour de France 2027"></div></div>' +
      '<div class="field"><label for="f_nom">Nom du lobby *</label><input type="text" id="f_nom" required maxlength="60" placeholder="Ex. Les Grimpeurs"></div></section>' +

      '<section class="panel"><h2>2. Les joueurs</h2>' +
      (O.ready() ? '<div class="field"><label for="f_where">Comment jouez-vous ?</label><select id="f_where"><option value="online">En ligne : chacun sur son téléphone</option><option value="local">Tous sur cet appareil</option></select></div>' : '') +
      '<div class="field"><label for="f_players">Joueurs * (un par ligne, 2 à 15)</label>' +
      '<textarea id="f_players" required placeholder="Kévin&#10;Max&#10;Julie | https://exemple.fr/julie.jpg">' + (O.ready() && O.user() ? esc(O.user().pseudo) + '\n' : '') + '</textarea>' +
      '<p class="hint">Option : ajoute « | » puis l’adresse d’une photo pour avoir un avatar.</p></div>' +
      '<div class="field"><label for="f_order">Ordre de passage</label><select id="f_order">' +
      '<option value="hasard">Tiré au hasard (tout le monde)</option>' +
      '<option value="liste">Dans l’ordre de la liste</option>' +
      '<option value="manuel">Je le définis moi-même</option>' +
      '<option value="partiel">Seulement certains joueurs tirés au hasard</option></select>' +
      '<p class="hint" id="orderHint"></p></div><div id="orderList"></div>' +
      '<label class="check"><input type="checkbox" id="f_snake" checked><span>Ordre serpent (1→2→3 puis 3→2→1…)</span></label></section>' +

      '<section class="panel"><h2>3. Le draft</h2>' +
      '<div class="row2"><div class="field"><label for="f_picks">Nombre de coureurs par joueur</label>' +
      '<div class="stepper"><button type="button" data-step="-1" aria-label="Moins">−</button><input type="number" id="f_picks" min="1" max="30" value="' + CFG.defaultMaxPicks + '"><button type="button" data-step="1" aria-label="Plus">+</button></div></div>' +
      '<div class="field"><label for="f_timer">Temps par pick (secondes)</label><input type="number" id="f_timer" min="0" max="600" value="' + CFG.defaultTimer + '">' +
      '<p class="hint">0 = sans limite. À la fin du temps, le coureur sélectionné (ou à défaut le meilleur disponible) est pris automatiquement.</p></div></div>' +
      '<div class="field"><label for="f_mult">Multiplicateur de points selon l’ordre des choix</label><select id="f_mult">' +
      '<option value="conseil">Conseillé (choix 1 à 4 : ×1, 5 à 8 : ×2, à partir du 9e : ×3)</option>' +
      '<option value="perso">Personnalisé</option><option value="aucun">Aucun (×1 partout)</option></select></div><div class="mults" id="mults"></div></section>' +

      '<section class="panel" id="rulesBox"><h2>4. Les points</h2><div class="field"><label for="f_rules">Barème</label><select id="f_rules">' +
      '<option value="conseil">Points conseillés</option><option value="perso">Personnalisé (modifier, ajouter des catégories)</option></select>' +
      '<p class="hint" id="rulesNote"></p></div><div id="rulesForm"></div></section>' +
      '<p class="hint" id="poolInfo" style="margin-bottom:14px"></p>' +
      '<button class="btn" type="submit">Lancer le draft</button></form>';

    var races = [], race = null, startlist = null, req = 0, order = [], tossed = {}, mults = [];
    var rules = {}, custom = [], rulesDirty = false;

    function key(p) { return p.pseudo.toLowerCase(); }

    /* Course */
    function pool() { return startlist && startlist.length ? L.ridersFromFeed(startlist, state.riders) : state.riders; }
    function renderPool() {
      $('#poolInfo').textContent = startlist && startlist.length
        ? 'Coureurs proposés : les ' + startlist.length + ' partants de la course.'
        : 'Coureurs proposés : les ' + state.riders.length + ' de la page Coureurs.';
    }
    function pickRace() {
      race = races.filter(function (c) { return c.id === $('#f_race').value; })[0] || null;
      startlist = null;
      $('#courseBox').style.display = race ? 'none' : '';
      var info = $('#raceInfo'), mine = ++req;
      if (!race) info.textContent = races.length ? 'Résultats à saisir à la main pour une course hors liste.' : 'La liste des courses est disponible sur le site en ligne.';
      else if (race.partants) {
        info.textContent = 'Chargement des partants…';
        F.race(race.id).then(function (d) {
          if (mine !== req) return;
          startlist = d.startlist || []; info.textContent = startlist.length + ' partants. Points importés automatiquement.'; renderPool();
        }).catch(function () { if (mine === req) info.textContent = 'Partants indisponibles pour le moment : la liste complète sera utilisée.'; });
      } else info.textContent = 'Partants pas (encore) publiés : tous les coureurs seront proposés. Points importés automatiquement.';
      if (!rulesDirty) fillRules();
      renderPool();
    }
    $('#f_race').onchange = pickRace;
    loadRaces().then(function (cs) {
      if (!$('#f_race')) return;
      races = cs;
      if (cs.length) {
        $('#f_race').innerHTML = raceOptions(cs) + '<option value="">Autre course (écrire le nom)</option>';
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
      if (mode !== 'manuel' && mode !== 'partiel') { $('#orderList').innerHTML = ''; return; }
      $('#orderList').innerHTML = !ps.length ? '<p class="muted">Écris d’abord les joueurs ci-dessus.</p>' : order.map(function (k, i) {
        var p = ps[keys.indexOf(k)];
        return '<div class="orow"><span class="num">' + (i + 1) + '</span><span class="oname">' + esc(p.pseudo) + '</span>' +
          (mode === 'partiel' ? '<label class="toss"><input type="checkbox" data-toss="' + i + '"' + (tossed[k] ? ' checked' : '') + '> au hasard</label>' : '') +
          '<button type="button" data-up="' + i + '" aria-label="Monter ' + esc(p.pseudo) + '"' + (i ? '' : ' disabled') + '>▲</button>' +
          '<button type="button" data-down="' + i + '" aria-label="Descendre ' + esc(p.pseudo) + '"' + (i < order.length - 1 ? '' : ' disabled') + '>▼</button></div>';
      }).join('');
    }
    $('#f_order').onchange = $('#f_players').oninput = renderOrder;
    $('#orderList').onclick = function (e) {
      var b = e.target.closest('[data-up],[data-down]'); if (!b) return;
      var up = b.hasAttribute('data-up'), i = Number(b.getAttribute(up ? 'data-up' : 'data-down')), j = up ? i - 1 : i + 1;
      var t = order[i]; order[i] = order[j]; order[j] = t; renderOrder();
    };
    $('#orderList').onchange = function (e) {
      if (e.target.hasAttribute('data-toss')) tossed[order[Number(e.target.getAttribute('data-toss'))]] = e.target.checked;
    };

    /* Nombre de coureurs et multiplicateurs */
    function nbPicks() { return Math.max(1, Math.min(30, parseInt($('#f_picks').value, 10) || CFG.defaultMaxPicks)); }
    function multNow(i) {
      var mode = $('#f_mult').value;
      return mode === 'conseil' ? L.advisedMult(i) : mode === 'aucun' ? 1 : (mults[i] === undefined ? L.advisedMult(i) : mults[i]);
    }
    function renderMults() {
      if ($('#f_mult').value !== 'perso') { $('#mults').className = ''; $('#mults').innerHTML = multsTable(nbPicks(), multNow); return; }
      var html = '';
      for (var i = 0; i < nbPicks(); i++) {
        html += '<label><span>' + nth(i) + ' choix</span><span class="x">×<input type="text" inputmode="decimal" data-m="' + i + '" value="' + esc(multNow(i)) + '"></span></label>';
      }
      $('#mults').className = 'mults'; $('#mults').innerHTML = html;
    }
    $('#f_mult').onchange = renderMults;
    $('#f_picks').oninput = renderMults;
    $('.stepper').onclick = function (e) {
      var b = e.target.closest('[data-step]'); if (!b) return;
      $('#f_picks').value = Math.max(1, Math.min(30, nbPicks() + Number(b.getAttribute('data-step')))); renderMults();
    };
    $('#mults').oninput = function (e) { if (e.target.hasAttribute('data-m')) mults[Number(e.target.getAttribute('data-m'))] = e.target.value; };

    /* Barème */
    function fillRules() {
      rules = L.defaultRules(race ? raceType(race) : 'gt'); custom = []; rulesDirty = false; renderRules();
    }
    function renderRules() {
      var edit = $('#f_rules').value === 'perso';
      $('#rulesNote').innerHTML = edit
        ? 'Case vide = 0 point. <button type="button" class="link" id="rulesReset">Remettre les points conseillés</button>'
        : 'Barème de votre ligue pour ' + { gt: 'les Grands Tours', etapes: 'les autres courses par étapes', jour: 'les classiques' }[race ? raceType(race) : 'gt'] + '.';
      $('#rulesForm').innerHTML = rulesTables(rules, custom, edit);
      if (edit) $('#rulesReset').onclick = fillRules;
    }
    $('#f_rules').onchange = function () { if (this.value === 'conseil') fillRules(); else renderRules(); };
    $('#rulesForm').oninput = function (e) {
      var k = e.target.getAttribute('data-k'); if (!k) return;
      var a = rules[k], i = Number(e.target.getAttribute('data-i'));
      while (a.length <= i) a.push('');
      a[i] = e.target.value.trim(); rulesDirty = true;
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
          custom.push({ k: k, g: add, label: nom }); rules[k] = ['']; rulesDirty = true; renderRules();
          var inp = $('[data-k="' + k + '"]'); if (inp) inp.focus();
        });
      }
      rulesDirty = true; renderRules();
    };

    fillRules(); renderOrder(); renderMults(); renderPool();

    // Entrée dans une case ne doit pas lancer le draft par erreur
    $('#newForm').onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); };
    $('#newForm').onsubmit = function (e) {
      e.preventDefault();
      var players = L.parsePlayers($('#f_players').value), maxPicks = nbPicks(), mode = $('#f_order').value;
      var timer = parseInt($('#f_timer').value, 10), riders = pool();
      if (!isFinite(timer) || timer < 0) timer = 0;
      if (players.length < 2) return toast('Il faut au moins 2 joueurs.');
      if (players.length > 15) return toast('15 joueurs maximum.');
      if (players.length * maxPicks > riders.length) {
        return toast('Pas assez de coureurs (' + riders.length + ') pour ' + players.length + ' joueurs × ' + maxPicks + '.');
      }
      var byKey = {}; players.forEach(function (p) { byKey[key(p)] = p.id; });
      var ids = (mode === 'manuel' || mode === 'partiel' ? order : players.map(key)).map(function (k) { return byKey[k]; });
      var toss = order.filter(function (k) { return tossed[k]; }).map(function (k) { return byKey[k]; });
      if (mode === 'partiel' && (!toss.length || toss.length >= ids.length)) {
        return toast('Coche au moins un joueur à tirer au hasard, mais pas tous.');
      }
      var bad = false, m = Array.from({ length: maxPicks }, function (_, i) { return multNow(i); }).map(function (v) {
        var n = Number(String(v).replace(',', '.')); if (v === '' || !isFinite(n) || n < 0) bad = true; return n;
      });
      if (bad) return toast('Multiplicateur invalide : écris un nombre, par exemple 1 ou 1.5.');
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
      if (wrong) return toast('Barème : une case de « ' + wrong + ' » n’est pas un nombre.');
      if (!some) return toast('Le barème ne donne aucun point.');
      var lobby = L.createLobby({
        nom: $('#f_nom').value.trim(), course: race ? race.nom : $('#f_course').value.trim(), raceId: race ? race.id : '',
        players: players, maxPicks: maxPicks, timerSec: timer, snake: $('#f_snake').checked,
        order: L.orderPlayers(ids, mode, toss), mults: m, rules: clean, customCats: custom
      }, riders);
      function go() { state.lobbies.push(lobby); S.save(); location.hash = '#/draft/' + lobby.id; }
      if (!$('#f_where') || $('#f_where').value !== 'online') return go();
      lobby.status = 'attente';
      var btn = $('button[type=submit]', this);
      btn.disabled = true;
      O.rpc('cf_create', { p_data: lobby }).then(function (r) {
        lobby.online = { code: r.code, version: r.version, host: true, seats: [] };
        var mineP = players.filter(function (p) { return L.normName(p.pseudo) === L.normName(O.user().pseudo); })[0];
        state.lobbies.push(lobby); S.save();
        (mineP ? claim(lobby, mineP.id) : Promise.resolve()).then(function () { location.hash = '#/draft/' + lobby.id; });
      }).catch(function (e) { btn.disabled = false; toast(authError(e)); });
    };
  }

  /* ============================================================
     REJOINDRE UN LOBBY
     ============================================================ */
  function viewJoin(code) {
    app.onclick = null;
    code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!O.ready()) { app.innerHTML = '<div class="empty"><h3>Le jeu en ligne n’est pas activé sur ce site.</h3><a class="btn" href="#/">Accueil</a></div>'; return; }
    var known = state.lobbies.filter(function (l) { return l.online && l.online.code === code; })[0];
    if (known) { location.replace('#/draft/' + known.id); return; }
    if (code.length !== 6) {
      app.innerHTML = '<h1>Rejoindre un lobby</h1><form id="jf" class="panel"><div class="field"><label for="j_code">Code à 6 caractères donné par l’hôte</label>' +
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
      if (!r) { app.innerHTML = '<div class="empty"><h3>Aucun lobby avec le code ' + esc(code) + '</h3><p>Vérifie le code avec l’hôte.</p><a class="btn" href="#/rejoindre">Essayer un autre code</a></div>'; return; }
      var l = O.clean(r.data); l.online = { code: code, version: r.version, host: !!r.host, seat: r.seat || null, seats: r.seats || [] };
      if (l.online.host || l.online.seat) { state.lobbies.push(l); S.save(); location.replace('#/draft/' + l.id); return; }
      app.innerHTML = '<h1>' + esc(l.nom) + '</h1><p class="sub">' + esc(l.course) + '</p><section class="panel" style="margin-top:14px"><h2>Qui es-tu ?</h2><div class="seats">' +
        l.order.map(function (pid) {
          var taken = l.online.seats.indexOf(pid) >= 0;
          return '<button class="choice seat" data-seat="' + pid + '"' + (taken ? ' disabled' : '') + '>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong>' + (taken ? '<span>déjà pris</span>' : '') + '</button>';
        }).join('') + '</div><button class="link" id="spect">Juste regarder</button></section>';
      function enter() { state.lobbies.push(l); S.save(); location.hash = '#/draft/' + l.id; }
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
    app.innerHTML = '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub">' + (l.course ? esc(l.course) + ' · ' : '') + 'Salle d’attente</p></div></div>' +
      '<section class="panel invite"><h2>Inviter les joueurs</h2><p class="code">' + esc(on.code) + '</p>' +
      '<div class="tools"><button class="btn small" id="share">Envoyer le lien</button></div><p class="hint">Tes amis ouvrent le lien, ou cliquent sur « Rejoindre avec un code » sur le site.</p></section>' +
      '<section class="panel"><h2>Joueurs, dans l’ordre de passage</h2><div id="room"></div></section>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      (host ? '<button class="btn" id="start">Démarrer le draft</button> <button class="btn ghost small cancel-draft" id="kill">Supprimer le lobby</button>'
        : '<div class="banner">Le draft commencera quand l’hôte le lancera.</div>');
    function render() {
      $('#room').innerHTML = l.order.map(function (pid, i) {
        var me = on.seat === pid, taken = (on.seats || []).indexOf(pid) >= 0;
        return '<div class="orow"><span class="num">' + (i + 1) + '</span>' + avatar(l, pid, 32) + '<span class="oname">' + esc(pseudoOf(l, pid)) + '</span>' +
          (me ? '<span class="badge done">C’est moi</span>' : taken ? '<span class="badge done">Présent</span>' + (host ? '<button class="link txt" data-free="' + pid + '">Libérer</button>' : '')
            : '<span class="badge">Pas encore là</span>' + (!on.seat ? '<button class="link txt" data-me="' + pid + '">C’est moi</button>' : '')) + '</div>';
      }).join('');
    }
    render();
    $('#room').onclick = function (e) {
      var me = e.target.closest('[data-me]'), fr = e.target.closest('[data-free]');
      if (me) claim(l, me.getAttribute('data-me')).then(function (ok) { if (ok) { on.seats = (on.seats || []).concat(on.seat); render(); } });
      if (fr) ask('Libérer cette place ? Le joueur devra rejoindre à nouveau.', 'Libérer').then(function (ok) {
        if (ok) O.rpc('cf_release', { p_code: on.code, p_player: fr.getAttribute('data-free') }).then(function () {
          on.seats = on.seats.filter(function (x) { return x !== fr.getAttribute('data-free'); }); render();
        }).catch(function () { toast(OFFLINE); });
      });
    };
    $('#share').onclick = function () {
      var url = inviteLink(l), text = 'Rejoins mon lobby « ' + l.nom + ' » sur Sans Oreillette Fantasy. Code : ' + on.code;
      if (navigator.share) return navigator.share({ title: l.nom, text: text, url: url }).catch(function () {});
      (navigator.clipboard ? navigator.clipboard.writeText(text + ' ' + url) : Promise.reject()).then(function () { toast('Lien copié : colle-le dans WhatsApp.'); }, function () { window.prompt('Copie ce lien :', url); });
    };
    if (host) {
      $('#start').onclick = function () {
        var miss = l.order.filter(function (p) { return (on.seats || []).indexOf(p) < 0; });
        function go() { l.status = 'draft'; l.turnStartedAt = O.now(); persist(l); route(); }
        if (!miss.length) return go();
        ask('Pas encore là : ' + miss.map(function (p) { return pseudoOf(l, p); }).join(', ') + '. Ils pourront rejoindre en cours de route, et tu peux choisir pour eux. Démarrer ?', 'Démarrer').then(function (ok) { if (ok) go(); });
      };
      $('#kill').onclick = function () {
        ask('Supprimer ce lobby pour tout le monde ?', 'Supprimer').then(function (ok) { if (ok) removeLobby(l).then(function (d) { if (d) location.hash = '#/'; }); });
      };
    }
    cleanup = watch(l, 3000, function () { if (l.status !== 'attente') route(); else render(); });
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

    var cats = ['Tous'].concat(Array.from(new Set(l.riders.map(function (r) { return r.categorie; }))).sort());

    app.innerHTML =
      '<div class="draft-head"><div><h1>' + esc(l.nom) + '</h1><p class="sub" id="sub"></p>' + (host ? '<button class="btn ghost small cancel-draft" id="cancelDraft">Annuler la draft</button>' : '') + (online ? ' <button class="btn ghost small" id="seatBtn">Code ' + esc(l.online.code) + '</button>' : '') + '</div>' +
      '<div class="timer" id="timer"><span class="tval" id="tval"></span><span class="tbar"><span class="tfill" id="tfill"></span></span></div></div>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<div class="banner" id="banner"></div>' +
      '<div class="draft-grid">' +
      '<section class="panel p-order"><h2>Ordre de draft</h2><div id="order"></div><div class="upcoming" id="upcoming"></div></section>' +
      '<section class="panel p-riders"><h2>Coureurs disponibles <span class="count" id="count"></span></h2>' +
      '<input type="search" id="search" placeholder="Rechercher un coureur ou une équipe…" autocomplete="off">' +
      '<div class="seg" id="seg"><button data-view="equipe">Par équipe</button><button data-view="points">Par points</button></div>' +
      '<div class="filters" id="filters"></div><div class="rider-list" id="riders"></div></section>' +
      '<section class="panel p-team"><h2 id="teamTitle">Équipe</h2><div id="team"></div></section>' +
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
        : c + 'Tour ' + L.roundOf(l, n) + '/' + l.maxPicks + ' · Pick ' + (n + 1) + '/' + total + (l.snake ? ' · ordre serpent' : '');
      if (done) {
        el.banner.className = 'banner done';
        el.banner.innerHTML = '<strong>Draft terminé !</strong> <a class="btn small" href="#/resultats/' + l.id + '">Voir le classement</a>';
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
        for (var i = 0; i < l.maxPicks; i++) dots += '<i class="dot' + (i < count ? ' on' : '') + '"></i>';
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
        return (filter === 'Tous' || r.categorie === filter) && (!q || norm(r.nom + ' ' + r.equipe).indexOf(q) >= 0);
      }).sort(function (a, b) { return (b.points_base - a.points_base) || a.nom.localeCompare(b.nom); });
      el.count.textContent = '(' + list.length + ')';
      function row(r) {
        return '<button class="rider' + (r.id === selected ? ' sel' : '') + '" data-id="' + esc(r.id) + '">' +
          '<span class="r-main"><span class="r-name">' + esc(r.nom) + '</span>' + (view === 'equipe' ? '' : '<span class="r-team">' + esc(r.equipe) + '</span>') +
          (r.categorie && r.categorie !== 'Autre' ? '<span class="tag">' + esc(r.categorie) + '</span>' : '') + '</span><span class="r-pts">' + esc(r.points_base) + ' pts</span></button>';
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
      } else html = list.map(row).join('');
      el.riders.innerHTML = html || '<div class="empty">Aucun coureur ne correspond.</div>';
    }

    function renderTeam() {
      var pid = viewPid || L.currentPlayerId(l) || l.order[0];
      var team = L.teamOf(l, pid), html = '';
      el.teamTitle.textContent = 'Équipe de ' + pseudoOf(l, pid);
      for (var i = 0; i < l.maxPicks; i++) {
        var t = team[i];
        html += t
          ? '<div class="slot"><span class="num">' + (i + 1) + '</span><span class="s-name">' + esc(t.rider.nom) +
            '<span class="s-team">' + esc(t.rider.equipe) + '</span></span><span class="mult">×' + esc(L.multAt(l, i)) + '</span></div>'
          : '<div class="slot empty"><span class="num">' + (i + 1) + '</span><span class="s-name">À choisir</span><span class="mult">×' + esc(L.multAt(l, i)) + '</span></div>';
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
          ? '<strong>' + esc(r.nom) + '</strong><span>' + esc(r.equipe) + ' · ' + esc(r.points_base) + ' pts · compte ×' + esc(L.multAt(l, L.teamOf(l, cur).length)) + '</span>'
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
          if (!r.ok) toast(ERR[r.error] || 'Choix refusé.'); else selected = null;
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
      var rid = ok ? selected : (L.bestAvailable(l) || {}).id;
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
      var b = e.target.closest('.rider'); if (!b) return;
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
      ]).then(function (v) {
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
      $('#seatBtn').onclick = function () { roomInfo(l); };
      var seen = l.picks.length;
      stopWatch = watch(l, 2000, function (changed) {
        if (!changed) return;
        if (l.status === 'attente') return route();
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
    var opts = [['lien', 'Copier le lien d’invitation', 'Code ' + on.code]];
    l.order.forEach(function (pid) {
      var taken = (on.seats || []).indexOf(pid) >= 0;
      if (!on.seat && !taken) opts.push(['me:' + pid, 'Je suis ' + pseudoOf(l, pid), 'Prendre cette place']);
      if (host && taken && pid !== on.seat) opts.push(['fr:' + pid, 'Libérer la place de ' + pseudoOf(l, pid), 'Un autre compte pourra la prendre']);
    });
    choose('Lobby en ligne', opts, 'Fermer').then(function (v) {
      if (v === 'lien') (navigator.clipboard ? navigator.clipboard.writeText(inviteLink(l)) : Promise.reject()).then(function () { toast('Lien copié.'); }, function () { toast('Code : ' + on.code); });
      if (v.indexOf('me:') === 0) claim(l, v.slice(3)).then(function (ok) { if (ok) route(); });
      if (v.indexOf('fr:') === 0) O.rpc('cf_release', { p_code: on.code, p_player: v.slice(3) }).then(function () { toast('Place libérée.'); }).catch(function () { toast(OFFLINE); });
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
      '<a class="btn ghost small" href="#/draft/' + l.id + '">← Retour au draft</a></div>' +
      (L.isDone(l) ? '' : '<div class="notice">Draft en cours : ' + l.picks.length + '/' + total + ' picks. Le classement se base sur les picks déjà faits.</div>') +
      '<section class="panel"><h2>Classement</h2><div id="ranking"></div></section>' +
      '<section class="panel"><h2>Équipes</h2><div class="teams" id="teams"></div></section>' +
      '<section class="panel" id="feedRes"><h2>Résultats automatiques</h2><div class="inline-form"><select id="frCourse" aria-label="Course"><option value="">Chargement…</option></select>' +
      '<button class="btn small" id="frGo" type="button">Mettre à jour</button></div><p class="hint" id="frInfo"></p></section>' +
      '<details class="panel rules"><summary>Règles des points</summary>' + rulesHTML(l) + '</details>' +
      '<section class="panel"><h2>Courses et points</h2>' +
      '<p class="muted" id="coursesNote">Points avant multiplicateur. « + Points par catégorie » sert aux catégories « à la main » (combatif, maillots du jour, tes catégories…). Tes ajouts et corrections sont gardés lors des mises à jour.</p>' +
      '<form class="inline-form" id="addCourse"><input type="text" name="nom" placeholder="Ex. Étape 1 – Barcelone" maxlength="60" required><button class="btn small" type="submit">Ajouter</button></form>' +
      '<div id="courses"></div></section>';

    function renderRanking() {
      var rows = L.scores(l);
      var head = '<th>#</th><th>Joueur</th>' + l.courses.map(function (c) { return '<th class="num" title="' + esc(c.nom) + '">' + esc(c.nom.length > 14 ? c.nom.slice(0, 13) + '…' : c.nom) + '</th>'; }).join('') + '<th class="num">Total</th>';
      var body = rows.map(function (r) {
        return '<tr><td class="rank' + (r.rank === 1 ? ' r1' : '') + '">' + r.rank + '</td>' +
          '<td><span class="player-cell">' + avatar(l, r.playerId, 34) + esc(pseudoOf(l, r.playerId)) + '</span></td>' +
          r.perCourse.map(function (v) { return '<td class="num">' + v + '</td>'; }).join('') +
          '<td class="num total">' + r.total + '</td></tr>';
      }).join('');
      $('#ranking').innerHTML = '<div class="table-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
        (l.courses.length ? '' : '<p class="hint">Aucun point saisi pour l’instant : ajoute une course ci-dessous.</p>');
    }

    function renderTeams() {
      $('#teams').innerHTML = l.order.map(function (pid) {
        var team = L.teamOf(l, pid), sum = 0;
        var items = team.map(function (t, i) {
          var base = L.riderTotal(l, t.pick.riderId), k = L.multAt(l, i), pts = Math.round(base * k * 100) / 100; sum += pts;
          return '<li><span>' + esc(t.rider.nom) + (k !== 1 ? ' <small>' + base + ' ×' + k + '</small>' : '') + '</span><strong>' + pts + '</strong></li>';
        }).join('') || '<li class="muted"><span>Aucun coureur</span></li>';
        return '<div class="team-card"><header>' + avatar(l, pid, 34) + '<strong>' + esc(pseudoOf(l, pid)) + '</strong><span class="total">' + Math.round(sum * 100) / 100 + '</span></header><ul>' + items + '</ul></div>';
      }).join('');
    }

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

    function refresh() { renderRanking(); renderTeams(); }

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
        persist(l); renderCourses(); refresh(); return;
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
      F.race(id).then(function (d) {
        if (!$('#frInfo')) return;
        if (l.raceId && l.raceId !== id) l.courses = l.courses.filter(function (c) { return !c.feed; });
        var before = JSON.stringify([l.raceId, l.courses]);
        l.raceId = id;
        var n = L.syncRace(l, d);
        if (host && JSON.stringify([l.raceId, l.courses]) !== before) persist(l); else S.save(); renderCourses(); refresh();
        info.textContent = n ? n + ' résultat(s) à jour. Source : Wikipédia (top 10 uniquement).' : 'Pas encore de résultat pour cette course.';
        if (asked) toast(n ? 'Points mis à jour.' : 'Pas encore de résultat.');
      }).catch(function () { if ($('#frInfo')) info.textContent = 'Pas encore de résultat pour cette course.'; });
    }
    loadRaces().then(function (cs) {
      if (!$('#frCourse')) return;
      if (!cs.length) { $('#frCourse').innerHTML = '<option value="">Aucune course</option>'; $('#frInfo').textContent = 'Les résultats automatiques sont disponibles sur le site en ligne.'; return; }
      $('#frCourse').innerHTML = '<option value="">Choisir la course…</option>' + raceOptions(cs);
      $('#frCourse').value = cs.some(function (c) { return c.id === l.raceId; }) ? l.raceId : '';
      sync(false);
    });
    $('#frGo').onclick = function () { sync(true); };

    if (!host) {
      $('#addCourse').style.display = 'none'; $('#frCourse').disabled = true;
      $('#coursesNote').textContent = 'Points avant multiplicateur. Seul l’hôte du lobby peut les corriger.';
    }
    if (l.online) cleanup = watch(l, 10000, function (changed) {
      if (!changed) return;
      if (document.activeElement && document.activeElement.matches('#courses input')) return refresh();
      renderCourses(); refresh(); if ($('#frCourse').value) sync(false);
    });

    renderCourses(); refresh();
  }

  /* ============================================================
     COUREURS (liste de référence pour les nouveaux lobbies)
     ============================================================ */
  function viewRiders() {
    app.onclick = null;

    function render() {
      var rows = state.riders.slice().sort(function (a, b) { return b.points_base - a.points_base; }).map(function (r) {
        return '<tr><td>' + esc(r.nom) + '</td><td>' + esc(r.equipe) + '</td><td><span class="tag">' + esc(r.categorie) + '</span></td>' +
          '<td class="num">' + esc(r.points_base) + '</td><td class="num"><button class="link danger" data-delr="' + esc(r.id) + '">Retirer</button></td></tr>';
      }).join('');

      app.innerHTML =
        '<h1>Coureurs</h1><p class="sub" style="margin-bottom:16px">' + state.riders.length + ' coureurs · liste utilisée pour les <strong>nouveaux</strong> lobbies (un lobby existant garde sa propre copie).</p>' +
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
        history.replaceState(null, '', location.pathname + location.search + next); route(); loadMine();
        toast(reset ? 'Choisis ton nouveau mot de passe.' : 'E-mail confirmé. Bienvenue ' + O.user().pseudo + ' !');
        if (reset && $('#c_pass')) $('#c_pass').focus();
      }
      else { route(); toast(AUTH_ERR[r.error] || (r.error === 'reseau' ? OFFLINE : AUTH_ERR.otp_expired)); }
    });
  } else { route(); loadMine(); }
  loadAutoRiders();
})();
