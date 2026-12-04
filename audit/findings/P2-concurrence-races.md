# P2 — Concurrence & races (passe 2, axe 2)

Sondes exécutées sur la base d'intégration `audit/integration-pass2`.

## F6 — CONFIRMÉ 🟥 : race lost-update sur les éditions (read-modify-write non sérialisé, PUT inconditionnel)

**Mécanisme** : toute mutation d'événement suit le pattern
read-modify-write — `fetchEventIcs` relit la ressource master, le code la
modifie (séquence++, extra-lines préservées, override upserté…), puis
`updateEvent` la réécrit (`useMutateEvent.ts`, tous les scopes). Or :

1. `updateEvent`/`putEvent` (`caldav.ts:561-576,542-559`) émettent un PUT
   **sans aucune precondition** — pas de `If-Match` etag. Le serveur accepte
   donc toujours la dernière écriture, même si la ressource a changé depuis
   la lecture.
2. **Aucune sérialisation par ressource** côté client : deux mutations
   rapprochées sur le même événement s'interleavent librement — la seconde
   relit le master *avant* que la première ait fini d'écrire, puis écrase le
   résultat de la première.

**Scénario concret mono-appareil** : drag-drop d'un événement (update
datesOnly — fetch, shift, PUT) puis ouverture immédiate de l'édition titre
(fetch, patch, PUT). Si le fetch du second intervient avant le PUT du
premier — réseau lent, appareil lent — le déplacement horaire est
**silencieusement annulé** par l'écriture du titre. Variantes : edit + edit
rapprochés, edit + réponse à invitation, edit + move inter-calendriers (le
move enchaîne PUT+DELETE sur deux ressources — interleavable avec un edit).
Multi-appareils/web en parallèle : même classe de perte, amplifiée.

**Cross-check PRs ouvertes** : #456 introduit `enqueueForResource`
(chaînage par clé compte+href) mais ne l'applique **qu'aux suppressions
différées** (`deletionCommit.ts`) — les creates/edits restent non sérialisés
et sans precondition même si #456 merge. #449 (timezone) ne change rien au
problème (même pattern RMW). Le finding vaut dans tous les scénarios.

**Correctifs candidats** (complémentaires) :
- sérialiser les mutations par ressource (généraliser le pattern
  `enqueueForResource` de #456 aux creates/edits) — effort M, upstreamable ;
- ajouter `If-Match` sur l'etag lu lors du fetch (les REPORTs demandent déjà
  `getetag`) — transforme la perte silencieuse en 412 visible, ce qui reste
  un échec mais non destructeur ; les deux ensemble = correct par
  construction. Effort S-M.

## F7 — CONFIRMÉ 🟨 : gap de durabilité creates/edits au kill en vol

**Mécanisme** : la protection `pendingWrites` est purement en mémoire — elle
ne survit pas à un kill applicatif. Scénario : write optimiste local appliqué
→ PUT en vol → app tuée/avant-plan suspendu puis tuée avant la fin du
roundtrip. Au redémarrage, si le PUT n'a jamais atteint le serveur :
- pour un **create** : la row locale n'existe pas côté serveur — la prochaine
  sync avec `deleteMissing` la supprime silencieusement (l'événement créé
  disparaît sans trace) ;
- pour un **edit** : la prochaine sync écrase la version locale par la
  version serveur — la modification disparaît silencieusement.

**Nuances** : le hors-ligne pur échoue visiblement (rollback + alerte) — la
fenêtre est le kill/suspension en vol réseau, ou la perte de réseau pendant
le roundtrip. Fenêtre étroite mais réelle, et l'impact est la perte d'une
donnée utilisateur sans aucun signal.

**Cross-check** : #456 journalise et rejoue les **suppressions**
uniquement — creates/edits non couverts. Le finding vaut dans tous les
scénarios de merge.

**Correctif candidat** : étendre le journaling de #456 aux creates/edits
(outbox pattern) — effort M-L, dépend de la décision mainteneurs sur #456 ;
au minimum documenter la limite. Alternative intermédiaire : ne pas
supprimer au sync les rows locales jamais confirmées serveur (marqueur
persistant « dirty ») — effort M.

## F8 — CONFIRMÉ 🟨 (basse) : lane displacement — le job déplacé résout comme un succès sans s'exécuter

**Mécanisme** (`sync.ts:592-593`) : quand un job pending est déplacé par un
plus récent, `lane.pending?.resolve()` le résout **sans l'exécuter** — ses
appelants voient un succès alors que la fenêtre demandée n'a jamais été
synchronisée. De plus la clé de dédup inclut `deleteMissing` et les
fenêtres : un job foreground (`deleteMissing=true`) peut être déplacé par un
job widget (`deleteMissing=false`) dont la sémantique de réconciliation est
plus faible — la réconciliation prévue ne court pas.

**Atténuation** : dans tous les chemins identifiés le déclencheur se répète
(le scroll re-tire l'effet `useCalendarData`, le widget est périodique) —
consistance à terme préservée, sévérité pratique basse. Mais la sémantique
de résolution est un mensonge pour tout futur appelant qui compterait sur la
complétion réelle (ex. un « sync then act »).

**Correctif candidat** : chaîner le job déplacé sur la complétion du job
remplaçant plutôt que le résoudre immédiatement — effort XS-S, upstreamable.

## F9 — RÉFUTÉ : kill au milieu du multiget (delta sync)

Le sync-token n'est poussé que dans le même `db.batch` atomique que les rows
d'événements (`syncCalendarDelta`, `pushSyncTokenOp`) ; un multiget partiel
(`returnedHrefs < changed`) jette **avant** toute écriture — le token
n'avance jamais sans les données correspondantes. Kill en vol réseau : rien
d'écrit, token inchangé, reprise propre au prochain cycle. Correct par
construction.
