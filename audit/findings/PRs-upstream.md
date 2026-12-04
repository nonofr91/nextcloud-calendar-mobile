# Audit transverse — deltas des PRs upstream ouvertes

Méthode : diff de chaque PR vs `origin/dev`, grep patterns à risque + lecture
ciblée des chemins sensibles. Toutes les PRs sont de nonofr91 (travail fork
porté upstream).

## Revues détaillées

### #303 feat/attachment-upload (3 872 lignes) — solide, 2 notes

**Positif vérifié** : limite d'upload MAX_ATTACHMENT_BYTES au picker (stat du
fichier sans bufferiser quand `asset.size` manque — pattern correct) ;
`If-None-Match: *` + retry suffixe pour les races de conflit d'upload ;
rejet des segments `..` dans `ownDavPath` ; encodePath par segment ; cleanup
des fichiers orphelins si l'update de l'event échoue après upload ; partage
public optionnel aligné sur l'app web.

- **PR303-1 (basse)** : les fichiers jusqu'à 10 Mo transitent entièrement en
  base64 en mémoire JS + bridge natif (×3-4 inflation). Acceptable à 10 Mo,
  mais documenter la borne ; si elle monte un jour il faudra un upload
  streaming natif.
- **PR303-2 (basse)** : `console.warn('[attachments] DAV listing failed', dir)`
  logge des chemins DAV — cohérent avec le style du projet, à inclure dans le
  scrub global S1-2.

### #226 caldav-invitations + #408 tentative-rendering — sain

**Vérifié** : la réponse à invitation modifie PARTSTAT via le serveur (le
fan-out iMIP est fait côté serveur, pas le client) → pas de relais de spam
possible côté client. La copie reply est exclue des calendriers partagés avec
commentaire justifiant. `patchByUid(..., { trackPending: false })` avec
justification exacte du piège pending — très bien. Parsing invitations passe
par le parseur ICS borné commun.

- **PR226-1 (info)** : la suppression d'inbox (`DELETE` après réponse) logge
  le status — neutre.

### #456 deletion-durability — sain

Journal de suppressions en table watermelon dédiée + replay borné avec retry
schedulé, migration schema dédiée. Cohérent avec l'architecture existante.
Pas de finding.

### #449 event-timezone — sain

Génère des blocs VTIMEZONE conformes (règle projet respectée), tests DST
explicites wall-time vs UTC (le piège classique est couvert par tests).
TZID issu du picker — source contrôlée.

### #447 attendee-avatars — sain avec note

Avatars fetchés via trustedFetch avec auth — les URLs d'avatars sont celles du
serveur du compte (user@host principal), pas d'URLs arbitraires externes :
pas de risque de tracking tiers. `useContactAvatar`/`useAvatar` sans
annulation au unmount (voir E3-2).

### #439 trash-bin, #438 talk-extended — rien de sensible détecté

Patterns greppés sans remontée notable (hors fixtures de test).

### #457/#450/#451/#453/#454/#455 — revue rapide

Petits deltas déjà mergés en substance côté fork ou fixes bornés ; rien de
sensible. #453 (widget multiday) touche au rendu widget natif — vérifier la
hauteur des rows (216 lignes, majoritairement layout).

## Conclusion transverse

**Aucune régression sécurité/perf introduite par les PRs ouvertes n'a été
détectée.** Le niveau d'ingénierie des deltas est homogène avec le socle
(limites de taille, guards pending, cleanup). Les findings majeurs de cet
audit (XSS webview, foldLine UTF-8, regex ICS, redirections TLS) sont dans le
**socle dev**, pas dans les PRs.
