import io
import json
from urllib.error import HTTPError

import pytest

import check_release


@pytest.fixture
def draft(tmp_path, monkeypatch):
    repo = "notebook-link/metrics"
    release = {
        "id": 12, "draft": True, "target_commitish": "main", "tag_name": "v2.0.0a1",
        "html_url": f"https://github.com/{repo}/releases/tag/untagged-123",
        "assets": [{"name": "metadata.json", "id": 3}],
    }
    metadata = {
        "repo": repo, "branch": "main", "ref": "refs/heads/main",
        "version_spec": "2.0.0-alpha.1", "version": "2.0.0a1", "expected_sha": "a" * 40,
    }
    responses = {
        f"repos/{repo}/releases": [[], [release]],
        f"repos/{repo}/releases/12": release,
        f"repos/{repo}/releases/assets/3": metadata,
    }
    monkeypatch.setattr(check_release, "api", lambda endpoint, *args: responses[endpoint])
    event = tmp_path / "event.json"
    event.write_text(json.dumps({"inputs": {
        "release_url": release["html_url"], "steps_to_skip": "check-npm, publish_assets",
    }}))
    output = tmp_path / "output"
    monkeypatch.setenv("GITHUB_EVENT_PATH", str(event))
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("GITHUB_REPOSITORY", repo)
    monkeypatch.setenv("GITHUB_REF_NAME", "main")
    monkeypatch.setenv("GITHUB_REF_TYPE", "branch")
    return release, metadata, event, output


def test_keeps_the_reviewed_draft_after_tagging(draft, monkeypatch):
    release, _, _, output = draft
    check_release.main("publish")
    initial = dict(line.split("=", 1) for line in output.read_text().splitlines())
    assert initial["steps_to_skip"] == "check-npm,publish-assets"
    assert initial["release_url"] == release["html_url"]

    monkeypatch.setenv("DRAFT_ID", initial["draft_id"])
    release["html_url"] = release["html_url"].replace("untagged-123", release["tag_name"])
    check_release.main("finalize")
    final = dict(line.split("=", 1) for line in output.read_text().splitlines())
    assert final == {**initial, "release_url": release["html_url"]}


@pytest.mark.parametrize("url", ["", "https://github.com/other/metrics/releases/tag/v2"])
def test_requires_a_draft_url_in_this_repo(draft, url):
    _, _, event, _ = draft
    event.write_text(json.dumps({"inputs": {"release_url": url}}))
    with pytest.raises(ValueError, match="draft release in this repository"):
        check_release.main("publish")


@pytest.mark.parametrize(
    "change, value",
    [("draft", False), ("target_commitish", "other"), ("tag_name", "v1.0.0"), ("branch", "other"),
     ("version_spec", "next"), ("since", "two words"), ("unknown_option", "on")],
)
def test_rejects_inconsistent_drafts(draft, change, value):
    release, metadata, _, _ = draft
    if change in release:
        release[change] = value
    else:
        metadata[change] = value
    with pytest.raises(ValueError):
        check_release.main("publish")


def test_rejects_a_misspelled_skip(draft):
    release, _, event, _ = draft
    event.write_text(json.dumps({"inputs": {
        "release_url": release["html_url"], "steps_to_skip": "publish-asset",
    }}))
    with pytest.raises(ValueError, match="steps_to_skip"):
        check_release.main("publish")


def test_partial_pypi_upload(monkeypatch):
    hashes = {"release.whl": "abc", "source.tar.gz": "def"}
    published = {"filename": "release.whl", "digests": {"sha256": "abc"}}
    monkeypatch.setattr(check_release, "asset", lambda *args: hashes)
    def response(url, timeout):
        return io.StringIO(json.dumps({"urls": [published]}))

    monkeypatch.setattr(check_release, "urlopen", response)
    check_release.check_pypi_files({}, "notebook-link/metrics", "2.0.0a1")
    published["digests"]["sha256"] = "different"
    with pytest.raises(ValueError, match="differs"):
        check_release.check_pypi_files({}, "notebook-link/metrics", "2.0.0a1")


def test_new_pypi_version(monkeypatch):
    def missing(url, timeout):
        raise HTTPError(url, 404, "Not Found", {}, None)

    monkeypatch.setattr(check_release, "urlopen", missing)
    check_release.check_pypi_files({}, "notebook-link/metrics", "2.0.0a1")
