# P2 — Correctness calendrier (passe 2, axe 3)

Sondes exécutées sur la base d'intégration `audit/integration-pass2`.
Confirmation empirique par tests jetables quand indiqué.

## F10 — CONFIRMÉ 🟨 : objet ICS ne contenant qu'un override (RECURRENCE-ID sans master) = événement invisible

**Mécanisme** (`caldav-parse.ts:478`) : la boucle de parsing saute tout
sous-composant vevent porteur d'un `recurrence-id` — les overrides ne sont
émis que via l'expansion du master du **même objet ICS** (lignes 611-615).
Un objet contenant uniquement un override (master absent, supprimé ou
stocké dans une ressource séparée par un serveur/client non conforme)
n'émet **aucun** événement — confirmé par test : `parseIcsItem` sur un tel
objet retourne 0 événement. L'occurrence déplacée est totalement invisible
dans l'app, sans erreur ni signal.

**Nuances** : le modèle CalDAV conforme impose master+overrides dans une
seule ressource (l'app elle-même écrit ainsi — `upsertOverride`), donc le
déclencheur exige un producteur non conforme ou une corruption côté
serveur. Mais le principe de leniency du parseur (« malformed input yields
whatever could be recovered ») est ici violé : l'information est présente
et récupérable, elle est juste ignorée. Orphelins **dans le même objet**,
eux, sont correctement émis (lenient). Sévérité basse-modérée.

**Correctif candidat** : émettre les overrides orphelins d'objet comme
événements autonomes (marqués dégradés si nécessaire) — effort S.

## F11 — CONFIRMÉ 🟨 : événements all-day ancrés au fuseau du device au moment du parse — décalage d'un jour en voyage vers l'ouest

**Mécanisme** (`caldav-parse.ts:322-327`) : les dates all-day
(`VALUE=DATE`) sont résolues via `new Date(year, month-1, day)` — **minuit
dans le fuseau du device au moment du parse**. L'instant est ensuite figé
en base (ms). Sémantiquement, un all-day est une date *flottante* : il doit
s'afficher le même jour calendaire quel que soit le fuseau. Or après
déplacement vers l'ouest (ex. Paris→New York), l'instant stocké (minuit
Paris = 23:00Z la veille) se rend en heure locale à 18:00 la veille —
**l'événement recule d'un jour** dans la grille. Aucune re-parse ne corrige
: la base stocke des ms, pas la date civile.

**Cross-check #449** : le sélecteur de timezone par event ne change rien —
même traitement `isDate` dans sa version de `caldav-parse.ts`. Le finding
vaut dans tous les scénarios.

**Correctif candidat** : ancrer les all-day sur une référence neutre
(stocker la date civile, ou minuit UTC + rendu en date civile) — effort
M-L car il touche le modèle de persistance et le rendu ; à spécifier
soigneusement (multi-jours inclus).

## F12 — CONFIRMÉ 🟨 (basse) : collision structurelle du délimiteur `_occ_` dans seriesBaseUid

**Mécanisme** (`sync.ts:347-350`) : les occurrences générées portent des
uids `${baseUid}_occ_${unixtime}` et `seriesBaseUid` coupe au **premier**
`_occ_`. Un événement importé/étranger dont l'uid contient `_occ_` (uid
arbitraire côté ICS — certains systèmes produisent des uids lisibles) est
rétroactivement rattaché à la série du préfixe : les opérations de série
(edit/delete/move sur `seriesBaseUid`) incluent cet événement sans rapport.
Inversement deux séries dont l'une a un uid préfixe de l'autre autour du
délimiteur se mélangent. Probabilité faible mais impact =
modification/suppression d'événements sans rapport — intégrité.

**Correctif candidat** : délimiteur namespacé ou échappé, ou colonne
`series_id` dédiée en schema — effort M (migration).

## F13 — RÉFUTÉ/INFO : expansion récurrence (EXDATE/RDATE/DST)

- EXDATE traité explicitement avec résolution tz correcte
  (`excludedInstants`) ; RDATE délégué à l'itérateur ical.js (couverture
  spec standard) ; overrides intra-objet leniently émis.
- La résolution wall-time (`zonedWallTimeToUtc`, double passe d'offset)
  converge correctement hors gap/overlap DST ; dans le gap printannier
  l'heure n'existe pas (toute réponse est une convention) et dans le
  chevauchement automnal le choix est déterministe (second instant) —
  comportement défendable, pas un finding. Garde-fou non-fini en place
  (ligne 587).
- Expansion bornée (`MAX_OCCURRENCES`/`MAX_ITERATIONS`) — déjà audité passe 1.
