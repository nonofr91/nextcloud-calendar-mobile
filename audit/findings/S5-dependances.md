# S5 — Sécurité des dépendances

## Méthode

osv-scanner sur `yarn.lock` : 118 instances de vulns sur 21 packages —
**mais analyse de reachability indispensable** : une RN app n'embarque dans le
bundle que les deps runtime importées par `src/`.

## Analyse de reachability (vérifiée par `yarn why -R`)

| Package vulnérable | Chaîne | Runtime app ? |
|---|---|---|
| @xmldom/xmldom (13+ CVEs dont ReDoS, injections) | expo config-plugins/plist — prebuild iOS | **NON — build only** |
| node-forge (RSA forgery, padding) | @expo/cli code-signing | **NON — build only** |
| handlebars, js-yaml, minimatch, glob, brace-expansion, compression, basic-ftp, image-size, cross-spawn, decode-uri-component | toolchain Metro/Expo/test | **NON — build only** |
| nanoid 3.3.17 | postcss toolchain | NON (3.3.20 patché ailleurs) |
| @babel/runtime 7.26.0 (ReDoS) | babel transform | transitoire — majoritairement build, mais runtime helpers possibles dans le bundle : à bumper |
| ip-address | expo cli network utils | NON — build only |

**Conclusion : aucune CVE exploitable dans le bundle runtime identifiée.**
Le risque réel est supply-chain côté poste de dev/CI (parsing de plists, YAML
de config) — faible mais non nul ; les bumps transitifs Expo les résorberont.

## Findings

### S5-1 — tsdav : dépendance runtime déclarée mais jamais importée (moyenne — hygiène/surface)

`package.json` déclare `tsdav ^2.5.1` — **aucun import** dans `src/` (le client
CalDAV est réécrit en propre dans `services/nextcloud/caldav.ts`). tsdav tire
des deps XML/crypto qui gonflent le bundle et la surface d'audit.
Correctif : `yarn remove tsdav` (vérifier avant qu'aucun chemin dynamique ne
l'utilise — depcheck le confirme).

### S5-2 — Deps runtime probablement mortes (basse, confirmé depcheck)

`expo-blob`, `expo-bottom-tabs`, `expo-web-browser`, `@morrowdigital/watermelondb-expo-plugin`,
`expo-dev-client` flaggées unused par depcheck (attention faux positifs expo :
certains modules sont des plugins natifs sans import JS — vérifier app.config.ts
avant retrait). Chaque module expo inutilisé = code natif compilé embarqué.

### S5-3 — Packages utilisés mais non déclarés (basse — hygiène)

`expo-glass-effect` (3 usages), `@expo/ui` (2), `expo-symbols`, `rxjs`,
`sf-symbols-typescript` remontés par depcheck comme manquants — résolution
actuelle par hoisting monorepo expo (marche par chance). Correctif : déclarer
explicitement.

### S5-4 — Patches patch-package (info — positif)

`patches/` : 6 patches maintenus (watermelondb, infinite-pager, widget,
expo-modules-jsi, @expo/ui, watermelondb-expo-plugin) + patch yarn ical.js
(correction du bug BYWEEKNO upstream — **fix de correctness récurrence**,
bien documenté). Risque : patches à réappliquer à chaque bump — processus déjà
en place. Le patch ical.js est une correction en attendant upstream — suivre
le merge upstream pour le retirer.

### S5-5 — Pas de lockfile pinning policy visible pour les deps directes (info)

Versions expo pinnées `~`, autres en `^` — normal pour l'écosystème ; le vrai
garde-fou est le yarn.lock commité (présent). Recommandation CI : `yarn install
--frozen-lockfile` (vérifier la CI).
