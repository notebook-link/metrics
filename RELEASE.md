# Making a new release of notebook-metrics

This repository publishes the JupyterLab extension to npm and the Python
wheel and source distribution to PyPI. Both projects are named
`notebook-metrics`. The npm version in `package.json` is the source of truth.
For example, `1.0.0-alpha.2` on npm becomes `1.0.0a2` on PyPI.

## One-time setup

Both registries can trust the same GitHub Actions workflow. On each existing
package, check or add a GitHub Actions trusted publisher with these settings.

| Setting            | Value                 |
| ------------------ | --------------------- |
| GitHub owner       | `notebook-link`       |
| Repository         | `metrics`             |
| Workflow filename  | `publish-release.yml` |
| GitHub environment | `release`             |

On PyPI, open the project's **Publishing** settings. On npm, open the
package's **Settings** and enable **Allow npm publish** for the publisher.
The publish job requests a short-lived credential from each registry through
GitHub Actions. [PyPI trusted publishers](https://docs.pypi.org/trusted-publishers/adding-a-publisher/)
and [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/).

The repository has a GitHub environment named `release`. Both workflows use
GitHub's built-in `GITHUB_TOKEN`. Jupyter Releaser pushes its release commit
and tag to the target branch. If branch or tag rules later require a different
publisher identity, configure an authorized GitHub App before releasing.
Releasing from a maintenance branch also requires permission for Actions to
open a changelog PR against the default branch.

## Automated releases with Jupyter Releaser

Both workflows run on manual dispatch. Merging a preparation PR runs normal CI.

1. After CI passes on `main`, run **Step 1: Prep Release** from Actions. Enter
   the full npm version, for example `1.0.0-alpha.2`. For the second alpha, set
   **since** to `04eb3247989a5e06cd58ef60048602e578a3dde9`, the source commit
   recorded in the first npm package. The first release has no Git tag.
2. Review and edit the notes in the draft GitHub release. The publish step
   commits the version and changelog to the target branch.
3. Run **Step 2: Publish Release** and supply that draft's URL. For the second
   alpha choose the npm tag **alpha** so `npm install notebook-metrics@alpha`
   gets the new version. The **automatic** setting uses `next` for prereleases
   and `latest` for stable releases.
4. Verify the GitHub release, the version on PyPI, and the npm dist-tag.
   Step 2 builds and checks the distributions, tags the release commit,
   and publishes the packages. GitHub suppresses
   push-triggered workflow runs for commits and tags created by `GITHUB_TOKEN`.
   After the automated version bump, run `pixi update notebook-metrics` on
   Apple silicon to refresh the development lockfile's editable package version.

Use the automated flow when Jupyter Releaser should own the version and
changelog commit. The manual path below also supports publishing a dedicated
version and changelog PR after it merges. [Jupyter Releaser workflow guide](https://jupyter-releaser.readthedocs.io/en/stable/get_started/making_release_from_repo.html)

## Manual release from a versioned commit

For a release PR, set the npm version in `package.json`, refresh the editable
package in the Pixi lock on Apple silicon, and update `CHANGELOG.md`. For
the second alpha, run these commands.

```sh
npm --no-git-tag-version version 1.0.0-alpha.2
pixi update notebook-metrics
```

After merge, build from a fresh checkout of the tested commit with the
development environment active. Pack npm before cleaning the compiled
TypeScript for the Python build.

```sh
jlpm install --immutable
jlpm build:prod
mkdir -p dist
npm pack --pack-destination dist
jlpm clean:all
python -m build
twine check dist/*.whl dist/*.tar.gz
```

To publish the second alpha manually, authenticate as a package maintainer
and upload the files from that build.

```sh
twine upload dist/*.whl dist/*.tar.gz
npm publish ./dist/notebook-metrics-1.0.0-alpha.2.tgz --access public --tag alpha
```

Tag the tested commit and create the corresponding GitHub prerelease using
the reviewed changelog entry.

## Publishing to conda-forge

For a new feedstock, follow the [conda-forge submission guide](https://conda-forge.org/docs/maintainer/adding_pkgs.html).
For existing feedstocks, the update bot can open a PR when a new release is available on PyPI.
