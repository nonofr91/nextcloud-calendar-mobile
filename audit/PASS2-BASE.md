# Seconde passe d'audit — base d'intégration et protocole

## Pourquoi une base d'intégration

La passe 1 a laissé 16 PRs upstream ouvertes non mergées. Prober `main` seul
produirait des faux positifs dans les zones déjà corrigées par ces PRs. La
base de probe de la passe 2 est donc la branche d'intégration
`audit/integration-pass2` (worktree dédié `../nc-cal-audit-pass2`) =
upstream/main (`ecad307f`, 1.12.2) + les 16 PRs audit mergées en ordre
numérique. **Artefact de probe uniquement — jamais de PR upstream depuis
cette branche** ; les correctifs trouvés sont branchés depuis upstream/main
selon la discipline passe 1.

## PRs mergées (16)

#461 #462 #463 #464 #466 #467 #468 #469 #470 #471 #472 #473 #474 #481 #482 #485
— simulation dry-run préalable via `git merge-tree --write-tree` (méthode du
script `scripts/conflict-probe.sh` récupéré de `demo/upstream-prs`) :
13/16 clean séquentiellement, 4 blocages tous localisés.

## Conflits résolus (résolutions sémantiques, pas mécaniques)

1. **#470 × #469 dans caldav.ts** — imports cumulatifs ; dans
   `fetchSubscribed` : headers conditionnels du cache (#470) **et**
   `maxBodyBytes` (#469) s'appliquent simultanément — les deux features
   coexistent sans interaction.
2. **#473 × cumul dans caldav.ts** — imports cumulatifs (logger + cache +
   ResponseTooLargeError).
3. **#481 × #468/#469/#470 dans caldav.ts** — le conflit central. #481
   réécrit le parsing XML sur fast-xml-parser en partant de main, donc avec
   la sémantique comp-set de main (métadonnées absentes = supporté). #468
   avait changé cette sémantique (absent = **inconnu**, `undefined`, pour ne
   jamais transformer un REPORT VTODO rejeté en échec bloquant). Résolution :
   logique de décision de #468 portée sur l'extraction structurelle de #481
   (`compNames` — `'comp'` est dans `ARRAY_TAGS` du parseur, donc toujours un
   tableau quand présent, `undefined` quand absent — la distinction est
   exacte). `supportsEvents`/`supportsTasks` = `undefined` si métadonnées
   absentes, dans les deux cas.
4. **#482 × #485 dans sync.ts** — synergie prévue par l'audit : la
   sérialisation canonique (#485) absorbe les diffs d'ordre par construction,
   l'instrumentation (#482) est recâblée pour mesurer les **réécritures
   évitées** (comparaison canonique égale + bytes différents = exactement la
   classe fantôme). Un test adapté en conséquence
   (`phantomAttendeeDiff.test.ts` — adaptation documentée comme propre à la
   branche d'intégration).

Réparations mécaniques : doublon d'import `TlsTrust` dans
`__tests__/api/caldav.test.ts` (artefact de merge textuel) ; `yarn.lock`
régénéré par `yarn install` (les merges textuels de lockfile ne sont jamais
fiables).

## Validation de la base

- `tsc --noEmit` : clean
- jest : **1651/1651 tests, 150/150 suites**

## PRs exclues et cross-check obligatoire

Décision utilisateur : ne pas merger les PRs feature/UX. Trois d'entre elles
réécrivent des zones probées par la passe 2 — **tout finding touchant leurs
fichiers doit être re-vérifié contre leur diff avant documentation** :

- **#451 (perf-syncdiff)** : `src/database/sync.ts` — réécrit la
  réconciliation full-sync (diff-based). Concerne l'axe concurrence.
- **#456 (deletion-durability)** : `eventWrites.ts`, `pendingWrites.ts`,
  `pendingDeletions.ts` (nouveau), `writeQueue.ts` (nouveau),
  `useMutateEvent.ts`, `deletionCommit.ts` (nouveau), migrations/schema —
  journalise les suppressions avec replay. Concerne l'axe écritures/cycle de
  vie : la sémantique d'échec des suppressions y est **déjà** transformée.
- **#449 (event-timezone)** : `ics.ts`, `caldav-parse.ts`, `vtimezone.ts`
  (nouveau), `eventWrites.ts`, `useMutateEvent.ts`, schema/migrations,
  `timezone.ts` — timezone par event. Concerne l'axe correctness calendrier.

Méta-finding indépendant de la base : **#449, #456 et #468 bumpent toutes le
schema WatermelonDB vers v16** — collision de version garantie quel que soit
l'ordre de merge upstream ; la seconde et troisième mergées devront être
renumérotées. À signaler aux mainteneurs (item à part dans le plan).

## Axes de la passe 2 (rappel)

Prioritaires : 1) cycle de vie des données, 2) concurrence & races,
3) correctness calendrier, 4) cycle de vie auth.
Secondaires : 5) surface QR login, 6) retry storms/batterie, 7) alarmes
reboot/timezone, 8) migrations v1→v16, 9) a11y/i18n.

Findings dans `audit/findings/P2-<theme>.md`, items numérotés 23+ dans
`ACTION_PLAN.md`. Avancement consigné ici même.

## Journal d'avancement

- 2026-12-04 : base d'intégration construite et validée (ci-dessus).
