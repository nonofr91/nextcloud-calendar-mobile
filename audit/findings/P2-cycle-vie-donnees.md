# P2 — Cycle de vie des données (passe 2, axe 1)

Sondes exécutées sur la base d'intégration `audit/integration-pass2`
(upstream/main + 16 PRs audit). Références fichier:ligne valides dans cette
base.

## F1 — CONFIRMÉ 🟥 : accumulation non bornée de rows zombies `_status='deleted'`

**Mécanisme** : WatermelonDB distingue deux suppressions —
`prepareMarkAsDeleted` génère `UPDATE <table> SET _status='deleted'` (la row
**reste physiquement** dans SQLite — vérifié dans
`node_modules/@nozbe/watermelondb/adapters/sqlite/encodeBatch/index.js:105`)
alors que `destroyPermanently` génère le `DELETE FROM` réel. La purge des rows
marquées n'existe que dans le protocole `synchronize()` (via
`getDeletedRecords`), **que l'app n'utilise pas**.

L'app utilise `prepareMarkAsDeleted` dans 10 chemins et
`destroyPermanently` uniquement dans `ClearDatabaseForAccount` :

- `sync.ts:307,316,410,435,658,698,704` — réconciliation full-range,
  delta sync (déletions serveur, doublons, objets disparus)
- `eventWrites.ts:163` (`removeWhere`), `:187` (`restoreSeries`)
- **amplification** : le chemin full-sync de `syncCalendarDelta`
  (`sync.ts:655-659`) zombifie **toute la fenêtre ±18 mois** puis recrée —
  chaque reset d'horizon (`needsHorizonReset`, seuil 6 mois de dérive) ou
  token invalide produit une fenêtre entière de zombies par calendrier, sans
  aucune action utilisateur. Un edit de série récurrente zombifie chaque
  occurrence réécrite.

**Impact** : croissance disque silencieuse et monotone proportionnelle à
l'activité (syncs + edits), index qui gonflent, aucun signal visible — les
zombies sont filtrés des queries (`_status != 'deleted'` automatique) donc
pas de bug fonctionnel direct. Pas de borne : un utilisateur actif sur
plusieurs années accumule des multiples de sa base utile.

**Cross-check PRs ouvertes** : ni #451 (syncdiff — 0 occurrence de
`destroyPermanently`) ni #456 (deletion-durability — 7×
`prepareMarkAsDeleted`, 0 `destroyPermanently`) ne corrigent ce mécanisme.
Le finding est valide dans tous les scénarios de merge.

**Correctif candidat** : remplacer `prepareMarkAsDeleted` par une
suppression permanente dans tous les chemins non-sync-protocol (le protocole
WatermelonDB sync n'étant pas utilisé, `markAsDeleted` n'a aucune
justification), ou purge périodique `DELETE FROM events WHERE
_status='deleted'` en migration/startup. Effort S, upstreamable.

## F2 — CONFIRMÉ 🟨 : cascade deleteAccount incomplète hors-DB

`useDeleteAccount` (`src/features/account/hooks/useMutateAccount.ts:62-72`)
nettoie correctement : tables events/calendars (`destroyPermanently` ✓),
SecureStore, pins TLS + consentement cleartext si hôte inutilisé, cache
contacts (`clearCachedContacts`), avatar. **Non couverts** :

1. **Cache fichiers des feeds de subscription**
   (`subscriptionFeedCache.ts` — `${cacheDirectory}sub-feeds/*.json`). Depuis
   #470 les feeds authentifiés sont clés `${accountId}\n${url}` — du contenu
   privé du compte supprimé persiste sur disque jusqu'à éviction OS. Rien ne
   purge ces fichiers à la suppression du compte. Sévérité modérée :
   répertoire cache OS-évictable, mais la privacy attendue d'une suppression
   de compte est « ne rien laisser ».
2. **Snapshots widget** (`widgetStore.ts` — MMKV
   `group.com.soluce.nextcloud-calendar`, clés `widget.agenda.v1`,
   `widget.month.v1`, `widget.live.v1`) — non keyed-by-account : le widget
   continue d'**afficher** les événements du compte supprimé jusqu'au
   prochain rebuild opportuniste. Résidu d'affichage privacy.
3. **Notifications déjà planifiées** (`scheduleAlerts.ts`) — les alertes
   planifiées pour les événements du compte supprimé **se déclenchent** tant
   qu'aucun reschedule n'est déclenché (le fingerprint ne change que sur
   mutation/sync). Aucun cancel à la suppression.

**Correctif candidat** : dans `useDeleteAccount`, purger les fichiers de
cache feed du compte (scan du répertoire ou index des clés), invalider les
snapshots widget (rewrite sans le compte), et déclencher
`scheduleEventAlerts` (qui recalculera sans les rows détruites). Effort S.

## F3 — RÉFUTÉ : copies cache de l'import ICS

`icsImport.ts:92-98` — la copie cache est supprimée en `finally` après
lecture. Seul un kill applicatif entre copie et finally laisse un orphelin,
dans le répertoire cache OS-évictable. Hygiène correcte, pas de finding.

## F4 — INFO : rows hors-fenêtre en trailing edge

La full-sync (`syncCalendarDelta`, `sync.ts:657`) ne supprime que les rows
chevauchant la fenêtre courante ; les rows glissant hors de l'horizon ±18
mois (bord arrière) ne sont ni rafraîchies ni supprimées. Auto-guérison
partielle : scroller en arrière déclenche `syncVisibleRange` sur cette
plage (`deleteMissing`), et les suppressions serveur propagées par delta
sync-collection sont par href, indépendantes de la fenêtre. Résidu : rows
d'événements passés jamais rescrollés restent indéfiniment — contributeur
minoritaire à la croissance, à évaluer avec F1 (le correctif de purge peut
les couvrir).

## F5 — RÉFUTÉ : ordre des opérations de suppression de compte

`ClearDatabaseForAccount` puis `deleteAccount` : un crash entre les deux
laisse un compte sans données locales — auto-guérison à la prochaine sync
(full range). L'ordre inverse serait pire (compte supprimé, données orphelines
irrécupérables). Comportement correct par construction.
