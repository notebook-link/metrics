"""Check workflow inputs before handing them to Jupyter Releaser."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen


NUMBER = r"(?:0|[1-9][0-9]*)"
PRERELEASE = rf"(?:{NUMBER}|[0-9]*[A-Za-z-][A-Za-z0-9-]*)"
VERSION = (
    rf"{NUMBER}\.{NUMBER}\.{NUMBER}(?:-{PRERELEASE}(?:\.{PRERELEASE})*)?"
    r"(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?"
)
REF = r"[A-Za-z0-9_][A-Za-z0-9_./-]*"
STEPS = {
    "prep-git", "ensure-sha", "bump-version", "extract-changelog", "build-npm",
    "check-npm", "build-python", "check-python", "tag-release", "populate-release",
    "extract-release", "publish-assets", "forwardport-changelog", "publish-release",
}


def check(name, value, pattern):
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise ValueError(f"Invalid {name}")


def check_prep(inputs):
    check("version_spec", inputs["version_spec"], VERSION)
    if inputs.get("post_version_spec"):
        check(
            "post_version_spec", inputs["post_version_spec"],
            rf"{VERSION}|(?:pre)?(?:major|minor|patch)|prerelease|from-git",
        )
    if inputs.get("since"):
        check("since date or git reference", inputs["since"], r"[A-Za-z0-9_][A-Za-z0-9_./:+-]*")


def api(endpoint, *options):
    return json.loads(subprocess.check_output(["gh", "api", endpoint, *options]))


def asset(release, name, repo):
    for item in release["assets"]:
        if item["name"] == name:
            endpoint = f"repos/{repo}/releases/assets/{item['id']}"
            return api(endpoint, "-H", "Accept: application/octet-stream")
    raise ValueError(f"The release draft is missing {name}")


def check_draft(release, repo, branch):
    if not release["draft"] or release["target_commitish"] != branch:
        raise ValueError("Select a draft release for the workflow branch")
    prefix = re.escape(f"https://github.com/{repo}/releases/tag/")
    check("draft release URL", release["html_url"], prefix + r"[A-Za-z0-9][A-Za-z0-9.+-]*")

    # The action imports every key in metadata.json as a release option.
    metadata = asset(release, "metadata.json", repo)
    if metadata.keys() - {
        "repo", "branch", "ref", "version", "version_spec", "expected_sha", "since",
        "since_last_stable", "post_version_spec", "post_version_message", "silent",
    }:
        raise ValueError("Unexpected options in the draft's metadata.json")
    target = (metadata["repo"], metadata["branch"], metadata["ref"])
    if target != (repo, branch, f"refs/heads/{branch}"):
        raise ValueError("The draft metadata must target this repository and workflow branch")
    check_prep(metadata)
    check("source commit", metadata["expected_sha"], r"[0-9a-f]{40}")
    check("Python version", metadata["version"], r"[0-9][A-Za-z0-9.+-]*")
    if release["tag_name"] != f"v{metadata['version']}":
        raise ValueError("The release tag and draft version disagree")
    return metadata["version"]


def check_pypi_files(release, repo, version):
    # Twine skips by filename. Only reuse files identical to this draft's assets.
    try:
        url = f"https://pypi.org/pypi/notebook-metrics/{version}/json"
        with urlopen(url, timeout=30) as response:
            files = json.load(response)["urls"]
    except HTTPError as error:
        if error.code == 404:
            return
        raise
    hashes = asset(release, "asset_shas.json", repo)
    for file in files:
        if hashes.get(file["filename"]) != file["digests"]["sha256"]:
            raise ValueError(f"PyPI file differs from the release draft: {file['filename']}")


def main(stage):
    inputs = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["inputs"]
    repo = os.environ["GITHUB_REPOSITORY"]
    branch = os.environ["GITHUB_REF_NAME"]
    if os.environ["GITHUB_REF_TYPE"] != "branch":
        raise ValueError("Run the release workflow from a branch")
    check("workflow branch", branch, REF)
    if stage == "prep":
        check_prep(inputs)
        return

    skip = inputs.get("steps_to_skip", "")
    steps = [step.strip().replace("_", "-") for step in skip.split(",")] if skip else []
    if set(steps) - STEPS:
        raise ValueError("Unknown step in steps_to_skip")
    if stage == "publish":
        pages = api(f"repos/{repo}/releases", "--paginate", "--slurp")
        release = next(
            (r for page in pages for r in page if r["html_url"] == inputs["release_url"]), None
        )
        if release is None:
            raise ValueError("Enter the URL of a draft release in this repository")
    elif stage == "finalize":
        # Populating a draft can change its URL when the Git tag is pushed.
        release = api(f"repos/{repo}/releases/{int(os.environ['DRAFT_ID'])}")
    else:
        raise ValueError(f"Unknown release stage: {stage}")
    version = check_draft(release, repo, branch)
    if stage == "finalize" and "publish-assets" not in steps:
        check_pypi_files(release, repo, version)

    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        print(f"draft_id={release['id']}", file=output)
        print(f"release_url={release['html_url']}", file=output)
        print(f"steps_to_skip={','.join(steps)}", file=output)


if __name__ == "__main__":
    main(sys.argv[1])
