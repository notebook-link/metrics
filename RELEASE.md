# Making a new release of notebook-metrics

This repository publishes the JupyterLab extension to npm and the Python
wheel and source distribution to PyPI. Both projects are named
`notebook-metrics`. The npm version in `package.json` is the source of truth.
Hatch derives the Python version from it, including the prerelease suffix.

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

In the GitHub `release` environment, restrict deployment branches to `main`
and any maintenance branches authorized to publish. Both workflows use
GitHub's built-in `GITHUB_TOKEN`. Jupyter Releaser pushes its release commit
and tag to the target branch. If branch or tag rules later require a different
publisher identity, configure an authorized GitHub App before releasing.
Releasing from a maintenance branch also requires permission for Actions to
open a changelog PR against the default branch.

## Automated releases with Jupyter Releaser

1. After CI passes on the target branch, select that branch in Actions under
   **Use workflow from** for **Step 1: Prep Release** and enter the full npm
   version. The changelog starts at the previous release tag by default. If
   that release has no tag, enter its source commit in **since**.
2. Review and edit the notes in the draft GitHub release. The publish step
   commits the version and changelog to the target branch.
3. Run **Step 2: Publish Release** from the same branch with the reviewed
   draft's URL. The **automatic** npm dist-tag uses `next` for prereleases and
   `latest` for stable releases. Choose **alpha** to publish to the `alpha` channel.
4. Verify the GitHub release, the version on PyPI, and the npm dist-tag.
   Step 2 builds and checks the distributions, tags the release commit,
   and publishes the packages. GitHub suppresses
   push-triggered workflow runs for commits and tags created by `GITHUB_TOKEN`.
   After the automated version bump, run `pixi update notebook-metrics` on
   Apple silicon to refresh the development lockfile's editable package version.

If an upload is interrupted, run Step 2 again with the same draft's current
URL and npm dist-tag. It reuses the draft assets and checks the SHA-256 of
each file already on PyPI before continuing.

Use the automated flow when Jupyter Releaser should own the version and
changelog commit. The manual path below also supports publishing a dedicated
version and changelog PR after it merges. [Jupyter Releaser workflow guide](https://jupyter-releaser.readthedocs.io/en/stable/get_started/making_release_from_repo.html)

## Manual release from a versioned commit

For a release PR, set `RELEASE_VERSION` to the full npm version and run the
following commands on Apple silicon. Commit the version, the refreshed Pixi
lockfile, and the corresponding entry in `CHANGELOG.md` together.

```sh
npm --no-git-tag-version version "${RELEASE_VERSION:?Set RELEASE_VERSION}"
pixi update notebook-metrics
```

After merge, build from a fresh checkout of the tested commit with the
development environment active and the Python packages `build` and `twine`
installed. Pack npm before cleaning the compiled TypeScript for the Python build.

```sh
jlpm install --immutable
jlpm build:prod
mkdir -p dist
npm pack --pack-destination dist
jlpm clean:all
python -m build
twine check dist/*.whl dist/*.tar.gz
```

Authenticate as a package maintainer and set `NPM_DIST_TAG` to the intended
channel (`latest` for a stable release, or the chosen prerelease tag). Upload
the files from that build.

```sh
npm publish ./dist/notebook-metrics-*.tgz --access public --tag "${NPM_DIST_TAG:?Set NPM_DIST_TAG}"
twine upload dist/*.whl dist/*.tar.gz
```

Tag the tested commit and create the GitHub release using the reviewed
changelog entry. Mark it as a prerelease when appropriate.

## Publishing to conda-forge

For a new feedstock, follow the [conda-forge submission guide](https://conda-forge.org/docs/maintainer/adding_pkgs.html).
For existing feedstocks, the update bot can open a PR when a new release is available on PyPI.
