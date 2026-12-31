# Sans Oreillette Fantasy (CycloFantasy) — site V1

Site de fantasy cyclisme : lobbies, draft en ordre serpent avec timer, équipes, classement course par course.
C'est un site **statique** : trois dossiers de fichiers, aucun outil à installer, aucun serveur.

## Contenu du projet

```
index.html        la page (point d'entrée)
css/style.css     le design (bordeaux / doré)
js/data.js        nom du site + coureurs d'exemple  ← à personnaliser
js/logic.js       règles du jeu (ordre serpent, picks, scores, import CSV)
js/store.js       stockage des données (navigateur)  ← sera remplacé pour le multijoueur en ligne
js/app.js         les pages (accueil, création, draft, classement, coureurs)
js/feed.js        lecture des données automatiques (dossier data/)
data/             startlists et résultats récupérés automatiquement (générés)
scripts/          fetch_data.py (collecte) + courses.json (courses suivies)
.github/workflows/update-data.yml   mise à jour planifiée (GitHub Actions)
```

## Tester chez toi

Double-clique sur `index.html` : le site s'ouvre dans ton navigateur. Rien d'autre à faire.

## Le mettre en ligne (gratuit)

Il suffit d'héberger le dossier tel quel. Trois solutions, de la plus simple à la plus « pro » :

### Option A : Netlify Drop (la plus rapide, ~1 minute)
1. Décompresse le zip.
2. Va sur **app.netlify.com/drop**.
3. Glisse le dossier `cyclofantasy` dans la page.
4. Tu obtiens une adresse en `xxxx.netlify.app`, utilisable tout de suite.
5. Crée un compte Netlify (gratuit) pour garder le site et pouvoir le mettre à jour (même geste : glisser le dossier modifié).

### Option B : Cloudflare Pages
Compte gratuit → *Workers & Pages* → *Create* → *Pages* → *Upload assets* → dépose le dossier.
Adresse en `xxxx.pages.dev`.

### Option C : GitHub Pages (si tu veux l'historique des versions)
1. Crée un dépôt GitHub (public) et envoie-y tous les fichiers du projet.
2. *Settings* → *Pages* → *Deploy from a branch* → branche `main`, dossier `/ (root)`.
3. Adresse : `https://TON-PSEUDO.github.io/NOM-DU-DEPOT/`.

> Les offres gratuites suffisent largement pour ce type de site. Vérifie quand même les conditions sur leurs pages tarifs.

