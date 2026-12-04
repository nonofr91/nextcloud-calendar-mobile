# E3 — Fuites mémoire & lifecycle

## Positif (vérifié par échantillonnage représentatif)

- `useWidgetSync` : cleanup complet (2 observers + interval + AppState listener).
- Listeners AppState uniformément souscrits avec `.remove()` en cleanup.
- Séparation des effets documentée (permission re-prompt évité — commentaire
  pertinent dans useWidgetSync).
- `useEventsForRange` : unsubscribe systématique.
- Pattern zustand : stores sans persistance de listeners orphelins.

## Findings

### E3-1 — Watchdog trustedFetch sans annulation native (basse — consolidé avec S2-5/E2-5)

Le `Promise.race` timeout ne tue pas la requête native : callbacks natifs
orphelins possibles, mutation d'état après unmount dans les composants qui
attendent la promesse (risque faible RN moderne — warning historique).

### E3-2 — Pas d'AbortController dans les fetchs de composants (info)

Ex. `useAvatar`, `useContactAvatar` : fetch lancé en effet sans annulation au
unmount — le setState post-unmount est ignoré silencieusement par React 18+,
donc pas de fuite fonctionnelle, mais le téléchargement continue (octets
gaspillés). Recommandation générique : annuler via flag local déjà présent
(vérifier) ou AbortController quand dispo.
