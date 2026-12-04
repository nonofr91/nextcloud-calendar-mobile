# S4 — Protection des données locales & surface plateforme

## Positif

- Bug report diagnostics privacy-safe par construction (`bugReport.ts` :
  compteurs et versions uniquement, pas d'URL serveur/username/contenu).
- Widgets `exported="false"` dans le manifest.
- Les fichiers XML de règles backup `secure_store_backup_rules` sont générés
  par le plugin expo-secure-store au prebuild — SecureStore exclu des backups
  (vérifier leur présence effective au build — absent du repo car généré).
- Cache attachments et partage ICS : TTL 1 h + prune, noms de fichiers
  sanitisés (unicode-aware, sans traversal).

## Findings

### S4-1 — WatermelonDB SQLite en clair + incluse dans les backups cloud (moyenne-basse, confirmé)

Toute la base événements (contenu personnel détaillé : titres, descriptions,
participants, lieux) est en SQLite non chiffrée. Points de nuance :
- **sur device** : protégée par le sandbox Android — le chiffrement SQLCipher
  n'ajouterait de valeur que contre un attaquant physique post-déverrouillage
  ou root ; coût perf non trivial. Décision documentée recommandée plutôt que
  chiffrement systématique.
- **dans les backups** : `allowBackup=true` + les règles n'excluent que
  SecureStore → la base SQLite (et MMKV) **part dans les backups Google Drive
  chiffrés côté client seulement si le device les chiffre** (Android backups
  sont chiffrés en transit/au repos mais restaurables sur un autre appareil du
  compte Google). Conséquence : les événements migrent avec l'utilisateur (feature!)
  mais sortent du device vers le cloud Google — les utilisateurs de Nextcloud
  choisissent souvent l'auto-hébergement justement pour éviter ça.
  Recommandation : évaluer l'exclusion de la base events des backups (règle
  `fullBackupContent`) ou documenter le choix + le rendre explicite dans les
  réglages. Note : les credentials eux-mêmes sont exclus (SecureStore).

### S4-2 — Snapshots widget en MMKV app-group non chiffré (info-basse, confirmé)

`widgetStore.ts` — titres/horaires/lieux des événements à venir copiés dans
MMKV partagé avec les widgets (`group.com.soluce.nextcloud-calendar`). Par
design (les widgets doivent y accéder), mais ces données deviennent visibles
sur l'écran d'accueil — y compris potentiellement écran verrouillé selon
l'Android/lanceur. Informationnel : documenter dans la privacy note.

### S4-3 — Surface d'intent ICS import (moyenne, à mitiger)

`AndroidManifest.xml` — intent-filters `VIEW`/`SEND` sur `.ics`/`text/calendar`
avec `exported=true` (requis pour l'import système) : **n'importe quelle app
peut pousser un ICS arbitraire** au parser. Le parsing ICS est ical.js (audité :
bornes récurrence présentes) — vérifier : (1) limite de taille du fichier importé,
(2) le contenu n'est jamais auto-importé sans confirmation utilisateur
(prévisualisation avant ajout). À vérifier dans le flux d'import — si l'import
est direct, un ICS malveillant peut créer des événements avec alarmes/liens
piégés dans l'agenda de la victime.

### S4-4 — Permissions manifest larges (voir S1-1)

READ/WRITE_EXTERNAL_STORAGE maxSdk32 (legacy attachments picker — acceptable),
SCHEDULE/USE_EXACT_ALARM (rappels — justifié mais Play exige justification),
RECORD_AUDIO + SYSTEM_ALERT_WINDOW non justifiées (voir S1-1).

### S4-5 — QR scanner : données de login en mémoire vive (info)

Le flux QR nc-login manipule server+user+token en state React — durée de vie
courte, pas de persistance : acceptable. Le one-time-token est échangé contre
un app-password — surface correcte.
