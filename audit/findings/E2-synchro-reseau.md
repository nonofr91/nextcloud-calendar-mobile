# E2 — Efficacité synchro & réseau CalDAV

## Positif

- Architecture delta-sync avec sync-tokens + fallback full diff-based (PR #44) —
  les resyncs inchangées n'écrivent rien.
- Lanes de coalescing `visibleSyncLanes` : une lane par compte, pending fusionné,
  dédup par clé de requête complète.
- Throttle delta 10 s par calendrier ; concurrence bornée (3) ; multiget batché
  par 50 ×3 fenêtres glissantes.
- Guard anti-corruption : si multiget ne retourne pas tout, pas d'écriture.
- Protection des écritures locales pending partout (pendingKeys).
- Réseau hors des writers watermelon (pas de blocage de la file par le réseau).

## Findings

### E2-1 — Subscriptions re-téléchargées INTÉGRALEMENT à chaque synchro (haute efficacité, confirmé)

`sync.ts:365` — `rangeOnly` inclut toutes les subscriptions → full fetch du flux
ICS à chaque synchro de plage visible. `caldav.ts:365` ne pose **ni
If-Modified-Since ni If-None-Match** : un flux de 500 Ko (jours fériés,
calendrier d'équipe externe) est re-téléchargé et re-parsé en entier plusieurs
fois par session de scroll. Coût : data mobile, batterie, CPU parse, mémoire.
Correctif : cache conditionnel (stocker ETag/Last-Modified du flux + corps
parsé mis en cache si 304) — la plupart des serveurs ICS les supportent ;
fallback re-fetch simple sinon.

### E2-2 — Aucune limite de taille sur les réponses de synchro (moyenne, confirmé)

Multiget batché à 50 objets mais un objet peut être énorme (description géante,
attachments inline base64 dans l'ICS) — `maxBodyBytes` absent de tous les appels
davFetch/sync. Un serveur malveillant ou un objet pathologique → OOM.
Correctif : maxBodyBytes généreux mais borné (ex. 20 Mo par requête multiget,
paramétrable) — déjà supporté par trustedFetch, juste à passer.

### E2-3 — strayUids non chunké dans syncEvents (basse-moyenne, confirmé)

`sync.ts:290` — `Q.where('uid', Q.oneOf(strayUids))` : si > ~999 strays (gros
calendrier importé ou resync massive), la variable-limit SQLite est dépassée
→ erreur de synchro. `collectByHref` est chunké à 200 ailleurs — appliquer le
même pattern ici.

### E2-4 — fetchEvents systématique VEVENT+VTODO même pour les calendriers ne supportant qu'un type (basse, confirmé)

`fetchEvents` lance les deux REPORTs en parallèle pour tout calendrier non
subscribed — les calendriers purs VEVENT (majorité) paient un REPORT VTODO
inutile (403 vide la plupart du temps, mais une requête auth complète par
calendrier par plage). `supported-calendar-component-set` est déjà fetché —
filtrer le VTODO REPORT quand le calendrier ne le supporte pas (compSet déjà
parsé pour supportsEvents).

### E2-5 — Watchdog timeout sans cancellation (basse — voir S2-5)

La requête native continue après timeout watchdog — coût réseau/batterie résiduel.
