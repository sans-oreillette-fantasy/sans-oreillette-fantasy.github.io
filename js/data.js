/* ============================================================
   Configuration + coureurs d'exemple
   -> Pour changer le nom du site, modifie CF_CONFIG.brand
   -> Les coureurs ci-dessous sont des DONNÉES D'EXEMPLE
      (équipes et points indicatifs). Remplace-les par ta vraie
      liste depuis la page « Coureurs » (import CSV).
   ============================================================ */
window.CF_CONFIG = {
  brand: 'Sans Oreillette Fantasy',
  // Liens du podcast, affichés en bas de chaque page. Pour en ajouter un : ['Instagram', 'https://…', 'bulle'],
  // 3e valeur : 'bulle', 'casque', ou le chemin d'une image, par exemple 'logos/instagram.png'
  liens: [
    ['X (Twitter)', 'https://x.com/SOreillette', 'logos/x.png'],
    ['Spotify', 'https://open.spotify.com/show/7fM254cVSMV2rDTKNATXLG', 'logos/spotify.png'],
    ['Apple Podcasts', 'https://podcasts.apple.com/fr/podcast/sans-oreillette/id1685721190', 'logos/apple-podcasts.png'],
    ['Deezer', 'https://www.deezer.com/fr/show/6004597', 'casque']
  ],
  mention: 'Jeu entre amis, non officiel. Logo et nom : podcast Sans Oreillette.',
  defaultMaxPicks: 9,   // coureurs par joueur
  defaultTimer: 0,       // secondes par pick (0 = sans limite)
  // Multijoueur (Supabase). Uniquement la clé PUBLIQUE « sb_publishable_… », jamais la clé secrète.
  supabaseUrl: 'https://khyzqjjjyllhgrexibni.supabase.co',
  supabaseKey: 'sb_publishable_LkaeCbH5L-fIWqVqVZ6Clw_Owt44E-E'
};

window.CF_SEED_RIDERS = [
  // GC
  { id: 'r01', nom: 'Tadej Pogačar',        equipe: 'UAE Team Emirates',       categorie: 'GC',       points_base: 98 },
  { id: 'r02', nom: 'Jonas Vingegaard',     equipe: 'Visma–Lease a Bike',      categorie: 'GC',       points_base: 95 },
  { id: 'r03', nom: 'Remco Evenepoel',      equipe: 'Red Bull–Bora–hansgrohe', categorie: 'GC',       points_base: 90 },
  { id: 'r04', nom: 'Primož Roglič',        equipe: 'Red Bull–Bora–hansgrohe', categorie: 'GC',       points_base: 84 },
  { id: 'r05', nom: 'João Almeida',         equipe: 'UAE Team Emirates',       categorie: 'GC',       points_base: 82 },
  { id: 'r06', nom: 'Richard Carapaz',      equipe: 'EF Education–EasyPost',   categorie: 'GC',       points_base: 80 },
  { id: 'r07', nom: 'Florian Lipowitz',     equipe: 'Red Bull–Bora–hansgrohe', categorie: 'GC',       points_base: 80 },
  { id: 'r08', nom: 'Egan Bernal',          equipe: 'INEOS Grenadiers',        categorie: 'GC',       points_base: 78 },
  { id: 'r09', nom: 'Juan Ayuso',           equipe: 'Lidl–Trek',               categorie: 'GC',       points_base: 78 },
  { id: 'r10', nom: 'Carlos Rodríguez',     equipe: 'INEOS Grenadiers',        categorie: 'GC',       points_base: 76 },
  { id: 'r11', nom: 'Matteo Jorgenson',     equipe: 'Visma–Lease a Bike',      categorie: 'GC',       points_base: 75 },
  // Grimpeurs
  { id: 'r12', nom: 'Tom Pidcock',          equipe: 'Q36.5',                   categorie: 'Grimpeur', points_base: 76 },
  { id: 'r13', nom: 'Felix Gall',           equipe: 'Decathlon CMA CGM',       categorie: 'Grimpeur', points_base: 74 },
  { id: 'r14', nom: 'Ben O’Connor',         equipe: 'Jayco AlUla',             categorie: 'Grimpeur', points_base: 72 },
  { id: 'r15', nom: 'Thymen Arensman',      equipe: 'INEOS Grenadiers',        categorie: 'Grimpeur', points_base: 72 },
  { id: 'r16', nom: 'Lenny Martinez',       equipe: 'Bahrain Victorious',      categorie: 'Grimpeur', points_base: 70 },
  { id: 'r17', nom: 'Santiago Buitrago',    equipe: 'Bahrain Victorious',      categorie: 'Grimpeur', points_base: 68 },
  // Sprinteurs
  { id: 'r18', nom: 'Jasper Philipsen',     equipe: 'Alpecin–Premier Tech',    categorie: 'Sprint',   points_base: 85 },
  { id: 'r19', nom: 'Jonathan Milan',       equipe: 'Lidl–Trek',               categorie: 'Sprint',   points_base: 82 },
  { id: 'r20', nom: 'Tim Merlier',          equipe: 'Soudal Quick-Step',       categorie: 'Sprint',   points_base: 80 },
  { id: 'r21', nom: 'Biniam Girmay',        equipe: 'Intermarché–Wanty',       categorie: 'Sprint',   points_base: 76 },
  { id: 'r22', nom: 'Olav Kooij',           equipe: 'Visma–Lease a Bike',      categorie: 'Sprint',   points_base: 74 },
  { id: 'r23', nom: 'Arnaud De Lie',        equipe: 'Lotto',                   categorie: 'Sprint',   points_base: 70 },
  // Puncheurs / classiques
  { id: 'r24', nom: 'Mathieu van der Poel', equipe: 'Alpecin–Premier Tech',    categorie: 'Puncheur', points_base: 92 },
  { id: 'r25', nom: 'Wout van Aert',        equipe: 'Visma–Lease a Bike',      categorie: 'Puncheur', points_base: 88 },
  { id: 'r26', nom: 'Mads Pedersen',        equipe: 'Lidl–Trek',               categorie: 'Puncheur', points_base: 80 },
  { id: 'r27', nom: 'Romain Grégoire',      equipe: 'Groupama–FDJ',            categorie: 'Puncheur', points_base: 74 },
  { id: 'r28', nom: 'Kévin Vauquelin',      equipe: 'Arkéa–B&B Hotels',        categorie: 'Puncheur', points_base: 72 },
  { id: 'r29', nom: 'Julian Alaphilippe',   equipe: 'Tudor',                   categorie: 'Puncheur', points_base: 68 },
  { id: 'r30', nom: 'Christophe Laporte',   equipe: 'Visma–Lease a Bike',      categorie: 'Puncheur', points_base: 66 }
];
