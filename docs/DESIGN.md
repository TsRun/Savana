# Savana : système de design

Ce fichier est le contrat : toute interface le respecte. Les jetons et les styles partagés sont dans `src/style.css`, qui fait foi pour les valeurs.

## Direction

Une liste, pas des cartes. Savana sert à trouver un compte et à s'y connecter : l'écran montre tous les comptes d'un coup, une ligne chacun, et le détail d'un seul à droite. Fond gris sombre neutre, peu de couleur, aucune décoration. Une couleur porte toujours une information.

## Structure

- **Barre du haut** (`TopBar`, 56 px) : la seule barre. Logo, onglets, recherche, SoloQ/Flex, Actualiser et Options (icônes seules), Ajouter, boutons de fenêtre. Elle sert de barre de titre déplaçable. Recherche, file, Actualiser et Ajouter agissent sur l'onglet ouvert ; l'onglet « Réglages LoL » ne garde que la recherche.
- **Liste** (`AccountRow`, `FriendsView`) : emblème de rang de 44 px, puis des colonnes à deux lignes (valeur, précision en dessous).
- **Panneau** (`AccountPanel`, 336 px) : tout ce qui concerne le compte sélectionné. La modification se fait sur place, sans fenêtre. Les actions sur la session et la suppression restent visibles en bas.
- **Réglages LoL** (`LolSettingsView`, 1240 px au plus) : actions en haut, état à côté du titre, puis l'automatique, puis les catégories à gauche et une ligne par réglage à droite (`LolSettingsRow`). Chaque changement s'enregistre seul. La ligne dit sa valeur d'avant et propose « Annuler » tant qu'il n'est pas appliqué. Ce qu'on ne peut pas modifier est dans des groupes repliés.
- **Fenêtres** (`AppDialog`) : `<dialog>` natif, 440 px, seulement pour ajouter ou confirmer.

L'interface tient sans débordement de 1100 x 700 (taille minimale) à 1920 x 1080. Les noms longs sont coupés par des points de suspension.

## Couleurs

| Jeton | Usage |
|---|---|
| `--bg` | Fond de la liste, fond des champs |
| `--surface` | Barre du haut, panneau, fenêtres |
| `--surface-active` | Onglet actif, boutons neutres, menus |
| `--row-hover`, `--row-selected` | Ligne survolée, ligne sélectionnée |
| `--line` | Séparateurs |
| `--text` | Noms, valeurs |
| `--text-soft`, `--text-quiet` | Texte courant, icônes |
| `--text-muted` | Précisions, en-têtes de colonnes, étiquettes |
| `--text-strong` | Onglet actif, survol du bouton principal |
| `--green`, `--green-text`, `--green-bg` | Se connecter, compte connecté, réussite, focus |
| `--amber`, `--amber-line` | À faire : session à refaire (absente ou refusée, jamais seulement vieille), données vieillies |
| `--red`, `--red-bg` | Erreur, suppression |

- Taux de victoire : vert à partir de 55 %, rouge sous 50 %, neutre entre les deux.
- La couleur ne porte jamais seule l'information : un texte la dit aussi.
- Texte sur fond : contraste d'au moins 4,5. Un nouveau gris se vérifie sur `--bg`, `--surface` et `--row-selected`.

## Texte

- Police Geist partout, chiffres tabulaires. 14 px pour le texte, 12,5 px pour les précisions, 13 px pour les aides, graisses 400 à 600.
- Français, tutoiement, casse normale. Pas de majuscules espacées ni d'emoji.
- Une action garde le même nom partout, du bouton au message de confirmation : « Se connecter », « Refaire la session », « Effacer la session », « Supprimer le compte », « Se déconnecter de Riot ».
- Un texte qui n'est ni un nom, ni une valeur, ni un bouton reste seulement dans l'un de ces cas :
  1. une erreur, avec quoi faire ;
  2. une perte ou une coupure que le titre et le bouton n'annoncent pas ;
  3. une action à faire hors de Savana, impossible à deviner.
- Sinon il disparaît. Si le titre peut porter l'information, elle va dans le titre.
- Un bouton inactif garde sa raison dans son `title` (survol et lecteurs d'écran), jamais en ligne permanente.
- Un message de réussite seulement si rien d'autre ne le montre à l'écran (export terminé, clé enregistrée).
- L'étiquette d'un champ est toujours écrite, jamais remplacée par un placeholder.

## Composants

- **Boutons** : `.btn` avec `.btn-main` (clair, action principale de la zone, une seule), `.btn-go` (vert, se connecter), `.btn-plain` (neutre), `.btn-danger` (suppression). `.btn-text` pour les actions secondaires, `.btn-icon` pour une icône seule, toujours avec un `aria-label` et une infobulle (`title`, ou `data-tip` dans la barre du haut, visible aussi au clavier).
- **Champs** : `.field` et `.field-box`, étiquette visible au-dessus. Un mot de passe n'est chargé et affiché qu'après un clic.
- **Interrupteurs** : `AppSwitch` pour un choix qui prend effet tout de suite, toujours relié à un libellé visible.
- **Touches** : un bouton montre la touche telle qu'elle est imprimée sur le clavier. Un clic attend la suivante, Échap annule, la croix la retire. Un doublon est écrit sur les deux lignes, avec de quoi le résoudre.
- **Icônes** : `AppIcon`, au trait, dans la couleur du texte voisin.
- **Menu Options** : flèches, Échap et retour du focus sur le bouton.
- **Confirmations** : `useConfirm`, jamais `confirm()` ni `alert()`. Le titre nomme l'objet, le bouton reprend l'action. Une suppression place le focus sur « Annuler ».
- **Messages** : `useToasts`, en bas à gauche. Ils passent sous les fenêtres : une erreur de fenêtre s'affiche dans la fenêtre.
- **Listes vides** : `EmptyState`, un titre et l'action pour en sortir.

## Rayons, ombres, niveaux

- Rayons : `--radius-s` (icônes), `--radius` (champs), `--radius-m` (boutons, lignes), `--radius-l` (fenêtres).
- `--shadow-pop` uniquement pour ce qui flotte : menu, messages, fenêtres, visite.
- `--z-menu`, `--z-status`, `--z-toast`, `--z-tour`. Les `<dialog>` passent au-dessus sans z-index.

## Clavier et mouvement

- Tout se fait au clavier, y compris l'ordre des comptes (Alt + flèches). Un seul style de focus : `--focus-ring`.
- Transitions de couleur courtes (`--speed`), rien qui se déplace ni grossit au survol. `prefers-reduced-motion` coupe les animations.

## À ne pas faire

- Couleur, ombre ou z-index en dur hors de `src/style.css`.
- Redéfinir `.btn`, `.field-box` ou les fenêtres dans un composant.
- Dégradé, halo, carte dans une carte, badge décoratif.
