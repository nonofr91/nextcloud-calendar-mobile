# Audit sécurité & efficacité — décembre 2026

## Scope

- **Base** : `fork/dev` (= upstream `dev` + 57 commits d'avance, donc superset intégré).
- **Plus** : deltas des 14 PRs ouvertes sur `SoluceTechnologies/nextcloud-calendar-mobile`
  (457, 456, 455, 454, 453, 451, 450, 449, 447, 439, 438, 408, 303, 226).
- Code : ~26 400 lignes TS/TSX (`src/`, `app/`) + modules natifs (`modules/` :
  tls-trust, live-updates, app-group-storage, ics-share, zxing-scanner).
- Hors scope : audit des dépendances natives transitives complètes, tests dynamiques
  sur serveur Nextcloud réel (boîte noire), audit iOS approfondi (pas de toolchain).

## Méthode

Pour chaque thème : outils automatisés open source d'abord (résultats bruts dans
`audit/raw/`), puis revue manuelle ciblée guidée par les remontées des outils et des
greps orientés patterns. Chaque finding est noté :

- **Sévérité** : critique / haute / moyenne / basse / info
- **Confiance** : confirmé / probable / à vérifier
- **Localisation** : fichier:ligne
- **Base ou PR** : le finding appartient au socle `dev` ou au delta d'une PR

Les findings sont dans `audit/findings/<theme>.md`, consolidés dans
`audit/ACTION_PLAN.md` avec priorités et effort estimé.

## Outils

| Outil | Usage | Installation |
|-------|-------|--------------|
| gitleaks | secrets dans l'historique git | binaire GitHub |
| osv-scanner | CVEs des dépendances (yarn.lock) | binaire GitHub |
| semgrep | analyse statique sécurité/perf (règles JS/TS/Kotlin) | pipx |
| jscpd | duplication de code | npx |
| madge | dépendances circulaires, orphelins | npx |
| depcheck | dépendances inutilisées | npx |
| yarn audit | complément CVEs (registre npm) | local |
| tsc/eslint | typage + lint existants | local |
| greps ciblés | patterns secrets, logs, injection | rg |

## Thèmes et plans d'audit

### SÉCURITÉ

#### S1 — Secrets & credentials

*Pourquoi : l'app manipule des identifiants Nextcloud (souvent mots de passe
d'application) qui ouvrent l'accès à tout le compte de l'utilisateur.*

Plan :
1. `gitleaks` sur tout l'historique git (fork + branches de PR).
2. Grep patterns secrets en dur : `password`, `token`, `secret`, `authorization`,
   `basic `, api keys, URLs avec credentials.
3. Cartographier le stockage des credentials : qui écrit/lit `expo-secure-store`,
   est-ce que des credentials transitent dans MMKV/AsyncStorage/zustand persisté ?
4. Inventaire des logs : `console.*` et loggers dans les chemins auth/sync —
   est-ce qu'un header Authorization, mot de passe ou URL complète peut fuiter
   dans les logs ou le bug report ?
5. Chemins d'export/partage ICS : les URLs d'événements embarquent-elles des
   credentials (lien serveur avec user:pass) ? Cas subscriptions déjà identifié
   batch J — vérifier la généralisation.
6. Revtimenter ce qui persiste à la déconnexion (effacement complet ?).

#### S2 — Sécurité réseau & transport

*Pourquoi : client CalDAV auto-hébergé — les utilisateurs pointent vers des
serveurs variés, parfois en HTTP interne, parfois avec certificats auto-signés ;
le module natif `tls-trust` étend la confiance CA.*

Plan :
1. Lire le module `modules/tls-trust` (Kotlin) : périmètre de confiance, opt-in ?
   validation hostname ? pinning possible ? contourne-t-il la validation pour
   TOUTES les connexions de l'app ?
2. `AndroidManifest.xml` + `network_security_config` : cleartext autorisé ?
   domaines ? `usesCleartextTraffic`.
3. Redirections HTTP : le client CalDAV (tsdav/fetch) suit-il les redirections
   cross-origin en retransmettant le header Authorization ? Comportement RN/fetch.
