/* ============================================================
   Multijoueur : dialogue avec Supabase (fonctions cf_* de supabase/installation.sql).
   Rien à modifier ici : l'adresse et la clé publique sont dans js/data.js.
   ============================================================ */
(function (root) {
  'use strict';

  var CFG = root.CF_CONFIG, offset = 0;

  /* ---------- Session du compte ---------- */
  var KEY = 'cyclofantasy_session', ses = load(), refreshing = null;

  function load() { try { return JSON.parse(root.localStorage.getItem(KEY)) || null; } catch (e) { return ses || null; } }
  function store(d) {
    ses = d && d.access_token ? {
      access: d.access_token, refresh: d.refresh_token, exp: Date.now() + (d.expires_in || 3600) * 1000,
      id: d.user.id, email: d.user.email, pseudo: (d.user.user_metadata && d.user.user_metadata.pseudo) || String(d.user.email).split('@')[0]
    } : null;
    try { if (ses) root.localStorage.setItem(KEY, JSON.stringify(ses)); else root.localStorage.removeItem(KEY); } catch (e) { /* mémoire seule */ }
    return ses;
  }

  function call(path, method, body, token) {
    var h = { 'Content-Type': 'application/json', apikey: CFG.supabaseKey };
    if (token) h.Authorization = 'Bearer ' + token;
    return fetch(CFG.supabaseUrl.replace(/\/+$/, '') + path, { method: method, cache: 'no-store', headers: h, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
      return r.text().then(function (t) {
        var d = null; try { d = t ? JSON.parse(t) : null; } catch (e) { /* pas du JSON */ }
        if (r.ok) return d;
        var err = new Error((d && (d.msg || d.message)) || 'HTTP ' + r.status);
        err.status = r.status; err.code = d && (d.error_code || d.code); throw err;
      });
    });
  }

  // Jeton valide, renouvelé si besoin (une seule demande à la fois, même avec plusieurs onglets)
  function token(force) {
    var last = load();
    if (last && (!ses || last.exp > ses.exp)) ses = last;
    if (!ses) return Promise.reject(expired());
    if (!force && ses.exp - Date.now() > 60000) return Promise.resolve(ses.access);
    if (!refreshing) {
      refreshing = call('/auth/v1/token?grant_type=refresh_token', 'POST', { refresh_token: ses.refresh }).then(function (d) {
        refreshing = null; return store(d).access;
      }, function (e) {
        refreshing = null;
        if (e.status >= 400 && e.status < 500 && e.status !== 429) { store(null); e = expired(); root.dispatchEvent(new Event('cf-logout')); }
        throw e;
      });
    }
    return refreshing;
  }
  function expired() { var e = new Error('session'); e.code = 'session'; return e; }

  function authed(path, method, body) {
    return token().then(function (t) { return call(path, method, body, t); }).catch(function (e) {
      if (e.status !== 401) throw e;
      return token(true).then(function (t) { return call(path, method, body, t); });
    });
  }

  function rpc(name, args) {
    return authed('/rest/v1/rpc/' + name, 'POST', args || {}).then(function (d) {
      if (d && d.now) offset = d.now - Date.now();
      return d;
    });
  }

  var account = {
    signUp: function (email, password, pseudo) {
      return call('/auth/v1/signup?redirect_to=' + encodeURIComponent(location.href.split('#')[0]), 'POST', { email: email, password: password, data: { pseudo: pseudo } }).then(function (d) {
        if (!d || !d.access_token) { var e = new Error('confirm'); e.code = 'confirm'; throw e; }
        return store(d);
      });
    },
    signIn: function (email, password) { return call('/auth/v1/token?grant_type=password', 'POST', { email: email, password: password }).then(store); },
    resend: function (email) {
      return call('/auth/v1/resend?redirect_to=' + encodeURIComponent(location.href.split('#')[0]), 'POST', { type: 'signup', email: email });
    },
    // Envoie l'e-mail de réinitialisation ; le lien ramène ici avec une session temporaire dans l'adresse
    recover: function (email) {
      return call('/auth/v1/recover?redirect_to=' + encodeURIComponent(location.href.split('#')[0]), 'POST', { email: email });
    },
    // Retour depuis l'e-mail : { ok } si une session a été ouverte, { error } si le lien n'est plus bon, null sinon
    fromLink: function () {
      if (!/access_token=|error_code=|error=/.test(location.hash)) return Promise.resolve(null);
      var q = new URLSearchParams(location.hash.replace(/^#\/?/, '')), t = q.get('access_token');
      history.replaceState(null, '', location.pathname + location.search + '#/');
      if (!t) return Promise.resolve({ error: q.get('error_code') || 'otp_expired' });
      return call('/auth/v1/user', 'GET', null, t).then(function (u) {
        store({ access_token: t, refresh_token: q.get('refresh_token'), expires_in: Number(q.get('expires_in')), user: u });
        return { ok: true, type: q.get('type') };
      }, function (e) { return { error: e.status ? 'otp_expired' : 'reseau' }; });
    },
    signOut: function () {
      var t = ses && ses.access; store(null);
      return t ? call('/auth/v1/logout?scope=local', 'POST', null, t).catch(function () {}) : Promise.resolve();
    },
    update: function (change) {
      return authed('/auth/v1/user', 'PUT', change).then(function (u) {
        if (u && u.user_metadata && u.user_metadata.pseudo) { ses.pseudo = u.user_metadata.pseudo; try { root.localStorage.setItem(KEY, JSON.stringify(ses)); } catch (e) { /* rien */ } }
      });
    },
    remove: function () { return rpc('cf_delete_me').then(function () { store(null); }); }
  };

  /* ---------- Notifications du téléphone ou de l'ordinateur ---------- */
  var FN = CFG.supabaseUrl ? CFG.supabaseUrl.replace(/\/+$/, '') + '/functions/v1/prevenir' : '', noFn = false;
  function bytes(s) {
    var b = root.atob(s.replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  function fnCall(code) {
    return fetch(FN, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', apikey: CFG.supabaseKey }, body: JSON.stringify({ code: code || '' }) })
      .then(function (r) { if (r.status === 404 || r.status === 401) noFn = true; return r.ok; });
  }
  function worker() { return root.navigator.serviceWorker.register('sw.js').then(function () { return root.navigator.serviceWorker.ready; }); }
  var push = {
    ok: function () { return !!(FN && root.isSecureContext && 'serviceWorker' in root.navigator && 'PushManager' in root && 'Notification' in root); },
    // iPhone et iPad : seulement si le site a été ajouté à l'écran d'accueil
    iosHint: function () { return !push.ok() && /iPhone|iPad|iPod/.test(root.navigator.userAgent); },
    active: function () {
      if (!push.ok() || root.Notification.permission !== 'granted') return Promise.resolve(false);
      return root.navigator.serviceWorker.getRegistration().then(function (r) { return r ? r.pushManager.getSubscription() : null; }).then(function (s) { return !!s; }, function () { return false; });
    },
    on: function () {
      return root.Notification.requestPermission().then(function (p) {
        if (p !== 'granted') { var e = new Error('refus'); e.code = 'refus'; throw e; }
        return rpc('cf_push_key');
      }).then(function (k) {
        if (k) return k;
        return fnCall('').then(function (ok) { if (!ok) { var e = new Error('fonction'); e.code = 'fonction'; throw e; } return rpc('cf_push_key'); }, function () { var e = new Error('fonction'); e.code = 'fonction'; throw e; });
      }).then(function (k) {
        return worker().then(function (r) {
          return r.pushManager.getSubscription().then(function (old) { return old ? old.unsubscribe() : null; })
            .then(function () { return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(k) }); });
        });
      }).then(function (s) {
        var j = s.toJSON();
        return rpc('cf_push_sub', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      }).then(function (r) { if (r.error) throw new Error(r.error); });
    },
    off: function () {
      return root.navigator.serviceWorker.getRegistration().then(function (r) { return r ? r.pushManager.getSubscription() : null; }).then(function (s) {
        if (!s) return;
        return rpc('cf_push_sub', { p_endpoint: s.endpoint, p_p256dh: '', p_auth: '', p_off: true }).catch(function () {}).then(function () { return s.unsubscribe(); });
      });
    },
    // Après un choix ou une invitation : la fonction regarde elle-même qui doit être prévenu
    ping: function (code) { if (FN && !noFn) fnCall(code).catch(function () {}); }
  };

  // Les données viennent d'autres appareils : on refuse tout ce qui n'a pas la forme attendue.
  var ID = /^[\w-]{1,60}$/;
  function cleanPronos(p) {
    var o = {}; Object.keys(p || {}).forEach(function (id) { if (ID.test(id) && Array.isArray(p[id])) o[id] = p[id].slice(0, 30).filter(function (x) { return ID.test(x); }); });
    return Object.keys(o).length ? o : null;
  }
  function clean(d) {
    function ids(list, k) { return Array.isArray(list) && list.every(function (x) { return x && typeof x === 'object' && ID.test(x[k]); }); }
    var ok = d && ID.test(d.id) && ids(d.players, 'id') && Array.isArray(d.order) && d.order.length > 0 && d.order.every(function (x) { return ID.test(x); }) &&
      Array.isArray(d.riders) && ids(d.picks, 'playerId') && ids(d.courses, 'id') && (!d.customCats || ids(d.customCats, 'k'));
    if (!ok) throw new Error('Lobby illisible.');
    d.maxPicks = Math.max(1, Math.min(30, parseInt(d.maxPicks, 10) || 1));
    d.subs = Math.max(0, Math.min(5, parseInt(d.subs, 10) || 0));
    ['outs', 'outsManual'].forEach(function (k) {
      var o = {}; Object.keys(d[k] || {}).forEach(function (id) { if (ID.test(id)) o[id] = Number(d[k][id]) || 0; }); d[k] = o;
    });
    var txt = function (x, n) { return String(x === undefined || x === null ? '' : x).slice(0, n); };
    d.trophies = (Array.isArray(d.trophies) ? d.trophies : []).slice(0, 30).filter(function (t) { return t && ID.test(t.k); }).map(function (t) {
      return { k: t.k, emoji: txt(t.emoji, 8), nom: txt(t.nom, 40), stat: ID.test(t.stat) ? t.stat : 'main', dir: t.dir === 'min' ? 'min' : 'max', who: ID.test(t.who) ? t.who : '' };
    });
    d.prono = d.prono && typeof d.prono === 'object' ? { pts: Math.max(0, Number(d.prono.pts) || 0), limit: Number(d.prono.limit) || null } : null;
    d.pronos = cleanPronos(d.pronos);
    var colles = {};
    Object.keys(d.colles || {}).slice(0, 200).forEach(function (k) {
      if (!/^(result|f-(cg|pts|mont|jeunes)|s-\d{1,2}-(res|cg|pts|mont|jeunes))$/.test(k) || !Array.isArray(d.colles[k])) return;
      colles[k] = d.colles[k].slice(0, 30).map(function (x) { return { rank: Number((x || {}).rank) || 0, nom: txt((x || {}).nom, 80) }; });
    });
    d.colles = colles;
    d.flash = /^[a-z0-9-]{3,120}$/.test(d.flash || '') ? d.flash : '';
    d.pcs = /^[a-z0-9-]{2,120}\/\d{4}$/.test(d.pcs || '') ? d.pcs : '';
    d.timerSec = Math.max(0, Number(d.timerSec) || 0);
    d.turnStartedAt = Number(d.turnStartedAt) || 0;
    var rules = {};
    Object.keys(d.rules || {}).forEach(function (k) {
      if (ID.test(k) && Array.isArray(d.rules[k])) rules[k] = d.rules[k].slice(0, 30).map(function (v) { return Number(v) || 0; });
    });
    d.rules = d.rules ? rules : null;
    d.players.forEach(function (p) { if (!/^https?:\/\//i.test(p.avatar || '')) p.avatar = ''; });
    d.courses.forEach(function (c) { c.points = c.points || {}; (c.bonus || []).forEach(function (b) { b.place = Number(b.place) || 0; b.pts = Number(b.pts) || 0; }); });
    return d;
  }

  root.CFOnline = {
    ready: function () { return !!(CFG.supabaseUrl && CFG.supabaseKey); },
    now: function () { return Date.now() + offset; },
    user: function () { return ses; },
    account: account, clean: clean, cleanPronos: cleanPronos, rpc: rpc, push: push
  };
})(window);
