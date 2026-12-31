/* ============================================================
   Stockage : localStorage du navigateur (avec repli en mémoire).
   V1 = les données restent sur l'appareil.
   Pour jouer en ligne à plusieurs, ce fichier est le seul à
   remplacer (par Supabase / Firebase) : le reste du site n'y touche pas.
   ============================================================ */
(function (root) {
  'use strict';

  var KEY = 'cyclofantasy_v1';
  var state = null;
  var memoryOnly = false;

  function read() {
    try {
      var s = root.localStorage.getItem(KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) { memoryOnly = true; return null; }
  }

  function write() {
    try { root.localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { memoryOnly = true; }
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  function valid(s) {
    return s && Array.isArray(s.riders) && Array.isArray(s.lobbies);
  }

  var api = {
    init: function (seedRiders) {
      var s = read();
      state = valid(s) ? s : { version: 1, riders: clone(seedRiders), lobbies: [] };
      write();
      return state;
    },
    get: function () { return state; },
    save: function () { write(); },
    isMemoryOnly: function () { return memoryOnly; },
    resetRiders: function (seedRiders) { state.riders = clone(seedRiders); write(); },
    exportJSON: function () { return JSON.stringify(state, null, 2); },
    replaceAll: function (obj) {
      if (!valid(obj)) throw new Error('Fichier de sauvegarde invalide.');
      state = obj; write();
    }
  };

  root.CFStore = api;
})(window);
