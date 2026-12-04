# S3 — Injection & parsing

## Positif

- Pas de vrai parser XML côté DAV → immune aux XML bombs / XXE par construction.
- Pas de `Q.unsafeSqlQuery` avec interpolation (à confirmer par grep final).
- Échappement TEXT ICS présent (`\`, LF, `;`, `,`).

## Findings

### S3-1 — foldLine coupe les séquences UTF-8 → corruption des textes non-ASCII (haute, confirmé — intégrité données)

`src/utils/ics.ts:6-18` — `bytes.slice(offset, offset+75)` puis
`new TextDecoder().decode(chunk)` : le découpage à 75 **octets** tombe
régulièrement au milieu d'une séquence multi-octets (emoji = 4 o., accents =
2 o., CJK = 3 o.). TextDecoder remplace les séquences invalides par U+FFFD —
**tout résumé/description avec emoji ou accents dépassant 75 octets est
corrompu à l'écriture** (le \uFFFD est alors persisté côté serveur). RFC 5545
impose le folding entre caractères. Correctif : découper sur des frontières de
codepoints (itérer par codepoint en accumulant le coût octet).

### S3-2 — Chirurgie ICS par regex non ancrées → corruption si le texte utilisateur contient des mots-clés ICS (haute, confirmé — intégrité)

`ics.ts` — `editMasterVevent`/`upsertOverride`/`cloneEventIcs` matchent
`BEGIN:VEVENT[\s\S]*?END:VEVENT` **sans ancrage de ligne**. Si une description
contient littéralement `END:VEVENT` (échappé ou non — le texte reste en clair
dans la ligne DESCRIPTION), le bloc matché se termine prématurément :
l'opération (drag&drop, duplication, troncature de série, exdate) produit un
ICS structurellement cassé → perte/corruption de données côté serveur.
Correctif : ancrer `/^END:VEVENT$/m` (multiline) ou passer par un vrai
tokenizer de lignes unfoldées. Chemin de migration : parser une fois en lignes,
opérer sur les indices de lignes.

### S3-3 — `esc()` laisse passer `\r` (injection CRLF) (moyenne, confirmé)

`ics.ts:20-26` — `\n` est échappé en `\n` littéral mais `\r` ne l'est pas :
un CR copié-collé dans un titre/lieu/description ressort brut dans le fichier
→ fausse la structure de ligne ICS (injection de propriétés en combinant
`\r` + contenu). Correctif : échapper/normaliser `\r` (strip ou CRLF→\n avant
échappement).

### S3-4 — Paramètres ICS sans échappement des guillemets (moyenne-basse, confirmé)

`ics.ts:100-106,137-149` — `quoteParam` entoure de `"` si `[,:;]` mais
n'échappe/ne rejette pas les `"` internes ; `joinCalAddresses` quote
systématiquement sans échapper. Un displayName de participant contenant
`x";EVIL=1` (venant du serveur via un contact ou saisi) casse la structure du
paramètre → injection de paramètres arbitraires dans ATTENDEE/ORGANIZER.
Correctif : stripper les `"` des valeurs (RFC n'autorise pas l'échappement).

### S3-5 — Parsing XML des réponses DAV par regex (moyenne, confirmé — robustesse/interop)

`caldav.ts` — `splitResponses` exige le préfixe littéral `<d:response` ;
`<d:href>` idem, alors que d'autres extractions sont préfixe-agnostiques
(`<\w+:calendar-data`). Les serveurs CalDAV ne sont pas tenus d'utiliser le
préfixe `d:` (Radicale utilise des préfixes générés, Baikal varie). L'app est
orientée Nextcloud (qui émet `d:`), donc impact interop principalement — mais
CDATA dans displayname/calendar-data casse aussi l'extraction. Aucun impact
sécurité direct (pas d'injection exécutable), mais parsing différentiel =
surface d'attaque logique. Recommandation : parser XML réel avec une lib
sûre et configurée (fast-xml-parser sans entités externes) ou durcir les
regexes par préfixe agnostique + tests sur fixtures multi-serveurs.

### S3-6 — sync-token interpolé non échappé dans le XML de requête (basse, confirmé)

`caldav.ts:134` — `<d:sync-token>${token}</d:sync-token>` : le token vient du
serveur (donc un serveur hostile s'injecterait lui-même — menace quasi nulle)
mais pattern dangereux si la source du token change. Correctif trivial :
`encodeXmlEntities` à l'insertion.

### S3-7 — fetch subscriptions sans maxBodyBytes (moyenne, confirmé — aussi E2)

`caldav.ts:365` — le fetch d'un feed ICS externe (URL contrôlée par quiconque
a partagé le lien webcal à l'utilisateur) n'a pas de limite de taille :
mémoire native + bridge base64 non bornés. Un flux hostile/mal configuré peut
crasher l'app (OOM). Correctif : `maxBodyBytes` (ex. 10-20 Mo) + message dédié.
Note : la taille des réponses multiget de synchro n'est pas bornée non plus,
mais batchée à 50 objets — risque moindre.

### S3-8 — Surface WebView/Leaflet : HTML embarqué + tuiles réseau (à vérifier, moyenne)

`src/features/map/utils/leafletAssets.ts` — Leaflet 1.9.4 complet inliné dans
une WebView (fichier de ~140 Ko de JS). À vérifier : `injectedJavaScript`,
origine des tuiles (cleartext ?), données d'événement interpolées dans le HTML
(injection XSS dans la webview si un titre/lieu contient du HTML). Voir
analyse détaillée dans la section WebView ci-dessous si confirmée.

### S3-9 — XSS WebView carte : label d'événement injecté dans le HTML (HAUTE, confirmé)

`src/features/map/utils/mapHtml.ts` — deux vecteurs confirmés :

1. **`var data = ${data};` (l.326)** : `data = JSON.stringify({label, ...})`
   embarqué brut dans `<script>`. JSON.stringify n'échappe pas `/` — un label
   contenant `</script><script>…` ferme le bloc et exécute du JS arbitraire
   dans la WebView.
2. **`chrome-bar-title` (l.303)** : `${escapeJsString(label)}` en contexte
   HTML — or `escapeJsString` n'échappe que `\` et `'`, pas `<`/`>`/`&` :
   injection HTML directe.

Le label = texte de localisation d'un événement — **donnée contrôlée par le
serveur ou par un tiers** (calendrier partagé, subscription ICS publique,
invitation reçue). Scénario d'attaque réel : un événement partagé avec une
location piégée exécute du JS quand la victime ouvre la carte. Impact :
exécution JS dans le contexte WebView, accès au bridge postMessage
(aujourd'hui limité à close/openMaps), beacon réseau/tracking, persistance
potentielle si la surface s'étend.

Correctifs : encoder `<` en `\u003c` dans le JSON embarqué (ou passer le
label uniquement via postMessage), utiliser `escapeAttr`/`escapeHtml` pour
le contexte HTML, ajouter une CSP `<meta http-equiv="Content-Security-Policy">`
restreignant aux origines tuiles OSM, réduire `originWhitelist`.
