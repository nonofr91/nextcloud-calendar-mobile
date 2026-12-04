# E4 — Complexité algorithmique & chemins chauds

## Positif

- Expansion récurrence bornée : MAX_OCCURRENCES=1000, MAX_ITERATIONS=50k,
  break sur date non-finie, yields périodiques vers l'UI (EXPANSION_CHECKPOINT),
  prefilter par durée — résistant aux RRULE hostiles (FREQ=MINUTELY sur 20 ans).
- buildAgendaSections en arithmétique native (optimisé, mesuré ×15-30).
- Parsing ICS async générateur avec yields — le thread JS respire.
- `collectByHref` chunké à 200.

## Findings

### E4-1 — foldLine ICS O(n) mais corrompt UTF-8 (voir S3-1 — haute, intégrité)

Doublon volontaire : c'est aussi un bug de correctness algorithmique majeur.

### E4-2 — stableSubscriptionUid hash FNV sur chaque événement de flux (basse)

`caldav.ts:336-350` — hash recalculé à chaque parse de chaque occurrence de
subscription — O(n·m) mais petites constantes ; acceptable. Noter que le hash
**change si le titre change** (summary dans le seed) : un événement de
subscription renommé apparaît comme nouveau+supprimé — logique de diff local,
pas de fuite réseau. Info.

### E4-3 — Recherche : re-indexation complète par émission (voir E1-1)

### E4-4 — eventUnchanged compare 24 champs sérialisés à chaque sync (info)

`JSON.stringify(attendees)` recalculé pour chaque événement à chaque diff —
O(n) par sync, petit. La comparaison attendees est sensible à l'ordre des clés
de sérialisation : deux écritures sémantiquement identiques mais ordonnées
différemment (extraParams object) produisent un diff fantôme → réécriture.
Borne basse mais existe — normaliser la sérialisation (clés triées) si du
churn est observé.
