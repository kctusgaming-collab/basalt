# Code signing policy

> **Status:** Basalt is not signed yet. This policy applies from the first release accepted by SignPath Foundation. Until then, the Windows installer is published without a signature.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## What is signed

Only the Windows installer (`Basalt-<version>-win-x64.exe`), built from [this repository](https://github.com/kctusgaming-collab/basalt) by [this GitHub Actions workflow](../.github/workflows/release.yml) on GitHub-hosted machines. Installers built on a personal computer are never signed. The Electron runtime inside the installer comes from the [Electron project](https://github.com/electron/electron) and is not signed separately.

Each release is signed only after the automated tests pass and an approver accepts it by hand.

## Team

- Authors, committers and reviewers: [kctusgaming-collab](https://github.com/kctusgaming-collab)
- Approver: [kctusgaming-collab](https://github.com/kctusgaming-collab)

Part of the code is written with an AI assistant, under the direction of the repository owner. Contributions from anyone else are reviewed before they are merged.

## Privacy

See the [privacy policy](privacy.md).

## Report a problem

Open an [issue](https://github.com/kctusgaming-collab/basalt/issues). A signed file that breaks these rules can also be reported to support@signpath.io.