### Nom de domaine (facultatif)
Pour une adresse du type `sansoreillette.fr`, achète un domaine chez un registrar (de l'ordre d'une dizaine d'euros par an), puis ajoute-le dans les réglages de ton hébergeur (*Domain management* chez Netlify, *Custom domains* chez Cloudflare ou GitHub). L'hébergeur affiche les enregistrements DNS à copier chez le registrar.

## Données automatiques

Un script lit Wikipédia 3 fois par jour et range tout dans `data/` ; le site s'en sert sans rien demander :

- **Courses** : tout le calendrier WorldTour est proposé à la création d'un lobby.
- **Coureurs** : la liste WorldTour se charge seule. Pour les Grands Tours, seuls les partants sont proposés dès qu'ils sont publiés.
- **Points** : la page Classement d'un lobby se met à jour à chaque ouverture, selon le barème et les multiplicateurs du lobby.

### Mise en place (une seule fois)

Il faut que le site soit hébergé **depuis un dépôt GitHub** (option C ci-dessus, ou Netlify / Cloudflare Pages reliés au dépôt). Netlify Drop (glisser-déposer) ne convient pas, car les données ne se mettraient pas à jour.

1. Mets **tous** les fichiers du dossier dans un dépôt GitHub, y compris `.github/workflows/update-data.yml` (dossier caché : sur github.com, « Add file » → « Create new file », tape le chemin `.github/workflows/update-data.yml` et colle le contenu).
2. Dans le dépôt : **Settings → Actions → General → Workflow permissions → « Read and write permissions »**, puis Save.
3. Rien à faire pour les courses : le calendrier WorldTour est lu tout seul.
4. Onglet **Actions** → « Mise à jour des données PCS » → **Run workflow**. Au bout d'une minute, le dossier `data/` se remplit et le site publié se met à jour.

Ensuite, le script tourne tout seul 3 fois par jour. Si l'exécution est rouge dans l'onglet Actions, ouvre-la : le message dit ce qui a échoué.

### Ajouter une course hors WorldTour (`scripts/courses.json`)

```json
{
  "courses": [
    { "page": "2027 Tro-Bro Léon", "nom": "Tro-Bro Léon 2027", "type": "oneday" }
  ]
}
```

`page` est le titre exact de l'article sur en.wikipedia.org. `type` vaut `oneday` pour une course d'un jour ; ne mets rien pour une course par étapes.

### À savoir

- **Points de base** : points officiels du classement UCI pour les premiers (Wikipédia ne publie que le haut du classement) ; pour les autres, estimation à partir des top 10 dans les courses WorldTour de la saison. 0 = aucun top 10.
- Wikipédia donne le **top 10** de chaque étape : un barème au-delà de 10 places n'a pas d'effet.
- La **liste des coureurs** existe surtout pour les Grands Tours. Pour les classiques, utilise l'import CSV.
- **À compléter à la main** (page Classement) : places 11 à 15, combativité, maillots distinctifs du jour, coureur lâché par son équipe en contre-la-montre par équipes. Tes corrections ne sont pas écrasées.
- Les résultats sont ajoutés par des bénévoles : ils peuvent arriver avec un délai ou être corrigés. Réimporte l'étape pour la mettre à jour.
- Le workflow s'appelle encore « Mise à jour des données PCS » : c'est seulement un nom, PCS n'est plus utilisé.
- Les nouveaux coureurs arrivent en « Autre » à 50 points. Modifie-les via l'import CSV si tu veux filtrer par profil.
- Contenu Wikipédia sous licence CC BY-SA.

## Limite de la V1 (important)

Les données (lobbies, picks, scores) sont enregistrées **dans le navigateur de l'appareil** (localStorage) :
- le draft se joue **sur un seul appareil** (on se passe le téléphone ou on partage l'écran) ;
- chaque appareil a ses propres données ; vider les données du navigateur les efface ;
- l'accueil propose **Exporter / Importer une sauvegarde** pour déplacer ou conserver les données.

## Étape suivante : jouer en ligne, chacun sur son téléphone

Il faut une base de données partagée. Piste recommandée : **Supabase** (offre gratuite) pour la base + les comptes.
Grâce à la séparation du code, seul `js/store.js` est à remplacer : les pages et les règles du jeu ne changent pas.
Il faudra aussi des comptes joueurs (connexion) et rafraîchir l'écran quand un autre joueur fait un pick.

## Personnaliser

- **Nom du site, nombre de picks, timer par défaut** : `js/data.js` (`CF_CONFIG`).
- **Vraie liste de coureurs** : page *Coureurs* → *Importer / exporter (CSV)*. Colonnes : `nom;equipe;categorie;points_base`.
  Les coureurs fournis sont des **données d'exemple** (équipes et points indicatifs).
- **Couleurs** : variables en haut de `css/style.css` (`--bd` bordeaux, `--gold` doré).

## Règles de la V1

- Ordre serpent (option) : 1→2→3 puis 3→2→1…
- À la fin du temps imparti, le coureur sélectionné (ou à défaut le meilleur disponible) est pris automatiquement.
- Un bouton permet d'annuler le dernier pick.
- Classement : somme des points saisis à la main, course par course, pour les coureurs de chaque équipe.

## Idées pour la suite

Barème automatique de points par étape, import des résultats, multijoueur en ligne, comptes et invitations par lien, notifications « c'est ton tour ».
