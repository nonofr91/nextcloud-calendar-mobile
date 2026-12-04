# Plan d'action — audit sécurité & efficacité (décembre 2026)

> **Suivi parallèle — audit CVE/durcissement** : les quick wins sécurité
> (decode-uri-component CVE runtime, avatars non bornés, btoa non-Latin1,
> CertTrustSheet, validation deep link import) et l'issue TLS hardening #490
> sont trackés dans `audit/plan-cve-quickwins.md` — axes **complémentaires**
> aux items 23-34 ci-dessous, sans recouvrement. Décisions mainteneurs
> additionnelles suivies là-bas : #483 (cleartext=item 7), #479 (backup=item 13),
> #490 (TLS), items 10+18.


Consolidation des findings `audit/findings/*.md`. Échelle :
**P0** = corriger sans délai (sécurité ou intégrité données) ·
**P1** = planifier dans les prochains batches ·
**P2** = opportuniste / dette technique ·
**INFO** = décision documentée suffisante.

D = dans le socle `dev` (correctif upstreamisable) · F = fork-only · C = infra/CI.

## P0 — Sécurité & intégrité des données

| # | Finding | Action | Effort | Cible |
|---|---------|--------|--------|-------|
> **État d'avancement (batch sec-1, 2026-12)** — items 1, 2, 3, 4 corrigés :
> - Item 1 (XSS WebView) → PR upstream [#462](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/462) + miroir review fork #62/#63 clean
> - Items 2+3 (foldLine UTF-8 + chirurgie ICS ancrée, escaping CR/params) → PR upstream [#461](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/461)
> - Item 4 (redirections) → PR fork [#64](https://github.com/nonofr91/nextcloud-calendar-mobile/pull/64) en review, upstream à suivre — correctif allé au-delà du minimum : suivi JS complet des redirections avec strip des credentials cross-origin, Android **et** iOS. Note : PR upstream [#463](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/463) ouverte depuis.

> **État d'avancement (batch hygiene + perf-2, 2026-12-04)** — items 5, 6, 8, 9, 15, 16, 17 corrigés, tous upstream en attente de review mainteneurs :
> - Item 9 (gitleaks cassé) → PR upstream [#464](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/464) — finding review corrigé : regexes d'allowlist **ancrées** `^...$` avec valeurs fixture complètes (un secret contenant le fragment fixture est à nouveau détecté — vérifié par contrôle négatif ; conditions d'allowlist OR-ées documentées, ne jamais ajouter `paths`)
> - Item 8 (permissions RECORD_AUDIO + SYSTEM_ALERT_WINDOW) → PR upstream [#466](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/466), review clean — `recordAudioAndroid: false` à la source (expo-camera) + `blockedPermissions` (`tools:node="remove"`) pour SYSTEM_ALERT_WINDOW, manifest F-Droid régénéré
> - Item 17 (deps) → PR upstream [#467](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/467), review clean — retrait tsdav/expo-blob/expo-bottom-tabs/expo-web-browser (plugin no-op vérifié), déclaration expo-glass-effect/@expo/ui/expo-symbols/sf-symbols-typescript aux versions déjà résolues (diff lockfile = retraits nets uniquement). rxjs exclu : usage fork-only
> - Items 15+16 (chunking strayUids + filtrage comp-set VTODO/VEVENT) → PR upstream [#468](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/468) — migration schema v16 additive ; **2 findings review corrigés** : VTODO requis quand c'est le seul REPORT tiré (sinon échec silencieux = perte des tâches cachées), détection Deck ancrée sur le segment final (sous-répertoire `/app-generated--deck-*` ne masquait plus les événements), tir défensif des deux REPORTs si métadonnées contradictoires
> - Item 6 (maxBodyBytes) → PR upstream [#469](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/469) — cap 20 Mio au niveau transport sur tous les appels davFetch + fetch subscription ; **finding review corrigé** : split récursif du batch multiget sur ResponseTooLargeError (un batch légitime avec pièces jointes inline ne bloque plus le sync-token ; un objet seul > cap échoue toujours — c'est le but)
> - Item 5 (cache conditionnel subscriptions) → PR upstream [#470](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/470) — GET conditionnel ETag/If-Modified-Since, corps réutilisé sur 304 **re-parsé par fenêtre**, cache mémoire + cache dir OS ; **3 findings review corrigés** : clé scopée par compte pour les feeds authentifiés (fuite cross-comptes 🟥), respect `Cache-Control: no-store`, limitation documentée sur redirections (le suivi natif silencieux ne permet pas de re-cléer — validators non transposables par construction)
>
> Toutes les PRs : CI verte, 1520 tests jest + tsc, miroirs fork reviewés par Devin Review (#62-#70). Reste en attente : review mainteneurs upstream. Prochains lots selon séquencement : discussions mainteneurs (items 10, 13, 18), fork UX (item 7 via Penpot), puis P2 opportunistes.

> **État d'avancement (batch P2 tail-end, 2026-12-04 suite)** — items 22, 14, 20, 19 corrigés, upstream en attente de review mainteneurs :
> - Item 22 (cycle madge) → PR upstream [#471](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/471), review clean — types partagés extraits dans `searchTypes.ts`, cycle `searchModel↔searchSyntax` cassé (vérifié madge)
> - Item 14 (surface import ICS) → PR upstream [#472](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/472) — cap 10 Mio sur `readIcsUri` + clé i18n `fileTooLarge` (11 locales) + tests fuzz hostiles. La confirmation utilisateur existait déjà (écran de prévisualisation). **5 findings review corrigés** : `position: 0` requis avec `length` sur Android (sinon borne ignorée), enforcement par métadonnées AVANT la copie cache content:// (un share surdimensionné est rejeté sans écrire sur disque), tailles en bytes et non en unités UTF-16, repli correct quand métadonnées absentes ; fuite de stream `getInfoAsync` documentée comme trade-off accepté (fix propre = migration expo-file-system next-gen, hors scope)
> - Item 20 (logs d'URLs) → PR upstream [#473](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/473), review clean — logger central avec scrub des URLs en release (hostnames, chemins DAV `/remote.php/dav/calendars/<user>/`), migration des ~20 fichiers hors `console.*` nu, 9 tests de scrubbing
> - Item 19 (watchdog sans cancellation) → PR upstream [#474](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/474) — registre de requêtes in-flight par `requestId` côté natif (Android `Call.cancel()`, iOS `URLSessionDataTask.cancel()` nettoyé dans `didCompleteWithError`), `trustedFetch` génère l'id et annule quand le watchdog tire. **Incident de session documenté** : un checkout avec arbre sale a balayé le wiring JS dans le commit de la branche ICS — contamination croisée détectée par Devin Review des DEUX côtés (findings miroir) et réparée par commits dédiés ; leçon : ne jamais checkout entre branches avec du travail non commité
>
> - Item 12 (parsing XML regex-fragile) → PR upstream [#481](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/481) + miroir fork #75 — `parseMultistatus` central sur fast-xml-parser (`removeNSPrefix`, la seule option v5 qui strippe réellement les préfixes — vérifié empiriquement, `ignoreNameSpace` documentée dans le cadrage est inopérante en v5). Commits un-par-chemin : sync-collection (suppression conservative : 404 response-level ou *tous* propstats 404 — un objet vivant avec props non supportées n'est plus jamais misclassé), liste des calendriers (3 faux positifs/négatifs substring corrigés : calendrier *nommé* "subscribed"/"trash" droppé, subscribed-calendar mal classé, privilèges cross-scope), REPORT/multiget (le multiget hardcodait `<cal:` alors que le query acceptait tout préfixe — un serveur `c:` perdait les events *en delta sync uniquement* ; CDATA supporté), credential discovery. Entités décodées exactement une fois à l'extraction (`processEntities: false` — fxp v5 ne décode pas les références numériques et un double-décodage corrompt le contenu utilisateur). 9 tests hostiles rouges-avant/verts-après, 1537/1537 suite complète.
>
> **Batch final (2026-12-04, 3e passe)** — items 12 et 21 livrés, item 7 soumis à arbitrage avec maquettes :
> - Item 12 (parsing XML) → correctifs des **4 findings Devin Review confirmés résolus au scan** sur #75 : calendar-data avec attributs droppé (régression migration — perte de données évitée), CDATA décodée à tort, ré-insertion non échappée des hrefs/tokens dans les requêtes, détection `cs:subscribed` élargie. Item 12 **terminé, clean au scan**.
> - Item 21 (diff fantôme attendees) → PR upstream [#482](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/482) + miroir fork #76 — instrumentation seule, comportement inchangé : compteur `phantomAttendeeDiffs` + warn plafonné, décision de sérialisation canonique différée aux données réelles. **Finding SEC corrigé** : ne jamais logger l'URL de feed (tokens en query string) — uid seul.
> - Item 7 (cleartext warning) → maquettes wireframe annotées produites (baseline + 3 options, chrome fidèle au thème de l'app) et publiées pour arbitrage : [Discussion #484](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/discussions/484) + issue d'implémentation [#483](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/483) — recommandation audit = option A (dialog info une fois par host). Images hébergées sur branche `docs/cleartext-warning-mockups` du fork.
>
> **État final de l'audit : 18/22 items livrés en code** (15 PRs upstream #461-#474 + #481 + #482) ; les 4 restants (7, 10, 13, 18) sont tous en attente de décision mainteneurs avec discussions + issues + maquettes complètes. Plus aucun item n'est ouvrable sans arbitrage externe.
>
> **Discussions mainteneurs ouvertes (2026-12-04)** — les 3 items en attente de décision sont maintenant entre les mains des mainteneurs :
> - Item 10 (recherche pleine table) → [Discussion #475](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/discussions/475) — projection SQL allégée vs borne d'horizon vs les deux
> - Item 13 (backup Google de la DB) → [Discussion #476](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/discussions/476) — exclusion des backups vs documentation privacy
> - Item 18 (ESLint) → [Discussion #477](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/discussions/477) — config minimale react-hooks + no-floating-promises
>
> **Issues d'implémentation associées (2026-12-04)** — analyse technique + plan de dev pour chaque option, liées en croisé avec les discussions ; exécution possible dès la décision mainteneur :
> - Item 10 → [Issue #478](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/478) — A: projection SQL (M) / B: borne d'horizon (XS-S) / C: B puis A — recommandation C ou A seul
> - Item 13 → [Issue #479](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/479) — A: exclure la DB des backups (XS, recommandé — le serveur est la source de vérité) / B: documenter en privacy
> - Item 18 → [Issue #480](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/issues/480) — A: config minimale warnings-only (S) / B: + ratchet CI (S-M, recommandé — convergence garantie)
>
>
> **Itérations Devin Review (2026-12-04, 2e passe)** — tous les findings traités :
> - #68 : VTODO requis quand seul REPORT **ou support affirmatif** ; régression `unknown≠true` corrigée dans toute la chaîne (parsing/persistance/comparaison) — serveurs legacy sans comp-set protégés ; détection Deck ancrée ✅
> - #69 : split multiget **séquentiel** (pic mémoire borné par MULTIGET_CONCURRENCY) ✅ résolus 2/2
> - #70 : cache scopé par compte (🟥 fuite cross-comptes) ✅, éviction sur `no-store` ✅, **redirections** : `finalUrl` exposé en natif (Android+iOS), cache clé sur la cible + alias — validators rejoués uniquement contre l'émetteur
> - #65 : correctif en place depuis f1a5196f mais re-scan webhook bloqué — preuves documentées dans le thread (contrôle négatif vérifié)
> - Note transfert au niveau stream : enforcement natif Android/iOS vérifié, split adaptatif multiget, pas de régression batch légitime

| 1 | **S3-9 XSS WebView carte** — label d'événement (donnée serveur/tiers) injecté brut dans le HTML de la WebView par 2 vecteurs (`</script>` dans JSON non échappé + escapeJsString en contexte HTML) | Encoder `<` en `\u003c` dans le JSON embarqué ; escaper HTML correctement le titre ; ajouter CSP meta ; restreindre originWhitelist. Tests : fixture location piégée. | S | D — PR fix upstream directe (`fix/` — règle AGENTS : bug fix sans Penpot) |
| 2 | **S3-1 foldLine coupe UTF-8** — corruption des textes emoji/CJK/accents > 75 octets à l'écriture ICS, persistée serveur | Réécrire le folding par codepoints avec budget octets ; tests de round-trip avec emoji astraux. | S | D — PR upstream |
| 3 | **S3-2 chirurgie ICS regex non ancrées** — `END:VEVENT` dans un texte utilisateur casse la structure du fichier lors des éditions de série | Tokenizer les lignes (unfold) et opérer sur indices de lignes ; ou ancrer `^`/`$` multiline. Tests avec description contenant les mots-clés. | M | D — PR upstream |
| 4 | **S2-1 redirections OkHttp aveugles** — contournement du consentement cleartext par redirect https→http | `followSslRedirects(false)` minimum ; idéalement remonter les 3xx au JS pour re-validation de l'URL cible. | S-M | D — module natif, PR upstream avec note de sécurité |

## P1 — Sécurité & efficacité significatives

| # | Finding | Action | Effort | Cible |
|---|---------|--------|--------|-------|
| 5 | **E2-1 subscriptions re-téléchargées intégralement à chaque sync** | Cache conditionnel ETag/If-Modified-Since + cache du corps ; mesure data avant/après. | M | D — PR perf upstream (documentée comme les autres perf PRs) |
| 6 | **S3-7/E2-2 pas de maxBodyBytes sur sync + subscriptions** | Passer `maxBodyBytes` borné sur davFetch REPORT/multiget et fetch de flux ; erreur dédiée déjà existante (ResponseTooLargeError). | S | D — peut rejoindre la PR du #5 ou séparée |
| 7 | **S2-2 cleartext implicite hôtes locaux sans aucun avertissement** | Avertissement une fois par host (« info » non bloquant) — l'utilisateur doit savoir que ses credentials partent en clair. | S | D — UX concernée → workflow fork Penpot d'abord |
| 8 | **S1-1 permissions RECORD_AUDIO + SYSTEM_ALERT_WINDOW non utilisées** | Retirer du manifest/config plugins après vérification finale d'usage. | XS | D — PR upstream |
| 9 | **S1-3 `.gitleaks.toml` cassé** — scan secrets silencieusement inopérant | Supprimer la section `[allowlist]` vide. | XS | C — PR upstream (fichier infra) |
| 10 | **E1-1 recherche locale = table events entière en mémoire** | Projection allégée ou borne d'horizon ; à cadrer avec les mainteneurs (choix UX). | M | D/F — discussion epic d'abord (règle workflow) |
| 11 | **S3-3/S3-4 échappements ICS incomplets** (`\r` résiduel, quotes dans paramètres) | Normaliser `\r`, stripper les `"` dans les paramètres ; compléter la matrice de tests d'échappement. | S | D — peut rejoindre la PR du #2/#3 (même fichier) |

## P2 — Robustesse, dette, durcissement

| # | Finding | Action | Effort | Cible |
|---|---------|--------|--------|-------|
| 12 | **S3-5 parsing XML regex préfixe-fragile** | Évaluer fast-xml-parser (config sans entités) ou durcir les regexes préfixe-agnostiques + fixtures multi-serveurs (Radicale/Baikal). | M-L | D — chantier à cadrer (interop, pas urgence) |
| 13 | **S4-1 base events dans les backups Google** | Décision documentée : exclure la DB des backups OU assumer + le dire dans la doc privacy. | XS (décision) | D — discussion mainteneurs |
| 14 | **S4-3 surface intent ICS import** | Vérifier limite de taille + confirmation utilisateur avant insertion effective ; tests fuzz ICS hostiles. | S | D |
| 15 | **E2-3 strayUids non chunké** | Chunker comme collectByHref (200). | XS | D — PR upstream simple |
| 16 | **E2-4 REPORT VTODO systématique** | Filtrer selon supported-calendar-component-set déjà parsé. | S | D — PR perf |
| 17 | **S5-1 tsdav mort + deps expo à vérifier** | `yarn remove tsdav` ; trier les faux positifs depcheck expo ; déclarer les deps manquantes (expo-glass-effect, @expo/ui…). | S | D — PR hygiene |
| 18 | **E5-1 pas d'ESLint** | Config minimale react-hooks + no-floating-promises. | S | D — discussion mainteneurs (choix d'outillage) |
| 19 | **S2-5/E2-5 watchdog sans cancellation** | Étendre le module natif avec un cancel, ou documenter. | M | D/F |
| 20 | **S1-2 logs d'URLs** | Logger maison avec scrub release. | S | D |
| 21 | **E4-4 diff fantôme sérialisation attendees** | Sérialisation canonique (clés triées) si churn observé — à instrumenter d'abord. | S | D — différé |
| 22 | **madge cycle searchModel↔searchSyntax** | Extraire les types partagés. | XS | D — opportuniste |


## Passe 2 (décembre 2026) — axes non couverts par la passe 1

Méthodologie et base : `audit/PASS2-BASE.md` (worktree d'intégration des 16
PRs audit, 1651/1651 tests). Findings détaillés :
`audit/findings/P2-cycle-vie-donnees.md`, `P2-concurrence-races.md`,
`P2-correctness-calendrier.md`, `P2-auth-lifecycle.md`,
`P2-axes-secondaires.md`. Chaque finding confirmé est reproduit ou prouvé
par lecture du mécanisme ; les cross-checks #449/#451/#456 sont faits.

| # | Finding | Action | Effort | Cible |
|---|---------|--------|--------|-------|
| 23 | **F1 🟥 accumulation zombies `_status='deleted'`** — `prepareMarkAsDeleted` sans protocole sync = rows jamais purgées, croissance non bornée (amplifiée par chaque full-sync de reset d'horizon) | ~~Remplacer par suppression permanente~~ **LIVRÉ** → PR upstream [#486](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/486) + miroir #78 : les 9 sites passent à `prepareDestroyPermanently` (vrai DELETE — batch notifications identiques, undo flows préservés), 1514/1514 tests | S | D — upstreamable direct |
| 24 | **F6 🟥 race lost-update** — PUT inconditionnel sans If-Match + read-modify-write non sérialisé : éditions rapprochées s'écrasent silencieusement | ~~sérialisation + If-Match~~ **LIVRÉ** → PR upstream [#493](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/493) + miroir #84 : mutex par ressource (`resourceMutex.ts`, clés href) + If-Match transparent dans caldav.ts (etag enregistré aux GET/PUT, 412 = échec visible + rollback). **Note merge** : déduper avec `enqueueForResource` de #456 — sémantique identique, celui qui merge en second unifie | M | D — attention interaction #456 |
| 25 | **F14 🟨 perte d'auth silencieuse** — 401/403 persistants avalés, l'utilisateur voit des données figées sans signal ; la détection existe mais vit seulement dans settings | ~~bandeau~~ **LIVRÉ** → PR upstream [#492](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/492) + miroir #83 : `AuthLostBanner` sur l'écran calendrier (pattern OfflineBanner), tap → écran reconnexion, 11 locales, 1517/1517 tests. **Follow-up possible** : re-sonde déclenchée par les échecs de sync eux-mêmes | S-M | D — upstreamable direct |
| 26 | **F2+F16 🟨 cascade deleteAccount incomplète** — snapshots widget, notifications planifiées persistent après suppression | ~~purge~~ **LIVRÉ partiellement** → PR upstream [#489](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/489) + miroir #81 : purge snapshots widget si compte actif supprimé + reschedule alertes post-suppression, 1517/1517 tests. **Reste** : purge cache feeds subscription (n'existe pas encore sur main — introduit par #470, la purge devra accompagner ou suivre son merge) | S | D — upstreamable direct |
| 27 | **F7 🟨 durabilité creates/edits au kill en vol** — write optimiste non confirmé = perte silencieuse à la prochaine sync | Étendre le journaling/outbox de #456 aux creates/edits — **dépend de la décision mainteneurs sur #456** ; sinon marqueur dirty persistant | M-L | D — partiellement bloqué |
| 28 | **F18 🟨 QR auto-connect sans confirmation** — scan d'un QR hostile connecte immédiatement à un serveur arbitraire | ~~Écran de confirmation~~ **LIVRÉ** → PR upstream #491 + miroir #82 : dialog de confirmation affichant le serveur avant tout contact réseau, annulation laisse le formulaire pré-rempli, 11 locales, 1514/1514 tests | XS-S | D — upstreamable direct, cohérent item 7 |
| 29 | **F10 🟨 override-only invisible** — objet ICS sans master n'émet rien, occurrence perdue silencieusement | ~~Émettre les overrides orphelins~~ **LIVRÉ** → PR upstream #488 + miroir #80 : émission standalone avec identité d'occurrence cohérente (dedupe par clé si le master apparaît), recurrenceId préservé, filtrage de plage identique, 1517/1517 tests | S | D — upstreamable direct |
| 30 | **F11 🟨 all-day ancré fuseau device** — décalage d'un jour en voyage ouest ; figé en ms, jamais corrigé | Ancrage date civile (stockage ou rendu) — chantier à spécifier (multi-jours, migration de représentation) | M-L | D — à cadrer avant implémentation |
| 31 | **F12 🟨 collision délimiteur `_occ_'** — uid importé contenant `_occ_` rattaché à tort à une série | Délimiteur namespacé ou colonne `series_id` dédiée (migration schema) | M | D |
| 32 | **F8 🟨 lane displacement menteur** — job déplacé résolu comme succès sans exécution | ~~Chaîner le job déplacé sur la complétion du remplaçant~~ **LIVRÉ** → PR upstream [#487](https://github.com/SoluceTechnologies/nextcloud-calendar-mobile/pull/487) + miroir #79 : chaînage sur la complétion du remplaçant (cascade correcte, jamais de rejet), test rouge-avant, 1514/1514 tests | XS-S | D — upstreamable direct |
| 33 | **F15 🟨 sync background/alertes scopées au compte actif** — limitation invisible pour multi-comptes | Décision produit : itérer tous les comptes ou documenter | M (ou INFO) | D — discussion mainteneurs d'abord (comportement visible) |
| 34 | **F19 🟨 collision schema v16 ×3 PRs** — #449/#456/#468 bumpent toutes vers v16 | Signaler aux mainteneurs dans les threads : renumérotation requise au 2e/3e merge | INFO | C — commentaire quand l'une merge |

### Séquencement passe 2 proposé

1. **Upstreamables directs, indépendants** : 23, 26, 28, 29, 32 — petites PRs
   focalisées, discipline passe 1 (test rouge-avant, miroir scan).
2. **Prioritaire mais à conception soigneuse** : 24 (lost-update — réutiliser
   `enqueueForResource` si #456 merge, sinon introduire le même pattern
   minimal en évitant la collision de nommage/chemins), 25 (surfacing auth).
3. **Dépendants de décisions** : 27 (attendre sort de #456), 33 (discussion
   produit), 30 (cadrage représentation — le plus gros chantier de la passe).
4. **Signalment** : 34 dès qu'une des trois PRs schema merge upstream.

## INFO — constats positifs (à ne pas casser)

- Gestion credentials SecureStore + login QR one-time-token — modèle correct.
- trustedFetch : limite de taille au niveau stream natif ; attachments =
  défense en profondeur complète (HEAD → stream → décodé).
- Expansion récurrence bornée contre les RRULE hostiles.
- Sync engine : lanes, diff, pending protection, guards anti-corruption.
- Aucune CVE exploitable dans le bundle runtime (toutes build-chain).
- Aucun secret dans l'historique git ; bug report privacy-safe.
- Duplication 0,67 % — codebase saine.
- Les 14 PRs upstream ouvertes n'introduisent pas de régression détectée.

## Séquencement proposé

1. **Batch sec-1** (une PR upstream `fix/security-hardening` ou 2-3 PRs séparées
   si les mainteneurs préfèrent) : items 1-4 + 11 — tous petits, même zone de
  code par blocs (ics.ts ensemble, webview seul, tls-trust seul).
   Attention : item 1 touche la feature map — vérifier si map est upstream ou
   fork-only avant de cibler ; sinon correctif fork-first.
2. **Batch perf-2** (upstream, aligné avec les perf PRs existantes) : items 5-6
   + 15-16.
3. **Batch hygiene** : items 8-9 + 17.
4. **Discussions mainteneurs** : items 10, 13, 18 — workflow Discussions d'abord.
5. **Fork UX** : item 7 via process Penpot.

## Vérifications recommandées avant merge de chaque correctif

- `yarn tsc` + `yarn jest` verts ; tests ciblés nouveaux pour chaque fix
  (fixtures hostiles : ICS piégé, location XSS, RRULE hostile).
- Les fixes ICS : round-trip Nextcloud obligatoire (règle projet).
- Item 4 (natif) : build émulateur + test contre serveur de test avec redirect.
