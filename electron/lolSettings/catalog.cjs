// Catalogue des réglages LoL : où chacun se range dans la page, son libellé, son contrôle.
// Données seulement. Le calcul de la page et l'écriture d'une modification sont dans page.cjs.
//
// Sources, client LoL 16.24, fichiers publics relevés par CommunityDragon :
//   libellés         plugins/rcp-fe-lol-settings/global/fr_fr/trans.json, et pour les textes du menu
//                    en partie la table de textes française du jeu (clés options_*)
//   choix, bornes    plugins/rcp-fe-lol-settings/global/default/rcp-fe-lol-settings.js : une liste
//                    enregistre le rang du choix, un curseur va de 0 à 100 par défaut
//   deux touches     même fichier, liste des raccourcis (twoSets)
// Le client n'a pas de contrôle connu pour un réglage ? Il reste en lecture seule : on ne
// devine ni le sens d'une valeur ni ses bornes.

const CATEGORIES = [
  { id: 'keys', label: 'Touches' },
  { id: 'quick', label: 'Lancer rapide' },
  { id: 'interface', label: 'Interface' },
  { id: 'camera', label: 'Caméra et souris' },
  { id: 'sound', label: 'Son' },
  { id: 'other', label: 'Autres' }
];

// Contrôles. `scale` : valeur montrée = valeur enregistrée × scale.
const KEY = { type: 'key', slots: 1 };
const TWO_KEYS = { type: 'key', slots: 2 };
const SWITCH = { type: 'switch' };
const REVERSED = { type: 'switch', reversed: true };
const PERCENT = { type: 'range', min: 0, max: 100, step: 1, scale: 100 };
const WHOLE = { type: 'range', min: 0, max: 100, step: 1, scale: 1 };
// Le client montre 0 à 100 par pas de 5 et enregistre 0 à 20 (toShown et toStored de page.cjs)
const MOUSE_SPEED = { type: 'range', min: 0, max: 100, step: 5, mouse: true };
const choice = (...options) => ({ type: 'choice', options });
const READ_ONLY = { type: 'text' };

const SPELLS = {
  Spell1: 'Sort 1', Spell2: 'Sort 2', Spell3: 'Sort 3', Spell4: 'Sort 4',
  AvatarSpell1: "Sort d'invocateur 1", AvatarSpell2: "Sort d'invocateur 2", RoleBound: 'Quête de rôle'
};
const ITEMS = {
  Item1: 'Objet 1', Item2: 'Objet 2', Item3: 'Objet 3', Item4: 'Objet 4', Item5: 'Objet 5', Item6: 'Objet 6',
  VisionItem: 'Relique'
};
const named = (targets, name) => Object.fromEntries(Object.entries(targets).map(([target, label]) => [name(target), label]));

// Touches réservées à une façon de lancer : [début de la clé, groupe, précision du libellé, sorts, objets]
const CAST_FAMILIES = [
  ['evtNormalCast', 'Touches de lancer normal', 'lancer normal', KEY, KEY],
  ['evtSmartCast', 'Touches de lancer rapide', 'touche de lancer rapide', KEY, KEY],
  ['evtSmartCastWithIndicator', 'Touches rapides avec indicateur', 'rapide avec indicateur', KEY, KEY],
  ['evtSelfCast', 'Touches sur soi', 'sur soi', TWO_KEYS, TWO_KEYS],
  ['evtSmartPlusSelfCast', 'Touches rapides et sur soi', 'rapide et sur soi', TWO_KEYS, TWO_KEYS],
  ['evtSmartPlusSelfCastWithIndicator', 'Touches rapides et sur soi, avec indicateur', 'rapide et sur soi, avec indicateur', TWO_KEYS, KEY]
];

