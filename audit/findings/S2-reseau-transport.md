# S2 — Sécurité réseau & transport

## Confirmé — architecture globale saine (positif)

- `modules/tls-trust` : trust manager déléguant au trust store système, pins =
  SHA-256 du leaf, vérification hostname conservée sauf si pin exact match.
  Compromis raisonnable pour de l'auto-hébergé.
- Limite de taille au niveau stream dans le module natif (lecture par chunks
  16 Ko, abandon dès dépassement) — conforme au pattern transfer-size-limits.
- Fetch des subscriptions : credentials UNIQUEMENT si même origine
  (`caldav.ts:362-367`) — pas de fuite vers les hôtes de feeds externes.
- Consentement cleartext par host:port, stocké MMKV, révoqué à la suppression
  du compte si plus utilisé.

## Findings

### S2-1 — Redirections suivies aveuglément par OkHttp (moyenne, confirmé)

`TlsTrustModule.kt` — `OkHttpClient` par défaut : `followRedirects=true`,
`followSslRedirects=true`. Les redirections sont suivies **en natif sans
repasser par la couche JS** :

- le gate `isCleartextAllowed` (consentement cleartext) ne s'applique qu'à
  l'URL initiale — une redirection https→http contourne le consentement ;
- une redirection cross-host n'est pas re-consentie non plus.

Atténuation partielle : OkHttp strippe le header `Authorization` quand
l'origine (schéma+host+port) change — à vérifier sur la version packagée.
Scénario résiduel réel : serveur légitime mal configuré qui redirige en
cleartext sur le même host:port → traffic en clair sans consentement.
Recommandation : `followRedirects(false)` côté natif + remonter les 3xx à la
couche JS qui re-valide l'URL cible (cleartext consent + cert trust) avant de
suivre manuellement, ou au minimum `followSslRedirects(false)`.

### S2-2 — Cleartext implicite pour les hôtes « locaux » sans consentement (basse-moyenne, confirmé)

`cleartextConsent.ts` — `isCleartextAllowed` retourne `true` pour les hôtes
classés `local` (RFC1918, link-local, CGNAT/Tailscale, `.local/.lan/.home.arpa/.internal`,
single-label) **sans aucun consentement utilisateur**. Choix produit défendable
(box domicile), mais : un utilisateur qui saisit `http://192.168.x.x` n'est
jamais averti que ses credentials transitent en clair — or un réseau local
peut être hostile (wifi partagé, IoT compromis). Recommandation : au moins un
avertissement une fois par host (consentement « info » plutôt que blocant).

### S2-3 — `network_security_config` : user CA trust + cleartext globaux (moyenne, confirmé)

`android/app/src/main/res/xml/network_security_config.xml` :
`cleartextTrafficPermitted="true"` et `<certificates src="user"/>` pour TOUTE
l'app. Or seuls les appels `trustedFetch` sont gatés par consentement — les
autres stacks HTTP (images RN, WebView de la carte, expo modules) peuvent
faire du cleartext sans contrôle applicatif, et le trust de CA utilisateur
s'applique partout. Recommandation : restreindre par domaine ou documenter
l'acceptation du risque ; évaluer de passer les tuiles de carte/avatars par
trustedFetch aussi.

### S2-4 — Log des URLs en cas d'échec réseau (basse, confirmé)

`trustedFetch.ts:194` — `console.warn` logge l'URL complète (hrefs CalDAV =
noms de calendriers, uids, serveur) et l'objet erreur. En production les logs
RN remontent dans logcat, lisibles par les apps avec READ_LOGS root/ADB —
faible mais réel sur appareils partagés. Idem `useAvatar.ts` (log baseUrl).
Recommandation : scrubber les URLs en release (host seul) ou passer par un
logger désactivé en production.

### S2-5 — Timeout watchdog JS + timeout natif doublon (info, efficacité)

`trustedFetch.ts` — `Promise.race` watchdog = timeoutMs + 5 s. Le watchdog
rejette mais **n'annule pas** l'appel natif : la requête continue en fond
(conso réseau/batterie) et sa réponse est ignorée. Pas de cancellation
propagée. Recommandation : si le module expose un cancel, le câbler.

## Points vérifiés non retenus

- XXE/billion-laughs : impossible — le XML n'est pas parsé par un vrai parser
  XML (regexes), voir S3.
- Pinning : pas de pin statique — choix cohérent avec l'auto-hébergement.
