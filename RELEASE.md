# Releasing notebook-metrics

Jupyter Releaser publishes `notebook-metrics` to npm and PyPI. The npm version
in `package.json` determines the Python package version.

## Release from GitHub Actions

1. After CI passes on `main`, run **Step 1: Prep Release** from `main` with the
   full npm version. The changelog starts at the previous tag by default. If the
   previous release has no tag, enter its source commit in **since**.
2. Review the notes and prerelease status in the draft GitHub release. Run
   **Step 2: Publish Release** from `main` with that draft's URL. Jupyter
   Releaser sets the npm tag to `next` for prereleases and `latest` for stable
   releases.
3. Verify the GitHub release, both registry versions, and the npm dist-tag.
   On Apple silicon, run `pixi update notebook-metrics` and commit the refreshed
   development lockfile.

If an upload is interrupted, compare any files already on PyPI or npm with
the same draft's `asset_shas.json` using SHA-256. If they match, rerun Step 2
with the draft's **current** URL. Investigate any
mismatch before continuing. [Jupyter Releaser guide](https://jupyter-releaser.readthedocs.io/en/stable/get_started/making_release_from_repo.html)

## Trusted publishing setup

Configure both registries to trust the `publish-release.yml` workflow in
`notebook-link/metrics` and the `release` environment. In GitHub, allow only the
`main` branch to deploy to that environment. On npm, enable **Allow npm publish**
for this publisher. [PyPI setup](https://docs.pypi.org/trusted-publishers/adding-a-publisher/)
and [npm setup](https://docs.npmjs.com/trusted-publishers/).

## Manual release from a versioned commit

For a dedicated release PR, set the version with
`npm --no-git-tag-version version "${RELEASE_VERSION:?}"`, update
`CHANGELOG.md`, and refresh the Pixi lockfile on Apple silicon. After merge,
build from a fresh checkout of that commit with the development environment,
`build`, and `twine` installed.

```sh
jlpm install --immutable
jlpm build:prod
mkdir -p dist
npm pack --pack-destination dist
jlpm clean:all
python -m build
twine check dist/*.whl dist/*.tar.gz
```

Authenticate as a package maintainer and upload the distributions.

```sh
tag=$(node -p "require('./package.json').version.split('+')[0].includes('-') ? 'next' : 'latest'")
npm publish ./dist/notebook-metrics-*.tgz --access public --tag "$tag"
twine upload dist/*.whl dist/*.tar.gz
```

Tag the tested commit and create the GitHub release from the changelog entry.
Mark prereleases accordingly.
