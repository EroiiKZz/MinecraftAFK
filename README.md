# Client web AFK

Un bot [mineflayer](https://github.com/PrismarineJS/mineflayer) se connecte au serveur avec ton pseudo (mode crack),
tape `/login` tout seul, et une page web te montre le chat, ton inventaire et les menus du lobby.

## Installer

Il faut [Node.js](https://nodejs.org) 22 ou plus, et Java 17 ou plus pour les versions récentes (voir [Version](#version)).

```powershell
git clone https://github.com/EroiiKZz/MinecraftAFK.git
cd MinecraftAFK
npm install
New-Item -ItemType Directory -Force viaproxy
Invoke-WebRequest https://github.com/ViaVersion/ViaProxy/releases/download/v3.5.1/ViaProxy-3.5.1.jar -OutFile viaproxy/ViaProxy.jar
```

## Lancer

1. `npm start`.
2. Ouvre http://localhost:3000 et ajoute un serveur (la vue « Serveurs » s'ouvre toute seule la première fois).

Au lancement suivant, le bot se reconnecte tout seul au dernier serveur utilisé.

## Utiliser

- **Vues** : Direct (chat, inventaire, joueurs), Activité, Vue 3D et Serveurs, en haut de la page. Sur téléphone, elles passent en bas
  de l'écran, avec le sac et les joueurs à part. Le bouton « Inventaire » du chat masque l'inventaire ; un menu ouvert le fait revenir.
- **Activité** : ce qui s'est passé sur 24 h (par défaut), 7 ou 30 jours, depuis la dernière connexion ou pendant ta dernière absence : temps connecté,
  heures en Zone AFK, tickets AFK gagnés, frise de la connexion, coupures et leur raison, niveaux et différence d'inventaire entre le début et la fin.
  Une absence commence quand la page est fermée, cachée ou sans activité depuis 5 min, et compte à partir de 10 min.
  Les tickets sont lus dans le tableau de droite de la Zone AFK (« Tickets 5763 ») : les hausses du solde s'additionnent, un achat à la boutique
  n'enlève rien aux gains. L'onglet « Mentions » montre à part les messages qui parlent de toi.
  « Au lobby » veut dire que la boussole du serveur est dans la barre rapide. Le journal reste sur ton PC (`activity.jsonl`, 30 jours, jamais envoyé sur git).
- **Loots des mobs** (dans Activité) : le rythme de chaque loot par 15 min, par heure ou par jour, son total, et un graphique du même pas.
  Clique sur un item pour ne voir que lui. Le rythme est une moyenne sur le temps de farm, c'est-à-dire en jeu avec des mobs de spawners
  (une pause de plus de 10 min ne compte pas) ; « par jour » veut dire 24 h sans arrêt. Il s'affiche après 5 min de farm.
- **Mobs des spawners** (dans Activité) : combien sont apparus et morts, par type. Un mob compte s'il apparaît avec la fumée
  d'un spawner, ou à moins de 5 blocs d'un spawner du même type. Les mobs naturels sont ignorés,
  et un mob qui s'éloigne puis revient ne compte qu'une fois. « Morts » ne compte que les morts annoncées par le serveur, pas les disparitions.
  Chaque mort est rangée en « tués par le wither » (effet Wither, crâne ou attaque du boss, d'après le dernier coup reçu, 1.19.4 et plus) ou
  « tués autrement ». Les loots sont ceux que le bot voit tomber à la mort du mob, à 30 blocs au plus : la page donne la moyenne par mob et
  l'étend aux morts plus lointaines, d'où le « ≈ ». Un loot envoyé droit dans un coffre par un plugin ne se voit pas.
  Le bot ne voit que les mobs que le serveur lui envoie, donc proches de lui, pas ceux de tous les chunks chargés. Si un plugin
  empile les mobs (« Zombie x12 »), une pile compte pour un.
- **Vue 3D** : le bot, les joueurs et les blocs autour de lui, avec les textures du jeu. Glisse pour tourner, molette pour zoomer.
  Clic molette maintenu (ou Maj + glisser, ou deux doigts) pour déplacer la caméra ; « Recentrer » la ramène sur le bot.
  La liste en haut de la vue règle la distance, de 1 à 6 chunks (gardée dans le navigateur). 1 chunk est le plus léger. Le bot ne peut pas voir
  plus loin que ce que le serveur envoie ; la page le dit quand c'est le cas. Dans une salle fermée, la caméra s'arrête devant les murs, comme en F5.
  Sous un toit, le plafond est retiré pour voir l'intérieur. Elle reste légère : rien n'est calculé quand elle est fermée,
  l'image n'est redessinée que si quelque chose bouge, et les blocs sont relus toutes les 3 s au plus (14 s à 6 chunks). Les mobs sont de simples volumes.
  Les joueurs portent le skin envoyé par le serveur, avec la deuxième couche (cheveux, veste, manches…) en relief ; sans skin, c'est Steve.
  Le chat est à côté (en dessous sur téléphone), avec la saisie et les filtres. Le bouton « Chat » le masque, `T` ou `/` le rouvre.
- **Chat** : tape un message ou une commande (`/warp afk`…), Entrée. Flèche haut = commandes précédentes.
  Chaque ligne a son heure, et la tête du joueur qui parle s'il est en ligne. Clique sur une tête pour lui écrire en `/msg`.
- **Autocomplétion** : les commandes du serveur et les pseudos en ligne se proposent pendant que tu tapes.
  Flèches pour choisir, Tab pour compléter, Échap pour fermer. Rien n'est demandé au serveur pendant un `/login`.
- **Raccourcis** : `T` ou `/` pour écrire, Échap pour fermer un menu.
- **Chiffres clés** : temps de connexion, vie, faim, niveau, heure du monde et nombre de joueurs, en haut de la page.
- **Filtres du chat** : Tout, Joueurs, Mentions (les messages surlignés, voir Alertes) ou Serveur.
- **Lobby** : clique sur l'objet de la barre du bas (boussole…) pour l'utiliser, le menu s'ouvre au-dessus de l'inventaire,
  clique sur le serveur voulu.
- **Serveurs** : vue « Serveurs » pour ajouter, modifier ou supprimer un serveur
  (nom, adresse, port, pseudo, mot de passe `/login`, version). La liste est enregistrée dans `servers.json`.
  Choisis le serveur dans la liste déroulante puis « Se connecter » / « Se déconnecter ».
- **`/login` automatique** : si un mot de passe est enregistré, il est envoyé seulement quand le serveur écrit `/login`
  dans le chat ou en titre. S'il le redemande après 2 essais, le site s'arrête là et te prévient.
- **Menu du lobby** : le site clique tout seul sur l'objet dont le nom contient le texte réglé pour le serveur
  (« Connexion » par défaut, vide pour désactiver). Si le menu ne s'ouvre pas seul, il utilise la boussole du lobby.
  Il recommence toutes les 30 s tant que le jeu est fermé. Si tu tapes `/hub` toi-même, il te laisse au lobby.
- **Reconnexion automatique** : après une coupure ou un redémarrage, nouvel essai après 15 s, 30 s, puis toutes les minutes
  pendant une heure. Pas de reconnexion si tu te déconnectes toi-même, après la sécurité dégâts, un ban,
  une expulsion pour inactivité ou une connexion depuis un autre endroit. Une case par serveur la désactive.
- **Mot de passe** : il reste dans `servers.json` sur ton PC, en clair, et ce fichier n'est jamais envoyé sur git : ne le partage pas.
  La page ne le reçoit jamais, et il est masqué dans le chat et les logs.
- **Sécurité dégâts** : si le bot prend des coups sans pause de plus de 5 s pendant `damageDisconnectSeconds` secondes
  (30 par défaut, 0 pour désactiver), il se déconnecte tout seul. Le chat indique pourquoi.
- **Bulles** : passe la souris sur un pseudo, un grade ou un item partagé dans le chat pour voir ce que le jeu
  montre au survol : fiche du joueur, nom, enchantements, lore, attributs et durabilité de l'item.
  Les items de l'inventaire et des menus ont la même bulle.
- **Clics** : un clic sur un message fait comme en jeu : il lance la commande (ex. une mention d'item ouvre le menu
  du serveur qui le montre en entier), met le texte dans la saisie, ouvre le lien ou copie le texte.
- **Joueurs** : la liste Tab (tête du skin, grade, ping) à droite, triée comme en jeu, avec un filtre. Clique sur un joueur pour lui écrire.
- **Icônes des items** : `public/icons.js` lit les modèles vanilla sur [mcasset.cloud](https://mcasset.cloud) et les dessine comme
  dans l'inventaire du jeu (blocs en 3D, têtes, coffres, cuir teint…). Un item inconnu affiche son nom.
- **Icônes du serveur** : si le serveur envoie un pack de ressources, le site le télécharge comme le jeu et n'en garde
  que les icônes (grades, emojis, items custom) dans `cache/` (moins de 1 Mo pour VikingCraft). Elles s'affichent
  dans le chat, la liste des joueurs, la recherche et l'inventaire. Les items en 3D gardent l'icône vanilla.
- **Bandeau** : barre d'action au-dessus de la saisie, tableau du serveur (scoreboard) à droite. Les barres de boss sont masquées.
- **Alertes** : bouton « Alertes » en haut. Un message qui contient ton pseudo ou un mot de `alertWords`
  (messages privés par défaut) est surligné, fait un bip, et envoie une notification si l'onglet est caché.
  Le son ne marche qu'après un premier clic dans la page (règle des navigateurs).
- **Recherche** : le champ au-dessus du chat cherche dans tout l'historique du serveur choisi dans la liste
  (sans tenir compte des majuscules ni des accents), du plus récent au plus ancien. Elle couvre les logs du site
  et l'historique de [Parloir](#parloir). « Retour au chat » ou Échap pour revenir.
- **Historique du chat** : les 5000 derniers messages restent dans `chat.jsonl` (jamais envoyé sur git) et reviennent après un redémarrage.
  Remonte dans le chat pour charger les plus anciens ; au-delà, la recherche couvre tous les logs.
- **Logs** : tout le chat, les messages envoyés et les événements (kick, déconnexion…) vont dans `logs/AAAA-MM-JJ.log`.
  Les lignes d'alerte commencent par `[!]`. Les mots de passe des serveurs et les arguments de `/login` sont masqués.

## Version

Mineflayer gère jusqu'à la **26.1**. Pour les versions plus récentes (26.2, 26.3, 26.4, 26.4.1, marquées « via ViaProxy »
dans la liste), le site lance tout seul [ViaProxy](https://github.com/ViaVersion/ViaProxy) en arrière-plan :
le bot se connecte en 26.1 à ViaProxy, qui traduit vers la version du serveur. ViaProxy s'arrête avec la connexion.

Il faut `viaproxy/ViaProxy.jar` (version 3.5.1, jusqu'à la 26.4.1, voir [Installer](#installer)) et Java 17 ou plus.
Choisis la version **exacte** du serveur : un serveur 26.4.1 refuse la 26.4 (« Incompatible client! Please use 26.4.1 »).

Pour une version sortie après, remplace `ViaProxy.jar` par la dernière [release officielle](https://github.com/ViaVersion/ViaProxy/releases) et ajoute la version dans `proxyVersions` (voir [Réglages](#réglages)).
Quand mineflayer gérera ces versions nativement (`npm update`), elles apparaîtront aussi sans « via ViaProxy ».

## Parloir

Si `parloirDir` (dans `config.json`) pointe vers le dossier `parloir` d'Aeternum, la recherche inclut aussi l'historique
de chat enregistré en jeu par Parloir (`historique-<profil>.jsonl`). Pour chaque serveur, le champ « Historique Parloir »
choisit le profil : en auto, celui dont le nom apparaît dans l'adresse (`vikingcraft` pour `play.vikingcraft.fr`),
sinon `default`, comme Parloir. Le fichier est seulement lu, jamais modifié.

## Réglages

Les valeurs par défaut sont dans `config.example.json`. Pour en changer, crée `config.json` avec seulement les réglages à modifier :
il passe devant, et n'est pas envoyé sur git.

- `damageDisconnectSeconds` : sécurité dégâts (voir plus haut).
- `alertWords` : mots qui déclenchent une alerte, en plus de ton pseudo.
- `proxyVersions` : versions jouées via ViaProxy. `viaProxyPort` : port local de ViaProxy (25570).
- `parloirDir` : dossier de l'historique Parloir (vide ou absent = pas de lien).
- `webHost` / `webPort` : adresse et port de la page.

## Accès depuis un autre appareil

Par défaut la page n'est ouverte que sur ce PC (`webHost: 127.0.0.1`), car elle n'a pas de mot de passe :
quiconque l'ouvre contrôle ton compte. Pour l'ouvrir au réseau local, mets `"webHost": "0.0.0.0"` : toute personne sur ta box ou ton wifi pourra alors s'en servir.
Les adresses d'Internet sont toujours refusées, et la page ne s'ouvre que par IP ou `localhost`. N'ouvre pas ce port sur ta box, et ne le mets pas derrière Nginx :
les visiteurs y arriveraient avec l'adresse du serveur, donc comme s'ils étaient chez toi.

Par une IP locale, le navigateur bloque les notifications (il les réserve au https et à `localhost`). Le bip et le surlignage marchent.

## Installer sur un serveur Ubuntu

Il faut `git`, `curl`, Node.js 22 ou plus et Java 17 ou plus.

```bash
sudo apt install openjdk-21-jre-headless
sudo mkdir /var/www/minecraftafk
sudo chown $USER: /var/www/minecraftafk
git clone https://github.com/EroiiKZz/MinecraftAFK.git /var/www/minecraftafk
cd /var/www/minecraftafk
./deploy.sh
```

`deploy.sh` installe tout, lance les tests, crée le service `minecraftafk` (il démarre avec la machine et se relance s'il plante) et affiche l'adresse de la page, sur le port 3513.
**Pour mettre à jour, relance `./deploy.sh`** : il fait le `git pull` et redémarre le bot, qui se reconnecte tout seul.

- Redémarrer : `sudo systemctl restart minecraftafk`.
- État : `systemctl status minecraftafk`. Messages en direct : `journalctl -u minecraftafk -f` (Ctrl+C pour sortir).
- Arrêter : `sudo systemctl stop minecraftafk`. Relancer : `sudo systemctl start minecraftafk`.
- Port : `webPort` dans `config.json`, puis `./deploy.sh`.
- Si `ufw` est actif, autorise ton réseau local, à adapter à ton IP : `sudo ufw allow from 192.168.0.0/16 to any port 3513 proto tcp`.
- Une seule copie à la fois : deux bots avec le même pseudo se déconnectent l'un l'autre. Arrête celle de ton PC.
- `config.json`, `servers.json`, `logs/` et `activity.jsonl` restent sur le serveur, lisibles par ton utilisateur seulement.
