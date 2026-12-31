/* ============================================================
   Lecture des données automatiques (fichiers JSON du dossier data/).
   Ces fichiers sont produits par scripts/fetch_data.py.
   Ça ne marche que sur le site hébergé (pas en double-cliquant index.html).
   ============================================================ */
(function (root) {
  'use strict';

  function getJSON(path) {
    return fetch('data/' + path, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  root.CFFeed = {
    riders: function () { return getJSON('riders.json'); },
    index: function () { return getJSON('index.json'); },
    startlist: function (courseId) { return getJSON(encodeURIComponent(courseId) + '/startlist.json'); },
    results: function (courseId, stageId) {
      return getJSON(encodeURIComponent(courseId) + '/' + encodeURIComponent(stageId) + '.json');
    }
  };
})(window);
