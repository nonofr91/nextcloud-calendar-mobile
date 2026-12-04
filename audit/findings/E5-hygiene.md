# E5 — Hygiène codebase & bundle

## Mesures

- **Duplication : 0,67 %** (jscpd, seuil 12 lignes) — excellent. Seul clone
  notable : écrans event new/edit (59 lignes × 2) — factorisation possible
  mais non urgente.
- **Circularité : 1 cycle** — `searchModel.ts ↔ searchSyntax.ts` (madge) —
  à casser par extraction du type partagé.
- **console.log hors __DEV__ : 3** occurrences seulement ; TODO/FIXME : 9.
- TypeScript `strict: true` — bien.

## Findings

### E5-1 — Aucune config ESLint (moyenne — process)

Pas de `.eslintrc` ni `eslint.config.*` : aucune règle hooks (deps exhaustives),
aucune détection automatique des patterns dégradés. Le projet repose sur tsc +
discipline. Recommandation : eslint minimal — `react-hooks/rules-of-hooks` +
`react-hooks/exhaustive-deps` au moins en warn, éventuellement
`@typescript-eslint/no-floating-promises` (plusieurs `void` manuels le suggèrent).

### E5-2 — tsdav mort (voir S5-1) + deps expo à auditer (basse)

### E5-3 — Modules natifs custom à documenter (info)

5 modules natifs maison (tls-trust, live-updates, app-group-storage,
ics-share, zxing-scanner) — surface de maintenance native. tls-trust est le
seul à enjeu sécurité fort ; les autres sont des intégrations plateforme
classiques.
