# Nextcloud Calendar Mobile — règles agent

## Design-first Penpot — obligatoire pour toute feature avec UI

Le fichier Penpot « Nextcloud Calendar Mobile » est le design system de
référence (workflow fork-only — voir `penpot/README.md`).

**Ordre imposé : design d'abord, code ensuite.**

1. Avant d'écrire du code UI : maquetter l'écran dans Penpot en réutilisant
   les composants/variantes existants (`Button`, `Item`, `Chip`, `TabBar`…) ;
   nommer les boards `Screen / <route>` ; ne créer un composant que pour un
   pattern réellement réutilisable.
2. Ne jamais inventer de valeur visuelle — utiliser/créer des tokens
   (`colors.*`, `core`, `palette.calendar`). Si un token change, réexporter
   `penpot/tokens.json` dans la même branche.
3. Câbler le parcours : flow nommé + interactions (règles API dans le skill
   `penpot-design-system`).
4. Coder en consommant `src/theme.ts` — jamais de couleur/spacing/fontSize en
   dur qui existe en token. `pluginData rn-component` sur les composants
   indique l'équivalent RN à utiliser.
5. `just theme-parity` doit rester vert (CI fork l'exige).

## Fork → upstream

- Les **features avec UI se développent sur le fork** (`nonofr91`), branche
  depuis `dev`. Les artefacts Penpot (`penpot/`, tokens.json) restent
  côté fork — le CI Penpot ne tourne que là.
- Commits Penpot dédiés (`chore(penpot): …`) séparés des commits de code, pour
  permettre un cherry-pick code-only vers upstream.
- Jamais de PR upstream contenant `penpot/` (adoption non décidée upstream).
- `fix/` bug fixes : directement upstream, sans Penpot sauf si la valeur
  touchée est un token.

## Détails

- `penpot/README.md` : contrat tokens ↔ code, procédure de synchro release.
- `.devin/skills/nextcloud-calendar-rules` : mode opératoire projet
  (arbitrage features, workflow Discussions→Issues→PRs).

## Contribution upstream — règles héritées

Règles applicables à toute PR vers `SoluceTechnologies/nextcloud-calendar-mobile`
(fusionnées depuis l'ancien AGENTS.md local, sept. 2026).

### Workflow Discussions → Issues → PRs

- **Jamais d'issue directe** pour une feature : toute feature démarre dans une
  Discussion epic (#250–#258, guide #257) et attend la validation des mainteneurs
  (priorité/scope) avant création d'issue.
- L'issue créée est liée dans la PR avec l'epic de Discussion ; l'epic est mis à
  jour après merge.
- Mainteneurs : `RambokDev` (Charles GTE) et `KillianLarcher`. Discussions pour
  process/priorités, Issues pour le travail validé, email pour l'urgent/privé.
- NB : le `.github/CONTRIBUTING.md` hérité d'upstream invite encore à ouvrir
  des issues de features directement — il est obsolète sur ce point, le
  workflow Discussions ci-dessus prime.

### Pas de feature sans documentation

Toute PR de feature user-facing inclut : aide in-app si applicable,
`USER_GUIDE.md`/`docs/` à jour — ces fichiers n'existent pas encore, les créer
le cas échéant — strings i18n dans `src/locales/en.json`
(anglais d'abord, aucune chaîne en dur), captures si UI.

### Conventions CalDAV / ICS

- Parsing : `src/utils/caldav-parse.ts` ; génération : `src/utils/ics.ts`.
- Propriétés standard RFC 5545/7986 uniquement ; vérifier le round-trip
  Nextcloud avant d'ajouter une propriété ; nouvelles propriétés via le chemin
  `extraLines` de `ics.ts` ; VCALENDAR avec `PRODID`, `VERSION:2.0`,
  `CALSCALE:GREGORIAN` ; UTC ou `TZID` explicite + `VTIMEZONE`.

### Conventions vues / UI

- Type `ViewMode` dans `src/types/index.ts`, constantes de vue (`VIEW_MODES`,
  `CAL_MODES`) dans `src/features/calendar/constants.ts` ; `daysPerPage()` et
  `pageDates()` dans `utils/grid.ts` ; nouvelles vues via `InfinitePager` ;
  `useWindowDimensions()` pour la taille écran ; phones verrouillés portrait
  (`useOrientationLock`) sauf multi-fenêtre et tablettes (`shouldLockPortrait`)
  — tout travail landscape passe d'abord par là.

### Vérifications avant PR upstream

- `yarn tsc` et `yarn jest` verts ; test émulateur Android pour tout changement
  UI/geste ; `__tests__/helpers/theme.tsx` pour le rendu sous thème.
- Branche `feat/<nom>` ou `fix/<nom>` ; commits centrés sur le pourquoi.
- PR : lien issue + epic, checklist documentation, test plan.
- Cibler explicitement : `gh pr create --repo SoluceTechnologies/nextcloud-calendar-mobile`.
- Jamais de force-push sans demande explicite.
