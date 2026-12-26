# HowDrawaBox

**Sur la même ligne guide, un trait franc obtient 100/100 et un trait hésitant de 2,6 s en obtient 38. Le dessin final est presque identique, c'est le geste qui est noté.**

**[Essayer en ligne](https://aminebousmah.github.io/HowDrawaBox/)**

Un entraîneur de dessin basé sur le cursus [Drawabox](https://drawabox.com). Chaque point du trait est capturé (position, pression, inclinaison du stylet, horodatage) et évalué géométriquement pendant que tu traces. L'application est en JavaScript pur, sans aucune dépendance ; seul l'entraînement du modèle utilise Python.

![JavaScript](https://img.shields.io/badge/JavaScript-modules%20ES-F7DF1E?logo=javascript&logoColor=black)
![Dépendances](https://img.shields.io/badge/d%C3%A9pendances-0-brightgreen)
![Pointer Events](https://img.shields.io/badge/Pointer%20Events-pression%20%2B%20inclinaison-4285F4)
![PyTorch](https://img.shields.io/badge/PyTorch-entra%C3%AEnement-EE4C2C?logo=pytorch&logoColor=white)
![Tests](https://img.shields.io/badge/tests-65-brightgreen)
![Licence](https://img.shields.io/badge/licence%20du%20code-MIT-blue)

![Un trait hésitant analysé par HowDrawaBox](docs/trait_hesitant.png)

**Sommaire** : [Le problème](#le-problème) · [Comment ça marche](#comment-ça-marche) · [Ce que mesurent les validateurs](#ce-que-mesurent-les-validateurs) · [Étalonné sur de vrais traits](#étalonné-sur-de-vrais-traits) · [Reconnaissance de forme, dans le navigateur](#reconnaissance-de-forme-dans-le-navigateur) · [L'application](#lapplication) · [Démarrage](#démarrage) · [Structure](#structure) · [Limites](#limites)

## Le problème

Drawabox ne juge pas la ressemblance d'un dessin, mais **la qualité du geste** : un trait se trace d'un mouvement franc, sans s'arrêter pour corriger. Or une fois le dessin rendu en image, cette information a disparu. Un correcteur qui analyse l'image finale ne peut donc pas enseigner Drawabox.

La démonstration, mesurée dans l'application sur la même ligne guide :

| | Trait franc | Trait hésitant |
|---|---:|---:|
| Durée | 221 ms | 2 602 ms |
| Droiture | 100 | 100 |
| Adhérence à la ligne | 100 | 100 |
| Fluidité | 100 | **4** |
| **Score** | **100/100** | **38/100** |

Droiture et adhérence sont identiques : seule la dynamique sépare les deux traits. L'application nomme aussi les fautes du second : *« Aller-retour détecté — une seule passe franche »*.

Ces deux traits sont tracés par une souris automatisée, l'un d'un seul élan, l'autre avec des pauses et de petits retours. Le trait franc obtient 100 à chaque essai, le trait hésitant entre 35 et 38 selon les essais.

**D'où le choix d'architecture :** un canvas web sur mesure plutôt que GIMP ou Krita, qui n'exposent que l'image rendue et jamais la dynamique du geste.

## Comment ça marche

```mermaid
flowchart LR
    A["Tablette et stylet"] --> B["Pointer Events<br/>avec événements coalescés"]
    B --> C["points[]<br/>x, y, pression, inclinaison, t"]
    T["Cible générée<br/>guide, plan, entonnoir"] -.-> D
    C --> D["Validateur<br/>un par exercice"]
    D --> E["Score, mesures, feedback"]
    C --> G["Rendu de brosse<br/>grain déterministe"]
```

Le contrat de validation ne dépend pas de l'interface : chaque validateur est un module isolé, testable sans navigateur.

```js
// entrée : les points bruts du trait et la cible de l'exercice
points[] = { x, y, pressure, tiltX, tiltY, t }

// sortie
{ score: 0..1, metrics: { /* mesures brutes */ }, feedback: [{ t, m }] }
```

## Ce que mesurent les validateurs

Six modules de validation, plus une primitive partagée pour les ellipses, couvrent 16 exercices :

| Module | Exercices | Mesures |
|---|---|---|
| `superimposed-lines` | Lignes superposées | Écart à la droite, fraying, superposition des passages |
| `ghosted-lines` | Lignes fantômées | Erreur de départ et d'arrivée, arc, dépassement, tremblement |
| `ghosted-planes` | Plans fantômés | Adhérence au guide, bord le plus raté |
| `ellipses-in-planes` | Ellipses en plans, tables d'ellipses | Écart au fit par moindres carrés, nombre de tours, écart aux 4 bords |
| `funnels` | Entonnoirs | Alignement sur l'axe mineur, inscription dans les bornes |
| `markmaking` | Perspectives, boîtes, arêtes | Convergence vers le point de fuite, droiture, fluidité |

Trois signaux s'ajoutent à toutes les analyses, et ce sont eux qui séparent les deux traits ci-dessus : la vitesse, les ralentissements et les aller-retours.

**50 tests sur tracés synthétiques**, chaque règle étant couverte par un tracé bon et un mauvais. Ajouter un exercice noté revient à écrire un module de validation et une entrée dans `MODES`.

## Étalonné sur de vrais traits

Les règles n'avaient jamais vu de main humaine. Je les ai donc appliquées à 25 355 lignes d'un seul trait tirées de [Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset), le jeu de dessin de Google, qui conserve l'horodatage de chaque point.

Le résultat était sévère à tort : 59 % des lignes étaient accusées de ralentir, y compris les plus rapides. En cause, les capteurs : positions arrondies au pixel, points reçus à intervalles irréguliers. La vitesse est maintenant mesurée sur une fenêtre de 40 ms, et une correction doit dépasser l'arrondi pour compter.

| Lignes signalées pour un ralentissement | Avant | Après |
|---|---:|---:|
| Quart le plus rapide | 56 % | 2 % |
| Quart le plus lent | 69 % | 41 % |
| Ensemble | 59 % | 16 % |

La règle sépare enfin les gestes au lieu de punir tout le monde. Détail dans [`ml/rules_on_real_lines.json`](ml/rules_on_real_lines.json).

## Reconnaissance de forme, dans le navigateur

![Un cercle reconnu et comparé à de vrais traits](docs/dessin_libre.png)

En dessin libre, l'application reconnaît la forme du dernier trait, puis situe une ligne ou un cercle parmi de vrais traits : « meilleur que 97 % ».

- **Modèle.** Un réseau de convolution à une dimension, entraîné avec PyTorch sur 62 810 traits. Avec 7 414 paramètres sur 8 bits, il pèse 11 Ko et s'exécute en JavaScript pur, sans bibliothèque.
- **Résultat.** 92,6 % de bonnes réponses sur 15 480 traits jamais vus. Sous 80 % de certitude, il répond « forme non reconnue » : il se prononce sur 79 % des traits, avec 98,5 % de bonnes réponses.
- **Points faibles.** Le zigzag (80 % retrouvés) et le trait libre (74 %), souvent confondus entre eux.
- **Fidélité.** Un test compare les sorties JavaScript à celles de PyTorch sur 24 vrais traits.

```bash
pip install -r ml/requirements.txt
python ml/quickdraw.py     # télécharge 25 Mo par forme
python ml/train.py         # entraîne et exporte le modèle
node ml/reference.mjs      # recalcule les centiles et applique les règles aux vrais traits
```

## L'application

- **Cours** : leçons du cursus, avec verrouillage progressif et échauffements tirés au sort.
- **Challenges** : les 5 séries longues, comme les 250 boîtes.
- **Exercices** : 16 exercices notés en direct.
- **Anatomie** et **Dessin libre** : sans notation, avec références photo et vidéo flottantes.
- **Outil de dessin** : 5 brosses distinctes, gomme au trait entier. Le grain est déterministe, sinon chaque trait scintillerait à chaque rafraîchissement.
- **Progression persistée** et interface bilingue français-anglais.

## Démarrage

Un serveur local est nécessaire, car `file://` bloque `fetch` et les modules ES.

```bash
npm start     # http://localhost:8000
```

```bash
npm test      # 65 tests, sans navigateur
```

**Le contenu du cours n'est pas dans ce dépôt** : il reste la propriété de Drawabox Art Instruction Inc. Sans lui, l'application propose les 16 exercices notés, l'anatomie et le dessin libre, sans le texte des leçons. C'est ce que montre la démonstration en ligne. Le cours est gratuit : **[drawabox.com](https://drawabox.com)**.

<details>
<summary>Schéma attendu de <code>drawabox.json</code></summary>

```jsonc
{ "source": "...", "scraped_at": "...", "lesson_count": 13,
  "exercises": [
    { "id": "...", "lesson": 1, "name": "superimposedlines",
      "title": "...", "url": "...", "images": [], "markdown": "..." }
  ],
  "lessons": [
    { "id": "1", "part": "part1", "part_name": "...", "title": "...",
      "exercises": [ { "id": "...", "title": "...", "url": "..." } ],
      "pages": [ { "page": 1, "section": "...", "images": [], "markdown": "..." } ] }
  ] }
```
</details>

## Structure

```
src/canvas/       capture des Pointer Events, rendu et brosses
src/validators/   le cœur : un module par critère, primitives, tracés de test
src/learn/        reconnaissance de forme et comparaison à de vrais traits
src/content/      chargement du contenu, progression
src/ui/           vues, modes d'exercice, références flottantes, thèmes
ml/               données réelles, entraînement et étalonnage
server.mjs        serveur de développement, sans cache
```

## Limites

- **De vrais traits, mais pas d'élèves.** Quick, Draw! rassemble des joueurs pressés, souvent à la souris ou au doigt, pas des élèves au stylet. Aucun trait n'a été noté par un professeur : le score mesure la régularité du geste et ne remplace pas [le retour de la communauté Drawabox](https://drawabox.com/lesson/0/2/critique).
- **Mesuré sur les traits qui ont servi à corriger les règles.** Les pourcentages d'étalonnage ne viennent pas d'un échantillon séparé, contrairement à ceux du modèle.
- **Seules les lignes** ont été étalonnées ainsi ; les cercles sont comparés à de vrais traits, sans que leurs règles aient changé de seuil. Les seuils de perspective et de précision restent empiriques.

## Suite

- Faire noter des tracés au stylet par des professeurs, puis comparer.
- Compléter les règles géométriques par un retour qualitatif.

## Crédits

Cursus, texte pédagogique et images : **[Drawabox](https://drawabox.com)**, © Drawabox Art Instruction Inc. Série « Anatomy Quick Tips » : **[Sinix Design](https://www.youtube.com/@sinixdesign)**, lue via l'intégration YouTube officielle.

Traits réels : [Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset), Google, licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `src/learn/` en contient un extrait et des statistiques dérivées.

Le code est sous [licence MIT](LICENSE), qui ne couvre pas le contenu pédagogique. Projet personnel, sans but lucratif.
