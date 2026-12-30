# Mettre Basalt sur le Microsoft Store

Avec le Store, Windows n'affiche plus de message de protection, et les mises à jour se font toutes seules.

## 1. S'inscrire

1. Ouvre <https://storedeveloper.microsoft.com> et choisis le compte **individuel**. Il est gratuit.
2. Microsoft demande une pièce d'identité et une photo du visage. Fais-le toi-même : ces documents ne passent jamais par Basalt.
3. Le **nom d'éditeur** sera visible par tout le monde. Choisis un pseudo si tu ne veux pas montrer ton vrai nom.

**Si tu es mineur.** Le contrat de Microsoft ne donne pas d'âge minimum, mais il faut avoir « le pouvoir et l'autorité » de le signer (article 7.a). Un mineur ne l'a en général pas seul. Le plus sûr est qu'un parent ouvre le compte à son nom, avec sa pièce d'identité, et envoie Basalt lui-même. Avant, demande au support de Microsoft si un mineur peut avoir un compte avec l'accord d'un parent. Ne donne jamais une fausse date de naissance, et n'utilise pas la pièce d'identité d'un parent sans lui.

## 2. Réserver le nom

Dans l'Espace partenaires : **Applications et jeux** → **Nouveau produit** → **Jeu** ou **Application** → `Basalt`.
Si le nom est pris, essaie `Basalt Launcher`.

Basalt aide à jouer sans être un jeu, mais il télécharge les fichiers d'un jeu. **Jeu** est le choix le plus prudent.

## 3. Donner l'identité au projet

Dans l'Espace partenaires : **Gestion des produits** → **Identité du produit**. Ces trois valeurs ne sont pas secrètes.
Dans GitHub : **Settings** → **Secrets and variables** → **Actions** → onglet **Variables** → **New repository variable**.

| Variable GitHub | Valeur dans l'Espace partenaires |
|---|---|
| `STORE_NAME` | Package/Identity/Name |
| `STORE_PUBLISHER` | Package/Identity/Publisher (commence par `CN=`) |
| `STORE_PUBLISHER_NAME` | Package/Properties/PublisherDisplayName |

## 4. Récupérer le paquet

Il est fabriqué et essayé après chaque publication. Pour le faire à la main : onglet **Actions** → **Paquet Microsoft Store** → **Run workflow**.
Une fois l'essai fini, télécharge **Paquet-Store** en bas de sa page : le fichier `.appx` est dans le zip. Il n'est pas signé, c'est normal : le Store le signe.

La version 0.20.0 de Basalt s'appelle 1.20.0.0 dans le Store, qui refuse les numéros commençant par 0.

## 5. Remplir et envoyer

- **Paquets** : le fichier `.appx`, pour Windows Desktop seulement.
- **Prix** : gratuit.
- **Classification par âge** : réponds au questionnaire pour Basalt. Oui, il donne accès à Internet et à des contenus créés par d'autres (mods, skins). Non, il n'a ni achat, ni jeu d'argent, ni messagerie.
- **Confidentialité** : réponds oui, avec le lien <https://github.com/kctusgaming-collab/basalt/blob/main/docs/privacy.md>.
- **Fiche** : les textes de [fiche.md](fiche.md) et les images de [captures](captures).

Microsoft vérifie ensuite l'application. S'il refuse, garde son message : il dit quel point corriger.
