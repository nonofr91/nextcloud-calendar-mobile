# P2 — Cycle de vie auth (passe 2, axe 4)

Sondes exécutées sur la base d'intégration `audit/integration-pass2`.

## F14 — CONFIRMÉ 🟨 : perte d'auth (401/403 persistants) = dégradation silencieuse sans surfacing

**Mécanisme** : quand un app password est révoqué ou roté côté serveur,
toutes les syncs du compte échouent en 401 — et tout est avalé :

- `useCalendarData.ts:56-57` : catch → `logger.warn`, aucun état d'erreur
  exposé à l'UI — l'utilisateur voit ses événements **figés indéfiniment**
  sans aucun signal (pas de bandeau, badge ou icône) ;
- widget background sync : warn en `__DEV__` seulement
  (`backgroundSync.ts:49`) — en production, silence total ;
- l'infrastructure de détection **existe** (`useAccountAuthStatus` valide
  les credentials et distingue 401/403='lost') mais n'est instanciée **que
  dans l'écran settings/account/[id]** — il faut que l'utilisateur y pense
  spontanément pour découvrir le problème et le formulaire de reconnexion.

**Impact** : pour une app calendrier, la pérennité des données est le cœur
de la promesse — invitations et modifications manquées sans que
l'utilisateur le sache. Le mode de défaillance exact est le pire :
l'app *semble* fonctionner.

**Correctif candidat** : surfacing proactif — détecter les échecs auth en
sync (401/403 distinct des erreurs réseau), marquer le compte (store), et
afficher bandeau/badge menant au formulaire de reconnexion. Effort S-M,
upstreamable.

## F15 — CONFIRMÉ 🟨 (design) : sync d'arrière-plan et notifications scopés au compte ACTIF uniquement

**Mécanisme** : `runBackgroundWidgetSync` ne synchronise que le compte
actif (`getActiveAccountId`, `backgroundSync.ts:24-27`) et
`readUpcomingEvents`/`readEvents` filtrent par `activeAccountId`
(`readEvents.ts:35`) — en configuration multi-comptes, les comptes non
actifs ne se synchronisent jamais en arrière-plan et **leurs événements ne
déclenchent aucune notification**. Rien ne documente cette limitation ;
l'utilisateur multi-comptes peut raisonnablement attendre des alertes de
tous ses comptes.

**Correctif candidat** : itérer la sync d'arrière-plan et la collecte
d'alertes sur tous les comptes (attention aux lanes par compte — déjà
keyed), ou documenter la limitation. Effort M — mérite décision produit
mainteneurs (comportement visible).

## F16 — COMPLÉMENT à F2 : avatars de contacts non purgés à la suppression de compte

Le cache avatar contact est correctement scopé
`avatar:contact:${accountId}:${photoUrl}` (`useContactAvatar.ts:10`), mais
`useDeleteAccount` ne supprime que `avatar:${id}` — les avatars de contacts
du compte supprimé persistent en MMKV. À ajouter au correctif de cascade F2
(scan préfixe ou index des clés). Isolation elle-même : correcte ✓.

## F17 — RÉFUTÉ : isolation pins TLS multi-comptes même hôte

Les pins sont host-scoped (modèle correct pour TLS — la confiance porte sur
le serveur, pas l'utilisateur) et `revokeHostTrustIfUnused` ne révoque que
si plus aucun compte n'utilise l'hôte. Correct par construction.