4. Validation de l'URL serveur au login (schéma, userinfo injection).
5. WebView : inventorier les usages, JS activé, origines chargées.
6. Certificat pinning — absent ? (informatif, pas forcément souhaitable pour
   de l'auto-hébergé).

#### S3 — Injection & parsing

*Pourquoi : l'app parse des données serveur non fiables (XML CalDAV, ICS) et
génère de l'ICS — une injection CRLF ou un parser XML vulnérable = compromission.*

Plan :
1. Parser XML de tsdav : identifier la lib (fast-xml-parser ?) et sa config —
   entités externes, expansion, limites de taille.
2. `ical.js` patché : lire `patches/ical.js*.patch` — que change le patch,
   introduit-il une régression de validation ?
3. Génération ICS (`src/utils/ics.ts`) : échappement CRLF/virgules/point-virgules
   dans SUMMARY/DESCRIPTION/LOCATION — injection de propriétés arbitraires ?
4. `linkify` et rendu de descriptions : URLs `javascript:`, `data:`, ouverture
   de liens arbitraires ; WebView exposée ?
5. Deep links / intents : validation des paramètres de routes expo-router
   (uid d'événement injecté dans des requêtes ?).
6. Requêtes WatermelonDB : `Q.unsafeSqlQuery` / raw SQL avec interpolation ?
7. Semgrep règles injection JS/TS sur l'ensemble.

#### S4 — Protection des données locales & surface plateforme

*Pourquoi : le contenu complet des calendriers (données personnelles sensibles)
est stocké en clair sur l'appareil ; widgets et partages exposent des slices.*

Plan :
1. Inventaire stockage : SQLite Watermelon (non chiffré — constat, évaluer la
   nécessité), MMKV (mode crypté ?), SecureStore, fichiers cache attachments.
2. `android:allowBackup`, `fullBackupContent`, data-extraction-rules :
   les événements/credentials partent-ils dans les backups cloud Google ?
3. AndroidManifest : permissions déclarées vs utilisées, composants `exported`,
   intent-filters, provider authorities.
4. Module `app-group-storage` : quelles données sont partagées au widget,
   surface d'exposition lockscreen.
5. Cache attachments : répertoire, permissions, nettoyage, taille max.
6. iOS : ATS, dans la mesure du lisible sans toolchain.

#### S5 — Sécurité des dépendances

Plan :
1. `osv-scanner` sur `yarn.lock` + `yarn audit` en complément.
2. Revue des patches `patches/` (patch-package) : sécurité affectée ?
   patch ical.js maintenu vs upstream ?
3. Dépendances obsolètes à risque (parsers, réseau, crypto).
4. Vérifier qu'aucune dépendance n'est pinée sur une version CVE connue sans
   justification.

### EFFICACITÉ

#### E1 — Performance de rendu & virtualisation

*Pourquoi : l'investigation perf de nov. 2026 a prouvé que la congestion du
thread JS au scroll est LE goulot ressenti (1 op sqlite 32× plus lente).*

Plan :
1. Appliquer le skill `react-native-virtualized-lists` : clés composite,
   `onViewableItemsChanged` stable, MVCP, croissance bidirectionnelle —
   auditer `AgendaView`, `MonthView`, `WeekView`, listes de recherche.
2. Mémoïsation : composants chauds sans `React.memo`, callbacks inline dans
   les render de listes, objets/tableaux recréés à chaque render passés aux
   enfants.
3. Sélecteurs zustand : shallow vs reference-equality, sélecteurs retournant
   des objets nouveaux → re-render systématique.
4. Chemins de render qui font du calcul lourd (expansion récurrence, date math,
   tri) sans useMemo.
5. Semgrep règles react-perf + grep patterns.

#### E2 — Efficacité synchro & réseau CalDAV

*Pourquoi : la synchro est le cœur battant de l'app — chaque requête superflue
coûte batterie + data + charge serveur auto-hébergé.*

Plan :
1. Relire `src/database/sync.ts` post-PR-perf : volume de requêtes par scroll,
   coalescing lanes, horizon expansion, debounce.
2. Amplification d'écritures Watermelon restante : toast instantané fait,
   Perf C (corrections d'ancre) restant — quantifier ce qui manque.
3. Requêtes redondantes : propfind/sync-collection répétés à l'identique,
   pas de cache ctag ?
4. Coût background sync (fréquence, travail réel par réveil).
5. Téléchargements attachments : limites de taille au niveau stream
   (skill transfer-size-limits), pas de bufferisation complète ?
6. Pagination des réponses serveur, gestion des grosses collections.

#### E3 — Fuites mémoire & lifecycle

Plan :
1. Audit systématique des `useEffect` sans cleanup correct : listeners AppState,
   Linking, notifications, observers Watermelon, timers.
2. AbortController / annulation des fetch au unmount.
3. Subscriptions zustand / event emitters maison : désabonnement ?
4. Grep `setInterval`/`setTimeout` : nettoyage, fuites en navigation répétée.
5. Semgrep règles react hooks (deps manquantes → closures stale).

#### E4 — Complexité algorithmique & chemins chauds

Plan :
1. Expansion récurrence (rrule) : borne, cache, complexité par occurrence.
2. `buildAgendaSections` / `normalizeEvents` / `useEvents` fingerprint
   (JSON.stringify 28 champs — finding connu, quantifier le reste).
3. Recherche : indexation, coût par frappe, fuzziness.
4. Patterns O(n²) : matching href dans sync, dédup occurrences, tris répétés.
5. Sérialisation JSON lourde (persist zustand, MMKV write amplification).

#### E5 — Hygiène codebase & bundle

Plan :
1. `depcheck` : dépendances inutilisées ; `madge --orphans --circular`.
2. `jscpd` sur src/ : duplication > seuil, hotspots de copie-colle.
3. Exports/fichiers morts (knip si config rapide, sinon approximation).
4. Poids des dépendances (analyse bundle approximative via package sizes).
5. `console.log` résiduels, TODO/FIXME inventoriés, code commenté mort.

### AUDIT DES PRs OUVERTES (transverse)

Après les audits thématiques du socle, revue des deltas PR par ordre de risque :

1. **#226 caldav-invitations** + **#408 tentative-rendering** — flux de partage,
   réponses au serveur au nom de l'utilisateur, parsing invitations.
2. **#303 attachment-upload** — upload/download fichiers, limites taille,
   type MIME, chemins.
3. **#456 deletion-durability** — journal d'écritures, rejeu, corruption locale.
4. **#447 attendee-avatars** — fetch d'avatars distants (URLs serveur arbitraires,
   tracking), cache.
5. **#439 trash-bin** — rétention, restauration, purge.
6. **#438 talk-extended** — linkify CONFERENCE, notifications de rappel.
7. **#449 event-timezone** — date math, VTIMEZONE généré.
8. **#457 quick-toggles**, **#450/#451 perf** (déjà mergées fork — vérifier
   divergence), **#453/#454/#455** petits fixes — revue rapide.

Chaque PR est auditée sur ses thèmes sensibles uniquement (pas les 10).

## Livrables

- `audit/findings/*.md` — findings par thème
- `audit/raw/` — sorties brutes des outils
- `audit/ACTION_PLAN.md` — plan d'action consolidé, priorisé (P0/P1/P2),
  avec rattachement à upstream (nouvelle PR vs fix de PR existante) ou fork-only
- Mise à jour `PLAN.md` — section audit