// [catégorie, groupe, contrôle, { 'Section.clé': libellé ou [libellé, contrôle] }, { folded, detail }]
// `detail` complète le libellé hors de son groupe (doublons, historique) : « Sort 1, lancer rapide ».
const INPUT = [
  ['keys', 'Sorts', KEY, named(SPELLS, t => `GameEvents.evtCast${t}`)],
  ['keys', 'Objets', KEY, {
    ...named(ITEMS, t => `GameEvents.evtUse${t}`),
    'GameEvents.evtUseItem7': ['Rappel', TWO_KEYS]
  }],
  ['keys', 'Déplacement et attaque', TWO_KEYS, {
    'GameEvents.evtPlayerMoveClick': 'Clic mouvement joueur',
    'GameEvents.evtPlayerAttackMoveClick': 'Clic mouvement-attaque joueur',
    'GameEvents.evtPlayerAttackOnlyClick': 'Clic attaque uniquement joueur',
    'GameEvents.evtPlayerAttackMove': 'Mouvement-attaque joueur',
    'GameEvents.evtPlayerHoldPosition': 'Tenir position joueur',
    'GameEvents.evtPlayerStopPosition': 'Stop joueur',
    'GameEvents.evtPetMoveClick': 'Déplacer familier (clic)',
    'GameEvents.evtChampionOnly': 'Cibler les champions uniquement'
  }],
  ['keys', 'Améliorer les sorts', TWO_KEYS, {
    'GameEvents.evtLevelSpell1': 'Améliorer sort 1',
    'GameEvents.evtLevelSpell2': 'Améliorer sort 2',
    'GameEvents.evtLevelSpell3': 'Améliorer sort 3',
    'GameEvents.evtLevelSpell4': 'Améliorer sort 4'
  }],
  ['keys', 'Signaux', TWO_KEYS, {
    'GameEvents.evntPlayerPingCursor': "Signal d'alerte",
    'GameEvents.evntPlayerPing': 'Alerte rapide',
    'GameEvents.evntPlayerPingCursorDanger': 'Signal Attention',
    'GameEvents.evntPlayerPingDanger': 'Signal rapide Attention',
    'GameEvents.evtPlayerPingOMW': "Signal J'arrive",
    'GameEvents.evtPlayerPingMIA': 'Signal Ennemi disparu',
    'GameEvents.evtPlayerPingRadialDanger': 'Signal Repli',
    'GameEvents.evtPlayerPingComeHere': 'Signal Aidez-moi',
    'GameEvents.evtPlayerPingPush': 'Signal Avancez',
    'GameEvents.evtPlayerPingAllIn': "Signal À l'attaque",
    'GameEvents.evtPlayerPingVisionNeeded': 'Signal Besoin de vision'
  }],
  ['keys', 'Caméra', TWO_KEYS, {
    'GameEvents.evtCameraSnap': 'Centrer caméra sur champion',
    'GameEvents.evtCameraLockToggle': 'Verrouillage caméra',
    'GameEvents.evtSelectSelf': 'Sélect. soi-même',
    'GameEvents.evtSelectAlly1': 'Sélect. allié 1',
    'GameEvents.evtSelectAlly2': 'Sélect. allié 2',
    'GameEvents.evtSelectAlly3': 'Sélect. allié 3',
    'GameEvents.evtSelectAlly4': 'Sélect. allié 4',
    'GameEvents.evtScrollUp': 'Caméra vers le haut',
    'GameEvents.evtScrollDown': 'Caméra vers le bas',
    'GameEvents.evtScrollLeft': 'Caméra vers la gauche',
    'GameEvents.evtScrollRight': 'Caméra vers la droite',
    'GameEvents.evtOnUIMouse4Pan': 'Défilement glissé',
    'GameEvents.evtDragScrollLock': 'Verrouiller défilement glissé'
  }],
  ['keys', 'Affichage et menus', TWO_KEYS, {
    'GameEvents.evtShowScoreBoard': 'Afficher les scores',
    'HUDEvents.evtHoldShowScoreBoard': 'Afficher les scores (maintenir)',
    'GameEvents.evtOpenShop': 'Ouvrir boutique',
    'ShopEvents.evtShopFocusSearch': 'Focus sur barre de recherche (boutique)',
    'ShopEvents.evtShopSwitchTabs': "Changer d'onglet (boutique)",
    'GameEvents.evtShowHealthBars': 'Afficher les jauges de PV',
    'GameEvents.evtToggleMinionHealthBars': 'PV des sbires ON/OFF',
    'GameEvents.evtShowSummonerNames': 'Afficher les noms de joueur',
    'GameEvents.evtDrawHud': 'Afficher/masquer ATH',
    'HUDEvents.evtToggleFPSAndLatency': 'Afficher/masquer IPS',
    'HUDEvents.evtTogglePlayerStats': 'Stats de base du joueur ON/OFF',
    'GameEvents.evtShowCharacterMenu': 'Afficher les stats avancées du joueur',
    'HUDEvents.evtToggleDeathRecapShowcase': ['Vitrine sur le récap. des morts', KEY],
    'HUDEvents.evtToggleMouseClip': "Verrouiller l'écran sur la souris",
    'GameEvents.evtSysMenu': 'Menu système'
  }],
  ['keys', 'Messagerie et voix', TWO_KEYS, {
    'GameEvents.evtChatHistory': 'Historique de messagerie',
    'GameEvents.evtPushToTalk': ['Appuyer pour parler (groupe)', KEY],
    'GameEvents.evtPushToTalkTeam': ['Appuyer pour parler (équipe)', KEY],
    'GameEvents.evtShowVoicePanel': ['Afficher/Masquer le panneau du chat vocal', KEY]
  }],
  ['keys', 'Emotes', TWO_KEYS, {
    'GameEvents.evtEmoteJoke': 'Blague',
    'GameEvents.evtEmoteTaunt': 'Provocation',
    'GameEvents.evtEmoteDance': 'Danse',
    'GameEvents.evtEmoteLaugh': 'Rire',
    'GameEvents.evtEmoteToggle': 'Transformation',
    'GameEvents.evtChampMasteryDisplay': 'Emote de maîtrise',
    'GameEvents.evtReciprocityTrigger': 'Check',
    'GameEvents.evtReciprocityMyBadTrigger': 'Mes excuses',
    'GameEvents.evtRadialEmoteOpen': "Ouvrir la roue d'emotes",
    'GameEvents.evtRadialEmoteInstantOpen': "Ouvrir la roue d'emotes instantanée",
    'GameEvents.evtRadialEmotePlaySlot0': "Lancement rapide de l'emote nord",
    'GameEvents.evtRadialEmotePlaySlot1': "Lancement rapide de l'emote nord-est",
    'GameEvents.evtRadialEmotePlaySlot2': "Lancement rapide de l'emote est",
    'GameEvents.evtRadialEmotePlaySlot3': "Lancement rapide de l'emote sud-est",
    'GameEvents.evtRadialEmotePlaySlot4': "Lancement rapide de l'emote sud",
    'GameEvents.evtRadialEmotePlaySlot5': "Lancement rapide de l'emote sud-ouest",
    'GameEvents.evtRadialEmotePlaySlot6': "Lancement rapide de l'emote ouest",
    'GameEvents.evtRadialEmotePlaySlot7': "Lancement rapide de l'emote nord-ouest",
    'GameEvents.evtRadialEmotePlaySlot8': "Lancement rapide de l'emote centrale"
  }, { folded: true }],
  // Un simple oui ou non par touche, indépendant de la touche elle-même (toggleQuickCast du client)
  ['quick', 'Sorts', SWITCH, named(SPELLS, t => `Quickbinds.evtCast${t}smart`), { detail: 'lancer rapide' }],
  ['quick', 'Objets', SWITCH, named(ITEMS, t => `Quickbinds.evtUse${t}smart`), { detail: 'lancer rapide' }],
  ...CAST_FAMILIES.map(([prefix, group, detail, spells, items]) => ['quick', group, spells, {
    ...named(SPELLS, t => `GameEvents.${prefix}${t}`),
    ...Object.fromEntries(Object.entries(named(ITEMS, t => `GameEvents.${prefix}${t}`)).map(([id, label]) => [id, [label, items]]))
  }, { folded: true, detail }]),
  // Le client ne vérifie pas les doublons de ces variantes ZQSD
  ['other', 'Touches', READ_ONLY, {
    'WASD.CancelCurrentActions': 'Annuler les actions en cours (ZQSD)',
    'WASD.ChatHistory': 'Historique de messagerie (ZQSD)',
    'WASD.evtPushToTalkTeam': 'Appuyer pour parler, équipe (ZQSD)'
  }, { folded: true }]
];

