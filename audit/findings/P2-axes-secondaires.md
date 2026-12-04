# P2 — Axes secondaires (passe 2, axes 5 à 9)

Sondes exécutées sur la base d'intégration `audit/integration-pass2`.

## Axe 5 — Surface QR login

### F18 — CONFIRMÉ 🟨 : connexion automatique sans confirmation après scan QR

**Mécanisme** (`app/(auth)/setup.tsx:129-137`) : pour un QR non-oneTime,
`handleQrScanned` appelle **immédiatement** `connectWith` avec le serveur
et les credentials scannés — l'utilisateur ne voit ni ne confirme l'URL du
serveur avant la connexion. `parseNcLoginUrl` ne valide pas non plus le
scheme du champ `server` (valeur prise verbatim). Scénario : QR hostile
(affiche, sticker, phishing) scanné par un utilisateur → l'app crée un
compte contre un serveur attaquant qui devient un **canal de contenu
calendrier malveillant** durable (la surface parsing a été durcie en passe
1, mais la confiance aveugle reste un défaut de conception). Le oneTime
échange le token contre le même serveur arbitraire — même classe.

**Atténuations existantes** : upgrade https automatique (`httpsProbe`),
consentement cleartext (item 7), confiance certificats auto-signés — un
serveur http ou auto-signé ne passe pas silencieusement. Un https valide
quelconque, si.

**Correctif candidat** : écran de confirmation affichant le serveur avant
connexion (cohérent avec la philosophie de l'item 7) — effort XS-S,
upstreamable. Sévérité modérée : requiert ingénierie sociale du scan.

## Axe 6 — Retry storms / batterie : RÉFUTÉ

Aucune boucle de retry dans les chemins de sync : les échecs sont avalés
jusqu'au prochain déclencheur explicite (scroll, foreground, timer widget
15 min borné). `settleAll` n'a pas de retry ; le 429 transport est borné
depuis la passe 1. Mode avion = échecs silencieux espacés — pas de tempête.
Le comportement est même plutôt trop conservateur (cf. F14 : pas de retry
proactif non plus).

## Axe 7 — Alarmes reboot/timezone : RÉFUTÉ avec une note

- Persistance reboot : expo-notifications planifie en natif (survit au
  reboot sur les deux plateformes). Déclencheurs DATE = instants absolus —
  les events horodatés sont corrects au changement de fuseau.
- Couverture de reschedule : widget background sync + settings +
  foreground (`useEventAlerts`) — correcte.
- `MAX_SCHEDULED=60` trié chronologiquement = priorité aux plus proches,
  correct.
- **Note** : les alertes all-day sont calculées en heure locale
  (`allDayAlarmMinutes`) — cohérent avec F11 : la même correction de
  représentation des all-day couvrira ce point.
- Fenêtre cancel-all→reschedule (kill entre les deux) : étroite, et le
  prochain déclencheur re-planifie — auto-guérison. Pas de finding.

## Axe 8 — Migrations WatermelonDB : chaîne saine + méta-finding flotte

- Chaîne v2→v16 continue, toutes additives (`addColumns`), la migration de
  données v7 (`'[' || alarm_minutes || ']'`) produit du JSON valide pour
  les valeurs entières non nulles (seul cas possible). Sain — réfuté.
- **F19 — méta-finding 🟨** : trois PRs ouvertes bumpent le schema vers
  **v16** — #468 (`supports_tasks`, déjà dans la base), #449 (timezone),
  #456 (`pending_deletions`). Quel que soit l'ordre de merge upstream, la
  deuxième et la troisième devront être renumérotées avec migration —
  sinon les utilisateurs ayant la v16 de la première n'appliqueront jamais
  les colonnes des autres. À signaler aux mainteneurs dans les threads de
  #449/#456 dès que l'une merge.

## Axe 9 — a11y / i18n : RÉFUTÉ (couverture existante)

La parité i18n des 11+ locales est déjà testée mécaniquement
(`__tests__/i18n/parity.test.ts`, verte dans la base). Accessibilité : des
labels screen-reader existent sur les surfaces principales (batch #50 du
socle fork) — pas de scan exhaustif refait ici, hors proportion avec le
reste. Pas de finding nouveau.
