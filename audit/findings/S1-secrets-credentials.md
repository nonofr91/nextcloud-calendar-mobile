# S1 — Secrets & credentials

## Positif (vérifié)

- Credentials stockés dans **expo-secure-store** (Keychain/Keystore) avec
  `AFTER_FIRST_UNLOCK`, migration d'accessibilité gérée avec rollback propre.
- **Aucun vrai secret dans l'historique git** (gitleaks, 28 hits tous benignes :
  fixtures e2e de conteneur Nextcloud éphémère, IDs Apple publics, exemples de
  docs, faux positifs). La config e2e utilise un conteneur jetable — bon pattern.
- Le mot de passe n'apparaît dans aucun log identifié ; `basicAuth` n'est jamais
  loggé.
- Partage ICS d'événement : copie serveur sans credentials ; guard anti-partage
  des subscriptions (dont l'URL source peut embarquer user:pass) présent dans
  `app/event/[uid].tsx:522-523` — le risque batch J est couvert.
- Révocation à la suppression de compte : pins certificats + consentement
  cleartext retirés si le host n'est plus utilisé (`auth.ts:91-111`).
- Login QR (nc-login flow) : échange one-time-token contre app-password —
  le mot de passe principal ne transite jamais par l'app.

## Findings

### S1-1 — Permission RECORD_AUDIO et SYSTEM_ALERT_WINDOW non justifiées dans dev (basse, confirmé)

`AndroidManifest.xml` — `RECORD_AUDIO` n'a **aucun usage** dans le code de dev
(aucun import audio/voice) ; `SYSTEM_ALERT_WINDOW` (overlay, permission très
sensible classée abuse-prone par Google Play) idem — aucun usage trouvé.
Probables vestiges d'expérimentations (voice-assistant sur branches demo) ou
de plugins expo par défaut. Risque : surface d'audit Play Store, méfiance
utilisateur à la lecture des permissions, surface d'abus si compromise.
Correctif : retirer les deux si effectivement inutilisées (vérifier plugins
expo qui les injectent — expo-notifications n'en a pas besoin).

### S1-2 — Logs d'URLs avec chemins serveur (basse, confirmé)

`trustedFetch.ts:194`, `useAvatar.ts:34,44`, `caldav.ts` (hrefs dans delete) —
les URLs complètes loggées exposent : hostname du serveur, structure DAV,
noms d'utilisateurs (les hrefs contiennent `/remote.php/dav/calendars/<user>/`).
logcat est lisible sur device partagé/rooté. Correctif : scrub en release.

### S1-3 — `.gitleaks.toml` cassé → scan CI secrets silencieusement inopérant (moyenne, confirmé — process)

`.gitleaks.toml` à la racine contient `[allowlist]` avec `regexes = []` —
gitleaks ≥ v8.15 **refuse de démarrer** avec cette config
(`must contain at least one check`). Si la CI ou un dev lance gitleaks sur le
repo, il tombe en erreur config au lieu de scanner. Correctif : supprimer la
section allowlist vide (le scan fonctionne alors, vérifié pendant cet audit).

### S1-4 — MMKV non chiffré contient pins + consentements (info)

react-native-mmkv utilisé sans `encryptionKey` : cert pins, consentements
cleartext, settings, snapshots widgets y sont en clair. Les pins ne sont pas
secrets (empreintes publiques) et leur intégrité est protégée par le sandbox
applicatif — acceptable, mais à documenter. Les credentials ne passent PAS par
MMKV — le point sensible est couvert.

### S1-5 — Account JSON complet (avec appPassword) sérialisé en un blob SecureStore (info)

`saveAccount` sérialise tout l'objet Account incluant `appPassword` en clair
JSON dans SecureStore. C'est le rôle de SecureStore — mais toute évolution
qui loggerait/copierait cet objet (bug report, export) doit scrubber le champ.
Vérifier le générateur de bug report : voir S4.