const VOLUMES = {
  Master: 'Volume principal', Music: 'Volume de la musique', Announcer: 'Volume des annonces', Voice: 'Volume des voix',
  Sfx: 'Volume des effets sonores', Notifications: "Volume des notifications et de l'interface",
  Ambience: "Volume des sons d'ambiance", Pings: 'Volume des signaux', PlayerVoice: 'Volume du joueur'
};

const GAME = [
  ['quick', 'Options', SWITCH, {
    'HUD.SmartCastWithIndicator_CastWhenNewSpellSelected': "Lancer le sort préparé quand la touche d'un autre sort est enfoncée",
    'General.ClampCastTargetLocationWithinMaxRange': "Limiter l'emplacement du curseur à portée maximale"
  }],
  ['interface', 'Taille', PERCENT, {
    'HUD.GlobalScale': "Échelle de l'ATH",
    'HUD.MinimapScale': 'Échelle minicarte',
    'HUD.ChatScale': ['Échelle de la fenêtre de discussion', WHOLE],
    'HUD.ObjectiveVoteScale': "Taille de l'encart de préparation d'objectif"
  }],
  ['interface', 'Affichage', SWITCH, {
    'Performance.EnableHUDAnimations': "Activer les animations de l'ATH",
    'HUD.NumericCooldownFormat': ['Affichage des délais de récup.', choice('Aucun', 'Secondes', 'Minutes + secondes', 'Minutes')],
    'HUD.ShowSpellCosts': 'Afficher le coût des compétences',
    'HUD.ShowSpellRecommendations': 'Afficher les sorts recommandés',
    'HUD.DisableHudSpellClick': "Désactiver le clic des sorts sur l'ATH",
    'HUD.EnableItemComponentPurchasing': "Activer l'achat de composants",
    'HUD.AutoDisplayTarget': 'Afficher le cadre de la cible attaquée',
    'HUD.ShowTeamFramesOnLeft': "Afficher les cadres de l'équipe à gauche",
    'HUD.MirroredScoreboard': 'Tableau des scores en miroir',
    'HUD.ShowSummonerNamesInScoreboard': 'Afficher les noms de joueur',
    'General.RelativeTeamColors': "Couleurs d'équipe relatives",
    'General.EnableScoutAheadPopOut': 'Autoriser la fenêtre du mode Éclaireur'
  }],
  ['interface', 'Minicarte', SWITCH, {
    'HUD.FlipMiniMap': 'Afficher la minicarte à gauche',
    'HUD.MinimapMoveSelf': 'Autoriser déplacement via minicarte',
    'HUD.MinimapEnableAllTimers': 'Activer tous les chronos sur la minicarte',
    'HUD.ShowNeutralCamps': 'Afficher les camps neutres',
    'General.RecommendJunglePaths': 'Afficher le chemin de jungle recommandé'
  }],
  ['interface', 'En combat', SWITCH, {
    'HUD.DrawHealthBars': 'Afficher les jauges de PV',
    'HUD.ShowHealthBarShake': 'Voir les secousses des jauges de PV',
    'HUD.ShowSummonerNames': ['Afficher les noms au-dessus des jauges de PV', choice('Aucun', 'Nom du joueur', 'Nom du champion')],
    'HUD.ShowAttackRadius': "Afficher la portée d'attaque",
    'HUD.ShowAutoAttackRangeIndicatorLine': "Indicateur de portée d'attaque ZQSD",
    'HUD.EnableLineMissileVis': 'Afficher le tracé des projectiles',
    'HUD.ShowLastHitAssist': "Afficher l'assistance au coup de grâce",
    'General.ShowTurretRangeIndicators': 'Afficher la portée des tourelles (Coop vs IA uniquement)',
    'HUD.ShowOffScreenPointsOfInterest': "Afficher points d'intérêt hors champ",
    'HUD.FlashScreenWhenDamaged': "Flash de l'écran quand vous subissez des dégâts",
    'HUD.FlashScreenWhenStunned': "Flash de l'écran quand vous perdez le contrôle",
    'LossOfControl.LossOfControlEnabled': "Afficher l'interface de perte de contrôle"
  }],
  ['interface', 'Textes en jeu', SWITCH, {
    'FloatingText.Damage_Enabled': 'Dégâts',
    'FloatingText.EnemyDamage_Enabled': "Dégâts de l'ennemi",
    'FloatingText.Dodge_Enabled': 'Esquive',
    'FloatingText.Heal_Enabled': 'Soins',
    'FloatingText.ManaDamage_Enabled': 'Mana',
    'FloatingText.Gold_Enabled': 'Or',
    'FloatingText.Experience_Enabled': 'Expérience',
    'FloatingText.Level_Enabled': 'Niveau',
    'FloatingText.Invulnerable_Enabled': 'État',
    'FloatingText.Special_Enabled': 'Spécial',
    'FloatingText.Score_Enabled': 'Score',
    'FloatingText.QuestReceived_Enabled': 'Quête'
  }, { detail: 'texte en jeu' }],
  ['interface', 'Messagerie et emotes', SWITCH, {
    'HUD.ChatChannelVisibility': ['Changer la visibilité de la messagerie',
      choice('Groupe arrangé (Groupe)', 'Même équipe (Groupe/Alliés)', 'Tout le monde (Groupe/Alliés/Tous)')],
    'HUD.ShowTimestamps': "Afficher l'heure des messages",
    'HUD.ShowAlliedChat': 'Afficher le canal de discussion des [alliés]',
    'HUD.ShowAllChannelChat': 'Afficher le canal de discussion [Tous] (en matchmaking)',
    'TFTHUD.EnableChat': 'Activer le canal de discussion (TFT)',
    'Voice.ShowVoicePanelWithScoreboard': 'Afficher le panneau du chat vocal dans le tableau des scores',
    'Voice.ShowVoiceChatHalos': "Afficher les indicateurs de parole sur l'ATH",
    'HUD.EmotePopupUIDisplayMode': ['Affichage des emotes', choice('Oui', 'Couper le son', 'Non')],
    'HUD.EmoteSize': ['Taille des emotes', choice('Normale', 'Petite')],
    'HUD.HideEnemySummonerEmotes': 'Bloquer les emotes des ennemis',
    'HUD.HideReciprocityFist': 'Bloquer les réactions',
    'HUD.EternalsMilestoneDisplayMode': ["Affichage des paliers d'Éternel", choice('Tous', 'Personnels et équipe uniquement', 'Aucun')]
  }],
  ['camera', 'Caméra', SWITCH, {
    'HUD.CameraLockMode': ['Mode de verrouillage caméra', choice('Décalage selon le côté', 'Décalage fixe', 'Semi-verrouillé')],
    'HUD.MapScrollSpeed': ['Vitesse de la caméra (souris)', PERCENT],
    'HUD.KeyboardScrollSpeed': ['Vitesse de la caméra (clavier)', PERCENT],
    'HUD.ScrollSmoothingEnabled': 'Activer le lissage de la caméra',
    'HUD.MiddleClickDragScrollEnabled': 'Défilement glissé avec bouton de souris',
    'General.SnapCameraOnRespawn': 'Centrer la caméra à la réapparition',
    'General.CameraZoomOnMouseScroll': 'Zoom de la caméra sur la molette',
    'General.EnableScreenShake': "Activer les tremblements de l'écran"
  }],
  ['camera', 'Souris et attaque', SWITCH, {
    'General.GameMouseSpeed': ['Vitesse de la souris', MOUSE_SPEED],
    'General.AutoAcquireTarget': 'Attaque automatique',
    'General.EnableTargetedAttackMove': 'Mouvement-attaque sur curseur',
    'General.PredictMovement': 'Utiliser la prédiction des déplacements',
    'General.TargetChampionsOnlyAsToggle': 'Option « Cibler les champions uniquement » activable/désactivable'
  }],
  ['sound', 'Volumes', PERCENT, {
    'General.EnableAudio': ['Désactiver tous les sons', REVERSED],
    'General.ThemeMusic': ["Thème musical de la Faille de l'invocateur", choice('Classique', 'Mis à jour')],
    ...named(VOLUMES, name => `Volume.${name}Volume`)
  }],
  ['sound', 'Couper le son', SWITCH, named(VOLUMES, name => `Volume.${name}Mute`), { detail: 'coupé' }],
  // Libellé connu, mais ni bornes ni sens des valeurs dans les fichiers du client
  ['other', 'Réglages du jeu', READ_ONLY, {
    'ColorPalette.ColorPalette': 'Mode Daltonisme',
    'Accessibility.ColorBrightness': 'Luminosité',
    'Accessibility.ColorContrast': 'Contraste',
    'Accessibility.ColorGamma': 'Gamma',
    'Accessibility.ColorLevel': 'Saturation',
    'General.CursorScale': 'Taille du curseur',
    'General.DashHandlingType': 'Direction de ruée',
    'General.FlashHandlingType': 'Direction du Saut éclair',
    'General.DynamicCameraSpeed': 'Vitesse de la caméra',
    'HUD.DeathRecapScale': 'Taille du récap. des morts',
    'HUD.ShopScale': 'Échelle de la boutique',
    'HUD.PracticeToolScale': "Échelle de l'outil d'entraînement",
    'HUD.MinimapScaleSpectator': 'Taille de la minicarte spectateur'
  }, { folded: true }]
];

const CATALOG = new Map([['input', INPUT], ['game', GAME]].flatMap(([kind, groups]) =>
  groups.flatMap(([category, group, control, settings, { folded = false, detail } = {}]) =>
    Object.entries(settings).map(([name, setting]) => {
      const [label, own] = Array.isArray(setting) ? setting : [setting];
      return [`${kind}|${name}`, { category, group, folded, label, fullLabel: detail ? `${label}, ${detail}` : label, control: own || control }];
    }))));

/** Nom donné par Riot, rendu lisible : pour un réglage que le catalogue ne connaît pas. */
const readableName = (key) => key.replace(/^evn?t/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z0-9])/g, '$1 $2');

/** Ce que le catalogue sait d'un réglage. Inconnu : dans « Autres », en lecture seule. */
function lookup(kind, section, key) {
  return CATALOG.get(`${kind}|${section}.${key}`) || {
    category: 'other',
    group: kind === 'input' ? 'Touches' : 'Réglages du jeu',
    folded: true,
    label: readableName(key),
    fullLabel: readableName(key),
    control: READ_ONLY
  };
}

module.exports = { CATEGORIES, CATALOG, lookup };
