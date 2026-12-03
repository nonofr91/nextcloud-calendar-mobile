# Plan UX — Nextcloud Calendar mobile

Workflow par batch : design Penpot d'abord (tokens, composants) → branche `fix/<batch>` depuis `dev` → implémentation → tests jest + tsc → validation émulateur avec captures → PR fork → merge squash dans `dev`. Commits `chore(penpot)` séparés des commits code. Vérifier recouvrement avec PRs upstream avant chaque batch.

## État

- [x] Phase 0 — infra Penpot (#38), design Toast, email arbitrage Charles
- [x] Batch A — Toast + undo — mergé (#39, `277c81e9`). Issue #40 traitée sur branche dédiée ci-dessous
- [x] Batch B — Synchro visible — mergé (#43, `774bfc43`). PTR quasi-inatteignable documenté ; drawer tappable = chemin principal
- [x] Batch C — Formulaire événement — **MERGÉ dans fork/dev 2026-11-29 (#46)**, validée émulateur, bug perte de brouillon corrigé + couvert par tests d'écran.
- [x] Batch D — Aller à la date — **MERGÉ 2026-11-30 (#47)**, validée émulateur, captures postées
- [x] Batch E — Découvrabilité gestes — **MERGÉ 2026-11-30 (#48)**, validée émulateur, captures postées. Seuil resize réel = 45min (hitTest), grips honnêtes (jamais sur tasks/readOnly/slices)
- [x] Batch F — États vides & skeletons — MERGÉ (#49) : eventsUncertain, squelettes, ré-ancrage saut agenda
- [x] Batch G — Accessibilité réelle — MERGÉ (#50) : labels/roles/hints événements, 75 content-desc émulateur ; suivi : actions non-gestuelles drag/resize
- [x] Batch H — Réglages synchro + bug report enrichi — **MERGÉ 2026-11-30 (#54, `4a9422bc`)** + correctifs review post-merge (#55+#56+#57) : re-prompt permission, version Android, flash overlay, registration sérialisée convergente (fake scheduler stateful), détection de dérive par options natives `getTaskOptionsAsync` — zéro ré-enregistrement inutile à la migration (race iOS éliminée par construction, vérifié dans la source expo), validée émulateur (persistance cold-start, synchro manuelle end-to-end, copie diagnostics prouvée par popup presse-papier système). Livré : écran Synchronisation (statut + synchro manuelle + auto-refresh foreground silencieux via autoSyncNonce, défaut 30min + fréquence background 15/30/60 ré-enregistrée seulement au changement) ; bug report pré-rempli template upstream + diagnostics privacy-safe ; grille 2×2 anti-troncature. Hors scope : décision système OEM sur timing réel background.
- [x] Batch I — Recherche — **LIVRÉ UPSTREAM** (constaté 2026-11-30, aucun travail fork nécessaire) : recherche texte libre locale+serveur, syntaxe filtres avancée (calendar:/attendee:/date:), récentes par compte avec suppression individuelle + actions accessibilité, 23 clés i18n ×11 locales déjà traduites, perf hydration différée. Validé end-to-end émulateur (résultats sectionnés, ouverture détail, récente persistée). Interprétation « clear recents » retenue : suppression individuelle suffisante (max 5 entrées) — arbitrage utilisateur : clore sans clear-all.
- [x] Batch J — Détail événement — **MERGÉ (#58)** : sheets design system (portée récurrence édit+delete+drag&drop, menu actions Dupliquer+Partager ICS), a11y Sheet partagé corrigée (backdrop accessible=false — profit à toutes les sheets), partage validé end-to-end émulateur. Garde-fous review : partage/duplication masqués pour subscriptions (fuite credentials potentielle), duplication masquée pour tâches. **Suivis** : partage subscription sans credentials mono-événement, duplication task-aware VTODO, timing dismissal share, test expiration cache
- [x] #40 — durabilité des suppressions différées — **branche locale `fix/deletion-durability-journal` (`6f7a4654`)** : journal Watermelon v16 écrit atomiquement avec le retrait local, gardes de synchro séries/occurrences réhydratés avant la première synchro, replay idempotent au démarrage + retour réseau (`replay_after` pour ne pas commiter pendant la fenêtre d'undo), restauration undo + purge journal dans le même batch, 404 traité comme succès, EXDATE replay idempotent. Validation : typecheck vert, **161 suites / 1642 tests** verts, tests ciblés atomicité/retry/404/undo. Validation émulateur réussie sur AVD `nc-cal-api36-second` + Nextcloud Docker local, avec le vrai parcours UI : ouverture détail → tap Delete Event → journal visible 1,17 s après le tap → `SIGKILL` à 1,36 s, donc dans la fenêtre undo → tombstone + `pending_deletions` toujours persistés après mort → restart → replay réseau (`DELETE` initial `500`, retry `DELETE` `204`) → purge du journal après drainage de la file Watermelon → ressource serveur `404` et aucune résurrection locale après REPORT. Contre-test undo UI : delete → tap Undo à 2,29 s → journal purgé, événement restauré en row visible, aucun DELETE après réactivation réseau. Le diagnostic initial d'instabilité AVD était environnemental (renderer forcé, port Metro non standard 8082, reverse `8080` perdu après `adb root`, race WorkManager/dev-client) ; validation finale faite avec WiFiPacketStream interne désactivé, Metro standard `8081`, reverse `8080/8081`, SystemJobService temporairement neutralisé. Durcissement produit post-validation : un échec du commit live après expiration undo conserve désormais le tombstone local, la ligne journal et le refcount pending au lieu de restaurer/purger ; retry en mémoire à backoff 15s/30s/1min/2min/5min plafonné, relais persistant au restart, purge uniquement après succès serveur ou 404 ; toast i18n dédié `errorDeleteWillRetry` dans les 11 locales. Correctifs Devin Review PR #60 : ownership live explicite des rows journal pour empêcher tout replay pendant la fenêtre undo/commit, transfert seulement après échec ou purge ; deadlines `replayAfter` échelonnées reschedulées à leur échéance exacte ; hydration des gardes avant sync widget/headless ; cutoff `thisAndFollowing` all-day persistée en `cutoff_date` date-only dans la migration v16 non mergée ; PUT création/réimport sérialisé sur la même writeQueue et supersession explicite des rows journal correspondantes (commit/undo superseded deviennent no-op, sans double release) ; détection EXDATE durcie ligne-par-ligne. Les refus permanents 401/403 restent documentés comme limite writeQueue/dead-letter hors scope. Seconde passe Devin Review : cutoff date-only utilisée uniquement si le master récupéré est réellement date-only (une exception all-day dans une série timed ne tronque plus la veille à minuit) ; un undo dont la restauration locale échoue ne schedule plus jamais la suppression — purge explicite du journal quand possible pour annuler durablement, ownership conservée sinon, erreur utilisateur affichée. Validation durcissement : typecheck vert, tests ciblés live/backoff verts, suite complète **161 suites / 1643 tests**. Correctif complémentaire `a31577c1` : une ligne non échue (`replay_after` futur) au restart rapide expose désormais `nextReplayAt` et le hook schedule un replay à cette échéance au lieu d’attendre un nouveau lifecycle réseau. Troisième passe Devin Review : undo dont la restauration locale échoue — annulation atomique (destruction journal + invalidation `syncToken` dans UN batch Watermelon via `cancelPendingDeletionAndInvalidateSync`) puis recovery `syncCalendarDelta` avec `{ forceFull: true }` (nouvelle option de `syncCalendarDelta`, qui ignore le token même si une synchro incrémentale concurrente vient d’en écrire un nouveau — course fermée) ; garde anti-résurrection relâchée AVANT le déclenchement de la recovery pour ne pas masquer la restauration ; détection all-day limitée au VEVENT master (`masterVeventBlock`, les overrides `RECURRENCE-ID` ne trompent plus la détection) ; message utilisateur dédié `errorUndoFailed` dans les 11 locales. Tests ajoutés : atomicité batch destroy+invalidate, recovery sync forceFull, no-op du commit superseded, invalidation du vieux Undo après réimport, master timed avec override all-day. Quatrième passe (dernier finding 🔍) : la recovery accepte `includeTimestamps` — la fenêtre du fetch full est élargie aux dates exactes des rows perdues, donc même un événement ouvert via Go to Date hors horizon ±18 mois est restauré immédiatement au lieu d’attendre qu’une synchro de plage couvre ses dates. RETOUR EN ARRIÈRE après la review suivante : l’élargissement contigu consomme le plafond d’expansion (1 000 occurrences/série, plus anciennes d’abord) et faisait tombstoner à tort des occurrences sans rapport — retiré. La limitation horizon est documentée comme résidu accepté : probabilité quasi nulle (échec DB de la restauration undo), copie serveur toujours intacte, auto-cicatrisation à la navigation vers la plage. Un correctif complet exigerait une restauration ciblée par href upsert-only, disproportionnée pour ce cas.
- [x] Perf transverse — émissions useEvents cheap (snapshots primitifs au lieu du fingerprint JSON), fenêtre de requête unifiée re-centrée ±120j (fin du glissement mensuel), toast suppression instantané découplé de l'écriture locale + garde anti double-suppression par scope (PR #59 — 4 rounds de review, dont fuite credentials évitée et pending-leak pré-existant corrigé). **Reste** : momentum scroll interrompu par les corrections d'ancre `scrollToOffset` dans `AgendaView` (Perf C, différé — mesuré mais non implémenté) (écritures user vs synchros ; 16,8s et 24s observés)
- [x] Batch K — Toggles rapides calendriers — **MERGÉ (#61)** : rangée de chips sous les pills de vue (dot plein visible / anneau couleur conservée masqué), 1 tap au lieu de 3-4 via drawer, sync bidirectionnelle drawer garantie par le store persisté partagé, ordre serveur `byServerOrder`, réglage opt-out Settings → Calendar (défaut on) + rangée absente si ≤1 calendrier, truncation noms longs (maxWidth 140), a11y selected + labels d'action, i18n 11 locales, suppression code mort CalendarLegend. Validée émulateur end-to-end (10 captures branche docs/quick-toggles-screenshots : instantanéité, sync drawer, truncation « Association d… », dark mode, persistance cold restart, off). **PR upstream jetable #457** (modèle #456) portée manuellement depuis origin/dev — go-to-date exclu (fork-only), 1518/1518 tests upstream verts. Hors scope v1 : presets/modes, ghost événements masqués, réordonnancement, scroll-away.

## Ré-audit upstream 1.12.2 (2026-11-30) — correctif de méthode

L'audit initial a été invalidé : l'émulateur contenait `1.6.2` (`versionCode=10602`) et non l'APK GitHub `1.12.2` (`versionCode=42`) à cause d'une incompatibilité de signature. Ré-audit refait sur AVD propre `nc-cal-api36-audit`. Notes complètes : `/home/bruno/nc-audit-1.12.2/reaudit-notes.md`.

**Confirmé sur la vraie 1.12.2** : chip Agenda tronqué en français ; césure intra-mot « Coiffeu⏎r » ; bouton de connexion masqué par le clavier ; #452 reproduit (widget mois découpe un événement multiday en chips journalières au lieu d'une barre continue). Création/édition/suppression d'événement fonctionnelles ; suppression confirmée par dialog mais sans undo/feedback.

**Non reproduit / à corriger dans le dossier** : message d'erreur login invisible (il est visible au-dessus du bouton une fois le clavier fermé) ; perte de saisie au simple passage en arrière-plan ; #358 toujours non reproduit mais mesure non benchmarkable.

**Candidats batch correctifs upstream-safe** : overflow sélecteur de vue FR, césure intra-mot semaine, login caché par clavier, #452 widget multiday, #29 safe-area Notifications, #28 compte actif Invitations.

## Batch C — DÉCISIONS DESIGN ACTÉES (mockups /tmp/batchc-mockups/, arbitrage utilisateur 2026-11-29)

1. **CTA = Option A** : bouton « Enregistrer » sticky bas de formulaire (pouce-friendly), désactivé grisé tant que titre vide ; coche header SUPPRIMÉE (une seule sortie d'action)
2. **Durée** : chip « 1 h 30 » sous champs début/fin + raccourcis 30m/1h/2h repositionnant la fin
3. **Dialog abandon** : si dirty (comparaison initialValues) — intercepte bouton ‹ ET geste back Android (usePreventRemove / beforeRemove expo-router) ; « Continuer l'édition » primaire, « Quitter sans enregistrer » destructif en second
4. **Erreur serveur** : bannière non-modale haut de formulaire, saisie conservée, réessai possible ; scroll auto vers 1er champ en erreur validation (scrollToField existe)

Implémentation : durée d'abord (pur interne form), puis dirty+dialog, puis CTA (état titre à exposer depuis EventForm vers écrans parents via useImperativeHandle ou callback), puis bannière erreur. Écrans parents : app/event/new.tsx, app/event/edit/[uid].tsx.

## Batch C — scope analysé (EventForm.tsx lu)

1. **Confirmation d'abandon** — absent : `router.back()` (new.tsx:56, edit/[uid].tsx:99) perd la saisie sans avertir. Prévoir dirty-tracking comparant aux `initialValues` + dialog de confirmation (quitter sans enregistrer / continuer l'édition). Attention geste back Android + bouton header.
2. **CTA save** — aujourd'hui simple coche en header (top-right), peu visible, facilement masquée par la pilule Tools dev. Viser CTA primaire proéminent (bas de formulaire ou header renforcé), désactivé tant que titre vide.
3. **Durée** — durée conservée au déplacement du début (l.131-136) mais **jamais affichée** ; ajouter affichage durée calculée + ajustement rapide ?
4. **Erreurs** — inline déjà présentes (titleError/calendarError/endError) ; manque remontée d'erreur submit serveur et scroll vers le champ en erreur (scrollToField existe).

Détails existants : `useImperativeHandle` expose `submit()` — le bouton save vit dans les écrans parents (app/event/new.tsx, app/event/edit/[uid].tsx), pas dans EventForm.


## Investigation perf file Watermelon (2026-11-29) — diagnostic

Contexte : `removeWhere` user a attendu 16,8 s (toast delete retardé) ; `syncCalendars` write de 24 s au scroll arrière rapide. Watermelon sérialise TOUS les writers dans une file unique — pas de priorité.

### État des lieux (lu dans src/database/sync.ts)

**Déjà bon** :
- Réseau HORS des writers (`fetchEvents`/`fetchEventsByHrefs` avant `safeWrite`) — la file n'est pas bloquée par le réseau
- Voie delta : `eventUnchanged(r, remote)` skip les updates inchangés (l.~602) ; matching par href via `collectByHref` chunké (200)
- `safeWrite` avec mesure de durée (30 s) — d'où viennent les warnings lents

**Goulots identifiés** :
1. **Voie full-sync réécrit TOUT** (sync.ts ~546-561) : `prepareMarkAsDeleted` de tous les événements existants dans la plage + recréation de tous les events fetched — sans diff. Chaque full sync = réécriture massive + perte des ids watermelon (invalide tous les observers, re-render total). Déclenchée par : première synchro, `needsHorizonReset` (**scroll lointain = élargissement horizon**), reset token serveur.
2. **Cascade scroll** : expansion de plage × 13 calendriers × possibles full syncs = congestion exponentielle. La coordination `visibleSyncLanes` existe (une lane par clé, pending coalescé) mais à vérifier si l'expansion passe par là.
3. **Fairness** : un seul `db.batch` géant par synchro = une transaction longue pendant laquelle les writes utilisateur attendent. Chunking possible mais tradeoff overhead.

### Plan d'action perf (ordre de valeur)

A. **Diff en full-sync** : réutiliser le matching de la voie delta — comparer par clé, update seulement si `!eventUnchanged`, create seulement les nouveaux, delete seulement les absents. Gain massif sur resyncs répétées. ATTENTION : la voie full matche par href côté delta ; en full la comparaison doit utiliser la même logique de clés (`rowKey`/`eventKey`) + gérer les occurrences dupliquées (claimedKeys).
B. **Vérifier/trouver comment expansion déclenche les synchros** (`expansionHorizon`, `needsHorizonReset`) — coalescer/debouncer les élargissements rapides.
C. **Évaluer chunking des gros batchs** en writers séquentiels plus petits pour laisser passer les écritures utilisateur (mesurer avant/après).
D. Vérifier que `writeEvent` ne réécrit pas de champs dérivés inutiles qui invalident le diff.


### Suspect principal pour les 24 s — ping-pong couleur dans `syncCalendars` (sync.ts ~170-190)

La détection `stale` compare `ev.color` à la couleur du calendrier pour TOUS les événements. Si un événement porte sa propre couleur ICS (COLOR property — ex. anniversaires), ou si le format diffère (casse, #, alpha, undefined), la sync réécrit en couleur calendrier — puis la synchro d'événements suivante les réécrit en couleur ICS → **boucle de réécriture permanente de tous les événements à chaque syncCalendars**. Vérifier : (1) `colorProp`/parse — la couleur event vient-elle de l'ICS ou toujours de `meta.color` (lignes 293/437/516 caldav-parse.ts) ; (2) si `meta.color` peut être undefined → `Q.notEq(undefined)` matche tout. Si confirmé : exclure les événements à couleur propre du backfill couleur, ne backfiller que ceux sans couleur explicite (nécessite un flag ou comparaison à l'ancienne couleur calendrier), et normaliser le format à l'écriture.

Ordre révisé : vérifier ce suspect d'abord (causatif des 24 s observés lors du scroll), puis item A (diff full-sync) du plan initial.


### Findings writeEvent/eventUnchanged (lu)

- `row.color` = couleur calendrier héritée (`ev.color` = meta.color au parse, toujours) ; `row.eventColor` = couleur propre ICS (séparée, bon design)
- Format calendrier = `rawColor.slice(0,7)` SANS lowercase ; couleurs ICS event normalisées lowercase — mais events héritent meta.color verbatim donc formats cohérents en théorie
- `eventUnchanged` compare TOUT y compris color/eventColor — delta skip robuste

### Vérification empirique requise (avant de coder le fix)

Le mécanisme théorique du ping-pong couleur ne tient pas (même source des deux côtés) — la cause des 24 s doit être mesurée, pas devinée. Méthode : `adb root` sur émulateur, pull `/data/data/com.soluce.nextcloudcalendar/databases/*.db` (watermelon sqlite), requêtes :
1. `SELECT calendar_id, color, COUNT(*) FROM events GROUP BY 1,2` vs couleurs des calendars → combien d'events diffèrent de la couleur calendrier
2. Vérifier si syncCalendars rewrite en boucle : timestamps/count des `_changed` dans events après 2 synchros consécutives
3. Mesurer la taille réelle des batchs (compter events total)
Si pas de ping-pong : la cause des 24 s est ailleurs — profilER avec un log du nombre d'ops par batch dans safeWrite (ajouter ops.length au warning lent). C'est la première instrumentation à écrire.


### RÉSULTAT mesure empirique (émulateur, watermelon.db pullée)

- 529 events / 16 calendriers dans les données de test
- **Zéro mismatch couleur** event↔calendrier dans l'état actuel — le ping-pong couleur n'est pas confirmé (meta.color utilisé uniformément). Suspect abandonné.
- Conséquence : les 24 s de `syncCalendars` n'étaient pas du travail sqlite mais très probablement **l'attente dans la file** derrière les writers de synchro en cascade (safeWrite mesure vraisemblablement le temps total incluant l'attente — à vérifier dans le code de safeWrite). 

### Direction confirmée pour l'implémentation

1. **Item A — diff en full-sync** = LE fix principal confirmé (le delete-all+recreate-all est le seul mécanisme capable de produire des writers de plusieurs secondes qui congestione la file)
2. **Instrumentation** : ajouter `ops.length` au warning safeWrite pour mesurer la taille réelle des batchs (à faire en premier, cheap)
3. Vérifier ce que safeWrite mesure (attente file incluse ou non) — si oui, logger les deux durées séparément
4. Priorité des écritures utilisateur : watermelon ne supporte pas les priorités — la vraie solution est de rendre les writers de synchro petits/rapides (item A) + afficher le toast AVANT l'écriture locale (découplage UX/durabilité)


### BREAKTHROUGH mesures instrumentées (2026-11-29 soir) — le vrai goulot n'est pas les écritures

Instrumentation `batchLogged` (ops + ms par db.batch, par chemin de synchro) sur émulateur :

| Scénario | Mesure |
|----------|--------|
| Scroll stress (40 flings) | `syncDelta-incremental: 1 ops in 19073ms` puis `1 ops in 10175ms` |
| Même synchro au repos | `syncDelta-incremental: 1 ops in 585ms` |

**1 seule op sqlite prend 32× plus de temps pendant le scroll qu'au repos.** Ce n'est NI le volume d'ops, NI sqlite — c'est la **congestion du thread JS pendant le scroll** (re-renders continus de l'agenda, requêtes useEventsForRange re-souscrites à chaque changement de plage visible, expansion des occurrences récurrentes en CPU). Tout est retardé : writers, réseau, timers.

Conséquences :
1. PR #44 (diff full-sync) reste correcte mais ne traite PAS le problème ressenti — le reset d'horizon n'arrive que tous les ~6 mois.
2. Le vrai travail perf = le rendu au scroll : profiler `useEventsForRange`, expansion des occurrences, normalizeEvents, construction des sections agenda. Pistes : mémoïsation, debounce de la plage visible, InteractionManager pour différer les synchros pendant le scroll.
3. UX mitigation rapide possible : afficher le toast AVANT l'écriture locale.

## RÉSOLU — perf rendu agenda (PR #45, branche perf/agenda-render-measure)

Mesures instrumentées émulateur (516 events, protocole 20 flings) :
- buildAgendaSections réécrit en arithmétique Date native (dayjs chain = goulot) :
  98,4 ms → 3,3 ms initial ; rebuilds d'extension sous stress 90-121 ms → 3-8 ms (x15-30)
- Le coût était la boucle par JOUR (dayjs format/clone/add), indépendante des events
- 8/8 tests sémantiques inchangés, 1549/1549 suite, validé émulateur
- Instrumentation conservée : renderLogged (AgendaView), eventsLogged (useEvents), batchLogged (sync)

### Reste identifié pour le chantier scroll (prochaines PRs)
1. Re-souscriptions au franchissement de mois visible (2 queries, first emit ~740 ms,
   fingerprint 22-29 ms x2 quand rows>0) — quantifier/debouncer la fenêtre agendaRange
2. Momentum de scroll interrompu par les corrections d'ancre (scrollToOffset) — UX lourde
3. fingerprint useEvents : JSON.stringify 28 champs x rows à chaque émission
4. Piste UX : toast avant écriture locale (découplage feedback/durabilité)

### État des PRs perf
- #44 MERGÉE (diff full-sync, token-reset fix, InteractionManager defer, instrumentation)
- #45 OUVERTE — buildAgendaSections natif (ce chantier)


## Convention PR — objectifs recherchés

Chaque PR (UX ou perf) doit ouvrir avec une section « Objectif recherché » : problème observé en usage réel, conséquence utilisateur, objectif du changement et critère de réussite mesurable — avant le résumé technique. Appliqué rétroactivement aux PR #39/#43/#44/#45/#46 (fork) et #450/#451 (upstream) le 2026-11-29. Pour les batches UX : captures émulateur postées en commentaire de PR pendant la validation, avant merge (branches docs/*-screenshots) — appris à la dure : attendre le chargement complet de l'app (poll uiautomator) avant tout tap, input text adb flaky sur champs RN.

