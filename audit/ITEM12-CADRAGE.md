# Cadrage — Item 12 : parsing XML regex-fragile (E2/S3)

## État des lieux (mesuré le 2026-12-04)

- **58 sites** de parsing regex dans `src/services/nextcloud/caldav.ts` seul
- **32 tags hardcodés** avec préfixes `d:` / `cal:` / `cs:`
- **Aucune dépendance** de parsing XML — RN n'a pas de DOM natif

## Le problème exact

Les préfixes de namespace XML sont **arbitraires** : `<x:response xmlns:x="DAV:">`
est strictement équivalent à `<d:response xmlns:d="DAV:">`. Les regex actuelles
ne matchent que la forme `<d:...>`. Pire : un serveur peut utiliser le namespace
par défaut `<response xmlns="DAV:">` — **aucun** préfixe, zéro match.

En pratique SabreDAV (Nextcloud) émet toujours `d:`, donc le cas nominal
fonctionne. Mais l'app cible le CalDAV générique :
- serveurs avec préfixes différents (certains Baïkal, certaines versions Radicale)
- variations de casse (`<D:response>` — légal en XML, non matché)
- le matching `([^<]+)` sur les contenus casse dès qu'un CDATA ou une entité
  apparait dans un href

Impact en cas de non-match : **silencieux** — listes vides, pas d'erreur.
Le pire mode de défaillance pour une synchro.

## Options évaluées

### A. fast-xml-parser (recommandé)
- 5.x, zéro dépendance, pure JS, RN-compatible, très maintenu
- `ignoreNameSpace: true` résout le problème de préfixes par construction
- API déclarative — le parsing devient testable unitairement
- coût : +100 Ko bundle environ, réécriture des 58 sites

### B. sax (parser événementiel)
- plus léger mais API bas niveau — chaque site garde sa logique d'état,
  peu de gain en lisibilité

### C. regex namespace-agnostiques (statu quo amélioré)
- `<(?:[a-zA-Z0-9]+:)?response>` — corrige le préfixe mais garde la fragilité
  structurelle (imbrication, entités, CDATA). **Ne pas faire.**

## Plan de migration proposé (fast-xml-parser)

1. **Étape 1 — parseur central** : un `parseMultistatus(xml)` unique qui produit
   une structure `{ responses: [{ href, propstats, status }] }` — c'est la forme
   de 90% des réponses DAV. ~150 lignes + tests sur fixtures réelles capturées.
2. **Étape 2 — migration par chemin** : sync-collection d'abord (le plus critique),
   puis propfind discovery, puis calendar-multiget, puis report. Chaque chemin =
   un commit indépendant avec ses tests fixtures.
3. **Étape 3 — fixtures hostiles** : réponses avec préfixes renommés, namespace
   par défaut, CDATA dans href, entités XML — prouver que l'ancien code cassait
   et que le nouveau tient.

## Risques et points d'attention

- **Régression silencieuse** : le parsing est au cœur de toute la synchro —
  la migration doit être couverte par les fixtures AVANT chaque bascule,
  pas après. Les tests existants (multistatus mockés côté réseau) ne suffisent
  pas : ils bypassent le parsing.
- **Effort réel** : M-L confirmé — 58 sites mais beaucoup partagent la forme
  multistatus ; estimation affinée après l'étape 1.
- **Interop** : vérifier que fast-xml-parser préserve la casse et les valeurs
  entités-décodées exactement comme le code actuel les attend (comparaisons
  de href, de statuts 404).

## Décision attendue

Aucune décision mainteneur requise pour l'étape 1 (pure addition, non utilisée) —
elle peut être PRée indépendamment. La bascule des chemins (étape 2) mérite
un heads-up mainteneurs car elle touche au cœur de la synchro : à coordonner
après le triage des PRs #461-#474 pour éviter les conflits de merge.
