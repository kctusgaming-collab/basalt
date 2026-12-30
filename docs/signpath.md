# Activer la signature Windows

À faire une fois, par le propriétaire du dépôt, quand SignPath a accepté Basalt. Avant cela, les versions sortent normalement, sans signature.

## 1. Dans SignPath

1. Ajoute le système de fabrication prédéfini **GitHub.com** à l'organisation, puis relie-le au projet.
2. Crée le projet avec l'adresse `https://github.com/kctusgaming-collab/basalt`.
3. Colle cette configuration de fichier (**Artifact configuration**) :

```xml
<?xml version="1.0" encoding="utf-8"?>
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters>
    <parameter name="version" required="true" />
  </parameters>
  <zip-file>
    <pe-file path="Basalt-${version}-win-x64.exe" product-name="Basalt" product-version="${version}">
      <authenticode-sign />
    </pe-file>
  </zip-file>
</artifact-configuration>
```

4. Crée un jeton d'API pour un compte qui a le droit de demander une signature.

## 2. Dans GitHub

Dans **Settings > Secrets and variables > Actions** :

| Onglet | Nom | Valeur |
| --- | --- | --- |
| Secrets | `SIGNPATH_API_TOKEN` | le jeton d'API |
| Variables | `SIGNPATH_ORGANIZATION_ID` | l'identifiant de l'organisation SignPath |
| Variables | `SIGNPATH_PROJECT` | l'identifiant court du projet |
| Variables | `SIGNPATH_POLICY` | l'identifiant court de la règle de signature |

La signature s'active dès que `SIGNPATH_ORGANIZATION_ID` existe.

## 3. À chaque version

Après les essais, la publication attend jusqu'à cinq heures. Ouvre SignPath et accepte la demande. Sans réponse, ou si la signature est mauvaise, rien n'est publié.

Après la première version signée, retire la ligne « Status » de la [page de signature](code-signing-policy.md).
