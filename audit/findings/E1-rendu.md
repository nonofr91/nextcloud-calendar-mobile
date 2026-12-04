# E1 — Performance de rendu & virtualisation

## Positif (vérifié contre le skill react-native-virtualized-lists)

- `AgendaView` : `keyExtractor` composite via `agendaRowKey` (jour|uid|dtstart),
  `viewabilityConfig` en ref stable, `getItemLayout` présent (pas de
  scrollToIndex aveugle), `React.memo` sur le composant, windowSize 9 raisonnable.
- `useEventsForRange` : dédup d'émissions par snapshots de 28 primitives
  (remplace l'ancien fingerprint JSON — 22-29 ms économisés par émission),
  gestion des collisions de clés dégradée correctement.
- `useCalendarData` : fenêtre de requête re-centrée avec marge 30 j (fin des
  re-souscriptions à chaque mois), commentaires de mesures à l'appui.
- buildAgendaSections déjà réécrit en arithmétique native (×15-30 mesuré).
- Instrumentation perf conservée en __DEV__ (renderLogged/eventsLogged/batchLogged).

## Findings

### E1-1 — useLocalSearch souscrit à TOUTE la table events (moyenne, confirmé)

`useLocalSearch.ts:80` — `useEventsForRange(accountId, MIN_DATE, MAX_DATE)`
avec MIN/MAX = ±8.64e15 : la table entière est chargée + snapshot 28 champs/row
+ index `searchable` reconstruit à chaque émission. Pour un utilisateur à 10k+
événements (années d'historique) : mémoire élevée et re-indexation complète à
chaque sync en arrière-plan pendant que la recherche est ouverte. La recherche
texte n'a besoin que de summary/description/location/attendees — recommandation :
projection sqlite allégée (requête dédiée hors modèle complet) ou limitation
d'horizon avec message « recherche limitée aux N dernières années ».

### E1-2 — Corrections d'ancre scrollToOffset interrompent le momentum (connu — reste du chantier perf)

Documenté dans PLAN.md (Perf C) : les corrections d'ancre de l'agenda coupent
le momentum — non implémenté à date. C'est le principal irritant UX perf restant.
Approche skill : MVCP par clés plutôt que correction manuelle, ou correction
différée post-momentum.

### E1-3 — Widget sync = observers supplémentaires sur les mêmes tables (basse, confirmé)

`useWidgetSync` souscrit deux observers watermelon (agenda + month) en plus de
ceux de l'UI principale + intervalle + appstate — chaque émission d'events
déclenche `syncWidget` (rebuild snapshot MMKV). Double emploi partiel avec
l'observer UI. Acceptable vu la criticité widget, mais un partage de
l'émission principale économiserait un observeWithColumns (coût sqlite émission).

### E1-4 — renderRow/renderItem inline patterns (info)

Quelques `renderItem`/`renderRow` recréés par render dans les petites listes
(MonthDayView) — impact faible vues leur taille ; non prioritaire.
