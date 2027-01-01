# Décisions produit

## 2026-11-15 : police de l'interface

- **Question** : par quelle police remplacer Inter, jugée pas satisfaisante (un essai Space Grotesk / Instrument Serif / Instrument Sans / IBM Plex Mono avait déjà été abandonné au profit d'Inter).
- **Options envisagées** :
  - Geist : sans-serif nette et technique, plus de caractère qu'Inter, chiffres bien alignés.
  - Manrope : plus ronde et chaleureuse, très lisible en petit, rendu moins technique.
  - Chakra Petch pour les titres et pseudos, Geist pour le texte : rendu le plus « esport ».
- **Choix** : Geist partout, une seule famille.
- **Pourquoi** : l'utilisateur garde une interface sobre et lisible comme avec Inter, avec plus de personnalité, et des LP / winrates qui s'alignent en colonne (chiffres tabulaires). La police est embarquée dans l'app : elle s'affiche aussi hors ligne, sans dépendre de Google Fonts.

## 2026-11-15 : rangement et protection des sessions Riot sauvegardées

- **Question** : les sessions Riot (jetons de connexion) étaient rangées d'après le pseudo et stockées en clair. Un changement de Riot ID détachait la session du compte, et deux pseudos proches pouvaient partager le même dossier, donc charger le mauvais compte.
- **Options envisagées** : garder le pseudo comme nom ; utiliser l'id du compte ; utiliser une clé aléatoire propre au compte. Pour le chiffrement : rien, ou le coffre Windows (DPAPI).
- **Choix** : clé aléatoire par compte (l'id ne suffit pas, car en dev la base diffère mais le dossier de sessions est le même), sessions chiffrées avec DPAPI. Les anciens dossiers sont migrés et chiffrés automatiquement au premier lancement de la nouvelle version.
- **Effets pour l'utilisateur** : renommer un compte ne lui fait plus perdre sa session ; supprimer un compte supprime aussi sa session ; ajouter deux fois le même compte est refusé. Contrepartie : les sessions ne sont lisibles que depuis la même session Windows (il faudra les ressauvegarder après une réinstallation de Windows).

## 2026-11-15 : protection de la clé de chiffrement et des données de comptes

- **Question** : la clé qui chiffre les identifiants (`.savana_key`) était en clair à côté de la base, et la base était réécrite sans protection contre un crash.
- **Options envisagées** : laisser la clé en clair ; la sceller avec le coffre Windows (DPAPI). Pour la base : écriture directe ou écriture atomique.
- **Choix** : clé scellée par DPAPI dans l'app installée (`.savana_key.sealed`, l'ancienne clé en clair est supprimée après vérification) ; écriture atomique de `smurfs.db` ; suppression des colonnes et de la route `/api/tokens` qui ne servaient plus.
- **Effets pour l'utilisateur** : copier le dossier `%AppData%/Savana` ne suffit plus à lire les mots de passe, et un crash pendant une sauvegarde ne corrompt plus la base. Contrepartie : après une réinstallation de Windows, les mots de passe ne sont récupérables que via un export fait avant.

## 2026-11-15 : clé API Riot chiffrée sur disque

- **Question** : la clé API Riot saisie dans l'app (`.riot_api_key`) restait en clair dans `%AppData%/Savana`.
- **Choix** : la chiffrer avec la clé de la base, elle-même scellée par DPAPI. L'ancienne clé en clair est rechiffrée automatiquement au premier lancement.
- **Effets pour l'utilisateur** : rien ne change à l'usage. Après une réinstallation de Windows, il faudra ressaisir la clé API.

## 2026-11-15 : export protégé par mot de passe

- **Question** : l'export JSON contenait les identifiants Riot de tous les comptes en clair.
- **Options envisagées** : export en clair ; export sans identifiants ; identifiants chiffrés avec un mot de passe choisi à l'export.
- **Choix** : mot de passe obligatoire à l'export (saisi deux fois), redemandé à l'import, avec une nouvelle tentative possible en cas d'erreur. Le reste du fichier (rangs, stats, amis, préférences) reste lisible. Les anciens exports sans mot de passe s'importent toujours.
- **Effets pour l'utilisateur** : un fichier d'export perdu ou partagé ne révèle plus les identifiants, et il reste utilisable sur une autre machine ou après une réinstallation de Windows. Contrepartie : un mot de passe oublié rend le fichier inimportable.

## 2026-11-15 : découpage des données Riot (rang, stats par mode, cache des parties)

- **Question** : les stats étaient découpées par période (toujours « 30 jours » en dur) et par queue, avec un filtre « All » qui mélangeait ARAM, Arena et normales, un plafond de 20 parties qui faisait de « 30 jours » en réalité « 20 dernières parties », et un modèle différent pour les amis. Chaque actualisation retéléchargeait les mêmes parties.
- **Besoin exprimé** : voir le rang, et des infos propres au mode choisi, sans mélange.
- **Options envisagées** :
  - Rang + KDA / rôle / champions du mode choisi, calculés sur ses dernières parties, avec un cache des parties.
  - Rang seul : une requête par compte, mais plus de KDA, de rôle ni de champions.
  - Rang + plus de modes (ARAM, Arena, normales), chacun avec ses stats.
- **Choix** : rang + KDA / rôle / champions du mode choisi. Le filtre ne propose plus que SoloQ et Flex ; la notion de période disparaît ; les stats portent sur les 20 dernières parties du mode (indiqué au survol de la carte). Les deux modes sont calculés à chaque actualisation, donc changer de filtre est instantané. Les amis suivent exactement le même modèle (mémoire du rang, Riot ID suivi, winrate de la saison comme sur les cartes de comptes).
- **Effets pour l'utilisateur** : plus de chiffres mélangés entre modes ; une actualisation de 10 comptes passe d'environ 5 minutes à environ 1 minute, car seules les nouvelles parties sont téléchargées ; une erreur de l'API (clé expirée) n'efface plus ni le rang ni les stats. Contrepartie : la première actualisation après la mise à jour télécharge jusqu'à 40 parties par compte (quelques minutes), et les stats ARAM / Arena / normales ne sont plus disponibles.

## 2026-11-16 : Ctrl+U / Ctrl+P hors focus

- **Question** : pendant la connexion manuelle, le focus est sur le Riot Client, donc les raccourcis de copie de l'username et du mot de passe ne marchaient pas sans revenir cliquer dans Savana.
- **Options envisagées** : raccourcis globaux en permanence ; raccourcis globaux seulement pendant que le dialogue d'identifiants est ouvert ; autre combinaison de touches (Ctrl+Alt+U...).
- **Choix** : Ctrl+U / Ctrl+P globaux, actifs uniquement tant que le dialogue d'identifiants est ouvert.
- **Pourquoi** : l'utilisateur garde les mêmes touches qu'il connaît, utilisables depuis le Riot Client. Le reste du temps, Ctrl+P (imprimer) et Ctrl+U restent libres pour les autres applications.

## 2026-12-21 : contexte partagé entre agents IA

- **Question** : où ranger les règles et les décisions du dépôt pour que tous les outils d'IA les lisent, pas seulement Claude Code ?
- **Choix** : `AGENTS.md` devient la source unique (règles et commandes), `CLAUDE.md` ne fait que l'importer, et le journal des décisions passe de `docs/` à la racine (`DECISIONS.md`).
- **Pourquoi** : une seule copie à tenir à jour, visible dès la racine. `docs/` étant publié par GitHub Pages, les décisions n'y figurent plus.

## 2026-12-29 : réglages LoL appliqués à la demande

- **Question** : Riot stocke raccourcis, interface, caméra et son par compte. À chaque changement de compte, il fallait donc tout refaire.
- **Options envisagées** : mettre `PersistedSettings.json` en lecture seule (écarté : plus aucun réglage ne s'enregistre) ; appliquer automatiquement les réglages d'un compte modèle à chaque connexion, avec exclusion et restauration (essayé le même jour, puis remplacé) ; un bouton.
- **Choix** : rien ne s'écrit dans LoL sans clic. « Enregistrer les réglages de ce compte » crée un jeu unique, « Mes réglages ». « Appliquer mes réglages » l'écrit sur le compte connecté. « Remettre » réécrit d'anciens réglages sur le compte dont ils viennent.
- **Raison** : demande de Mathis : « j'aimerais que juste on ait un bouton pour appliquer les trucs. Et j'aimerais qu'on puisse garder en mémoire les anciennes touches et donc pouvoir le remettre aussi à la demande. »
- **Inclus et exclus** : raccourcis, interface, caméra, souris et son en jeu. Les runes, sets d'objets, graphismes, résolution, micro et autres réglages propres à la machine ne sont jamais copiés. Un raccourci propre à un champion et absent de « Mes réglages » est vidé, pour reprendre le raccourci général.
- **Anciens réglages** : l'état du compte est gardé avant chaque écriture, y compris une remise en place, donc tout est réversible. L'état d'origine n'est jamais réécrit ni supprimé ; au-delà, les 20 derniers sont gardés par compte. « Mes réglages » garde aussi ses 20 versions précédentes.
- **Protections** :
  - Sauvegarde impossible : aucune écriture.
  - Écriture seulement hors partie (phase `None` ou `Lobby`), 5 s après la connexion, car le client peut servir un instant les réglages du compte précédent.
  - Changement de compte en cours de route : l'opération s'arrête.
  - Relecture après écriture : un réglage refusé par LoL est compté et signalé.
  - `PersistedSettings.json` déjà en lecture seule : signalé, et écritures bloquées.
- **Identification** : le PUUID de la base dépend de la clé d'API Riot, et rien ne garantit qu'il soit le même que celui du client. Savana compare donc le PUUID, puis le Riot ID, et retient ensuite le PUUID du client pour survivre aux renommages. Un compte absent de Savana n'est jamais modifié.
- **Plusieurs bases sur le même poste** : la version de dev, la version installée et les utilisateurs Savana locaux partagent le dossier `lol-settings`. Chacun a ses propres « Mes réglages » ; ceux des autres sont ignorés, sans être effacés. Seuls les anciens réglages, rangés par compte LoL, sont communs.
- **Version d'essai** : ses sauvegardes sont reprises, et son compte modèle devient « Mes réglages ». Ses fichiers restent en place.

## 2026-12-29 : interface refaite en liste

- **Question** : quelle interface pour remplacer les cartes, la barre latérale et le style « éditorial » ?
- **Raison** : l'ancienne interface, toute l'application, ne plaisait pas à Mathis. Mathis a choisi la direction « liste » sur maquettes.
- **Choix** : une ligne par compte, un panneau à droite pour le compte sélectionné, une seule barre en haut qui sert aussi de barre de titre. Charte dans `docs/DESIGN.md`.
- **Effets pour l'utilisateur** :
  - Plus de carte qui se retourne : identifiants et notes se modifient dans le panneau, avec un bouton pour enregistrer.
  - Le bouton de la ligne dit l'état : « Se connecter », « Connecté » (seulement si le client LoL le confirme) ou « Session à refaire » (absente ou refusée par Riot, voir la décision du 2027-01-01).
  - Les réglages LoL suivent le compte sélectionné et ne s'écrivent que s'il est connecté à LoL.
  - Une actualisation qui n'a mis à jour aucun compte affiche une erreur, au lieu d'annoncer une réussite.

## 2026-12-29 : notes des comptes dans un fichier local

- **Question** : les notes saisies n'étaient enregistrées nulle part et disparaissaient à la fermeture.
- **Options envisagées** : une colonne dans la base (écarté : la refonte ne devait pas changer la base ni le format d'export) ; un fichier local.
- **Choix** : `{userData}/notes.json`, rangé par clé de compte. Contrepartie : les notes ne sont pas dans l'export.

## 2026-12-29 : un changement de compte ouvre toujours LoL

- **Question** : après un changement de compte, seul le client Riot s'ouvrait parfois, alors que Savana annonçait un succès ou abandonnait au bout de 90 secondes.
- **Choix** : Savana n'annonce le succès que lorsque la fenêtre de LoL est ouverte, et insiste tant qu'elle ne l'est pas (20 minutes au plus, pour laisser passer une mise à jour, avec un bouton « Arrêter »). Si Riot refuse la session, Savana le dit, propose de la refaire, puis ouvre LoL. « Session à refaire » ouvre aussi LoL à la fin.
- **Seule exception** : « Refaire toutes les sessions » s'arrête au client Riot, car les comptes défilent un par un.
- **Effets pour l'utilisateur** : une session n'est jugée refusée qu'après 30 secondes sans connexion, le temps que Riot la valide.

## 2026-12-29 : une actualisation finit toujours

- **Question** : « Actualiser » pouvait tourner sans fin, ou se relancer toutes les 5 minutes sur des joueurs à jour ou en échec.
- **Choix** : l'actualisation automatique saute les comptes et les amis actualisés, ou essayés sans succès, depuis moins de 10 minutes. Une requête à Riot attend 15 secondes au plus. Si Riot ne répond pas ou limite encore les requêtes après une attente, Savana arrête de l'interroger au moins une minute et garde les données connues.
- **Effets pour l'utilisateur** : le bouton « Actualiser » reprend toujours tout. Un compte pour lequel Riot n'a rien donné garde son ancienne date.

## 2026-12-29 : jamais la session d'un autre compte

- **Question** : une session pouvait être enregistrée sous le mauvais compte, ou remplacée alors que personne n'était connecté.
- **Choix** : personne de connecté, ou un autre compte de Savana connecté : refus, la session existante reste. Compte que Savana ne reconnaît pas : elle montre le pseudo connecté et le compte visé, puis demande. Dans « Refaire toutes les sessions », elle ne l'enregistre pas et le dit dans le bilan.
- **Pourquoi demander au lieu de refuser** : un pseudo changé depuis peu, sans clé Riot API valide, rend un compte légitime impossible à reconnaître.

## 2026-12-29 : une seule Savana ouverte à la fois

- **Question** : lancée deux fois, chaque fenêtre gardait sa copie de la base, et la dernière à écrire effaçait les changements de l'autre.
- **Choix** : un second lancement ramène la fenêtre déjà ouverte au premier plan. La version de développement, qui a sa propre base, peut tourner à côté.

## 2026-12-29 : une copie de la dernière base valide

- **Question** : un fichier de base vide était pris pour une première utilisation (comptes perdus sans message), et un fichier abîmé empêchait Savana de s'ouvrir, sans explication.
- **Choix** : à chaque lancement, Savana vérifie la base puis en garde une seule copie, `smurfs.db.bak`. Une base sans compte ne remplace jamais cette copie. Si la base est illisible, Savana le dit et propose de reprendre la copie, sans rien changer avant l'accord. Le fichier abîmé est mis de côté, pas effacé.
- **Effets pour l'utilisateur** : au pire, il perd les changements faits depuis le dernier lancement.

## 2026-12-29 : un import n'efface rien

- **Question** : importer un ancien export effaçait des identifiants, remplaçait des rangs récents, et créait des doublons si la clé Riot API avait changé.
- **Choix** : pour un compte ou un ami déjà connu, le rang et les stats du fichier ne sont pris que s'ils sont plus récents. Un identifiant du fichier remplace l'actuel, sauf s'il est vide. L'ordre de la liste ne change pas, les nouveaux comptes vont à la fin. Si l'import échoue, rien n'est changé.

## 2026-12-29 : une clé illisible arrête Savana

- **Question** : quand Windows n'ouvrait pas la clé scellée, Savana en créait une autre. Les identifiants semblaient vides, et pouvaient être effacés pour de bon.
- **Choix** : Savana ne démarre pas, explique pourquoi et propose de réessayer. Aucune clé n'est créée si une clé scellée existe. Si Windows a été réinstallé, le message dit quel fichier déplacer pour repartir avec les comptes, sans les identifiants.
- **Un identifiant illisible** est signalé, gardé tel quel tant qu'il n'est pas saisi à nouveau, et bloque l'export, qui serait incomplet.

## 2026-12-30 : LoL est demandé à Riot comme avec son bouton « Jouer »

- **Question** : après un changement de compte, seul le client Riot s'ouvrait. Riot peut désactiver à distance le lancement automatique : il ignore alors la ligne de commande, et la renvoyer ne fait que ramener sa fenêtre devant.
- **Choix** : une fois le compte connecté, Savana demande LoL à l'API locale de Riot. La ligne de commande ne sert plus qu'à ouvrir Riot. Une demande acceptée n'est jamais répétée, sauf si LoL ou Riot se ferme, pour ne pas lancer LoL deux fois pendant une mise à jour.
- **Effets pour l'utilisateur** : si Riot refuse pendant une minute, Savana le dit et propose de cliquer sur « Jouer » dans Riot.

## 2027-01-01 : LoL qui se referme aussitôt est relancé en quelques secondes

- **Question** : lors d'un essai réel, LoL s'est refermé dès son démarrage et Riot est resté en arrière-plan, où il n'écoute plus les demandes. LoL n'est arrivé qu'après 65 secondes.
- **Choix** : Savana reconnaît cet état en 4 secondes, réveille Riot en relançant son programme, puis redemande LoL. Trois relances au plus, de plus en plus espacées. Si Riot ne se réveille pas en 20 secondes, il est fermé et rouvert une seule fois.
- **Effets pour l'utilisateur** : la barre d'état dit que LoL s'est refermé et que Savana le relance. S'il se referme à chaque fois, Savana s'arrête et le dit. Un journal local (`launch.log`, sans nom de compte ni identifiant) garde les étapes pour comprendre un échec.
- **Pas encore prouvé avec le vrai Riot depuis Savana** : que relancer son programme sans argument le réveille, et ce que répond son API quand il dort. Les mesures publiques du projet `Crauzer/ritoclient` vont dans ce sens (services absents, réveil en moins de 3 secondes), d'où la fermeture de secours. La raison pour laquelle LoL se referme au premier démarrage reste inconnue.

## 2027-01-01 : une vieille session reste utilisable

- **Question** : après 7 jours, la ligne ne proposait plus que « Session à refaire », alors que la session marche parfois encore et que rien ne permet de le savoir à l'avance.
- **Options envisagées** : allonger le délai ; tester la session auprès de Riot avant de l'afficher (écarté : on n'interroge pas ses serveurs avec les jetons) ; laisser essayer et ne retenir que les vrais refus.
- **Choix** : « Se connecter » reste disponible quel que soit l'âge, affiché discrètement après 7 jours (« Session de 12 jours »). « Session à refaire » n'apparaît que sans session, ou si Riot a refusé celle-ci. Le refus est retenu après un redémarrage et s'efface dès que la session est réenregistrée ou que LoL s'ouvre avec elle. Elle peut encore être essayée depuis le panneau du compte.
- **Ce qui n'est pas un refus** : Riot muet, LoL qui se ferme, délai dépassé, arrêt, PC sans Internet, ou compte connecté puis déconnecté par Riot.
- **Session renouvelée** : Riot peut remplacer ses jetons à chaque usage, et la copie de Savana restait l'ancienne. Une fois LoL ouvert, Savana suit le fichier de Riot pendant une minute et met sa copie à jour, seulement si LoL confirme que c'est le bon compte. Au moindre doute, l'ancienne copie reste.
- **Limites** : un renouvellement plus tard dans la partie ou à la fermeture de Riot n'est pas repris. Le moment où Riot écrit son fichier n'a pas été vérifié sur un vrai compte.
- **« Refaire toutes les sessions »** garde son périmètre : tous les comptes, en essayant d'abord la session enregistrée, même vieille ou refusée.

## 2027-01-01 : réglages LoL modifiables dans Savana, et automatiques si on le veut

- **Question** : « Mes réglages » ne pouvaient qu'être copiés depuis un compte, puis appliqués d'un clic compte par compte. Revoit la décision du 2026-12-29.
- **Options envisagées** : garder le clic seul ; tout appliquer automatiquement ; une page modifiable avec le choix entre les deux.
- **Choix** : un troisième onglet, « Réglages LoL », montre et modifie « Mes réglages ». Le clic reste le défaut. L'automatique est une option, désactivée au départ : elle concerne tous les comptes sauf ceux qu'on exclut, à chaque connexion et peu après chaque changement, toujours hors partie.
- **Pourquoi** : Mathis a validé la page sur maquette. L'automatique imposé avait été écarté le 29/12, mais avec beaucoup de comptes le clic répété est pénible : chacun choisit.
- **« Remettre » exclut le compte** : avec l'automatique actif, la connexion suivante effacerait aussitôt ce qu'on vient de remettre. Savana exclut donc ce compte, le dit, et l'interrupteur du panneau ou de la page le réinclut.
- **Une seule ancienne version par série** : les changements sont enregistrés aussitôt, mais une version n'est créée qu'à l'application. Sinon vingt clics videraient les 20 versions gardées.
- **Échec automatique** : un message, puis un nouvel essai à la prochaine connexion ou au prochain changement, jamais en boucle.
- **Rien de deviné** : libellés, choix et bornes viennent des fichiers publics du client LoL (sources dans `electron/lolSettings/catalog.cjs`). Un réglage sans source, inconnu ou propre à un champion se voit dans « Autres » sans pouvoir être modifié.
- **Touches** : LoL enregistre la touche physique avec son nom américain. Sur un clavier AZERTY, « A » s'écrit donc `[q]` et s'affiche « A ».
- **Doublons** : le client LoL retire en silence l'ancienne touche. Savana signale les deux lignes et n'applique rien tant que le doublon reste.
- **Pas encore vérifié avec un vrai LoL** : l'effet en jeu de chaque réglage modifié.

## 2027-01-01 : moins de texte à l'écran

- **Question** : l'application expliquait trop, l'essentiel se perdait dans les phrases d'aide.
- **Choix** : une aide n'apparaît que si elle sert maintenant. Actualiser et Options deviennent des icônes, les confirmations tiennent en une phrase, la visite passe de 6 à 4 étapes. Règles dans `docs/DESIGN.md`, section Texte.
- **Ce qui reste écrit** : étiquettes des champs, raison d'un bouton inactif, marche à suivre après une erreur, effet définitif d'une suppression, fermeture de Riot et LoL.

## 2027-01-01 : supprimer les explications plutôt que les raccourcir

- **Question** : des phrases courtes restaient inutiles, et l'état d'un bouton inactif occupait une ligne permanente.
- **Choix** : trois cas seulement justifient un texte (section Texte de `docs/DESIGN.md`), ce qui remplace la règle précédente. La raison d'un bouton inactif passe au survol, les réussites déjà visibles ne sont plus annoncées, et « Automatique » disparaît du panneau quand le mode automatique est coupé.
- **Visite** : une seule carte au premier lancement, « Ne te déconnecte jamais dans Riot », la seule chose impossible à deviner. « Revoir la visite guidée » quitte le menu Options.
