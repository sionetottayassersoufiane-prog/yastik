# Yastik

Yastik est une boutique de démonstration en français. Le catalogue est chiffré en francs CFA. Le client peut rechercher un produit, constituer son panier, choisir le retrait ou la livraison à Ouagadougou, puis suivre sa commande avec sa référence et son numéro. Le paiement se fait à la réception. Le catalogue et les visuels sont fictifs.

## Essayer sur ton ordinateur

Il faut Node.js 24 ou une version ultérieure. Aucune dépendance npm externe à installer.

```powershell
npm test
npm start
```

Ouvre `http://127.0.0.1:4175`. Utilise des coordonnées fictives et conserve la référence affichée après confirmation.

## Créer l’accès propriétaire

Dans PowerShell 7, saisis un mot de passe d’au moins douze caractères. Le serveur et la commande utilisent le même fichier SQLite.

```powershell
$env:YASTIK_ADMIN_PASSWORD = Read-Host 'Mot de passe Yastik' -MaskInput
npm run admin
Remove-Item Env:YASTIK_ADMIN_PASSWORD
```

Ouvre `http://127.0.0.1:4175/gestion`. Tu peux ajouter ou modifier un produit, masquer une fiche, ajuster le stock et faire avancer une commande. Une annulation remet ses articles en stock.

## Reprendre le projet

- `index.html`, `shop.js` et `styles.css` mettent en page la boutique et les parcours du client.
- `gestion.html` et `gestion.js` contiennent l’interface propriétaire.
- `server.js` sert la boutique et les routes de l’API. `store.js` gère SQLite, les commandes, les stocks et les sessions.
- `catalog.js` définit les produits d’exemple et le tarif de livraison. `produits.png` est une planche de six photos produit de démonstration générée avec ImageGen.

Pour sauvegarder la boutique locale, arrête le serveur et copie le dossier `data`. Pour démarrer avec un catalogue vide, définis `YASTIK_SEED=0` avant le premier lancement sur une nouvelle base. `YASTIK_DATABASE` permet de choisir le fichier SQLite, `PORT` le port et `YASTIK_HOST` l’adresse d’écoute.

Une ouverture publique exige un hébergement Node.js avec disque persistant, un nom de domaine HTTPS, `YASTIK_HTTPS=1`, une politique de conservation des coordonnées et le remplacement des produits, des visuels et des modalités de livraison fictifs. Les tentatives sont limitées par adresse de connexion. Avec un proxy, la limitation par client doit aussi être configurée au niveau du proxy.
