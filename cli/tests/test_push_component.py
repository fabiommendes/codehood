"""
Tests for `codehood.push.component`: reading `components/<folder>/` into the
payload of a component `PUT`, and the build report. Pure: files in, values out.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from codehood.api import generated
from codehood.push.component import (
    COMPONENT_LOCK,
    ComponentFile,
    InvalidComponent,
    scan_components,
)
from codehood.push.component_build import (
    BuildOutcome,
    describe_build,
    wait_for_build,
)


def build(state: str, **fields) -> generated.Build:
    return generated.Build.model_validate(
        {
            "state": state,
            "builder": "0.1.0",
            "tag": None,
            "log": None,
            "finishedAt": None,
            **fields,
        }
    )


def make(
    root: Path,
    folder: str = "pendulo",
    *,
    manifest: dict | None = None,
    lock: bool = True,
    extra: dict[str, str | bytes] | None = None,
) -> Path:
    """
    A component folder with a manifest, a lock, one module and what `extra` adds.
    """
    base = root / "components" / folder
    manifest = manifest or {
        "name": folder,
        "main": "src/Main.elm",
        "css": "style.css",
        "assets": ["assets/*.png"],
    }
    files: dict[str, str | bytes] = {
        "component.json": json.dumps(manifest),
        "src/Main.elm": "module Main exposing (main)\n",
        "src/Util/Math.elm": "module Util.Math exposing (..)\n",
        "style.css": "body {}\n",
        "assets/a.png": b"png-a",
        "assets/b.png": b"png-b",
        # What a local build and tools leave behind, and what is not declared.
        "dist/component.js": "x",
        "dist/assets/a.png": b"png-a",
        ".out/y.js": "x",
        "elm-stuff/0.19.1/d.dat": b"x",
        "elm.json": "{}",
        "notes.md": "scratch",
        "src/Scratch.js": "x",
        **(extra or {}),
    }
    if lock:
        files[COMPONENT_LOCK] = "{}"
    for name, content in files.items():
        path = base / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, str):
            path.write_text(content, encoding="utf-8")
        else:
            path.write_bytes(content)
    return base


def only(root: Path, exclude=()) -> ComponentFile | InvalidComponent:
    scan = scan_components(root, exclude)
    assert len(scan.items) == 1, scan
    return scan.items[0]


def paths(item: ComponentFile) -> list[str]:
    return [entry.path for entry in item.files]


def test_a_component_sends_the_manifest_the_lock_the_sources_the_css_and_the_assets(
    tmp_path,
):
    make(tmp_path)
    item = only(tmp_path)
    assert isinstance(item, ComponentFile)
    assert item.slug == "pendulo"
    assert paths(item) == [
        "assets/a.png",
        "assets/b.png",
        "component.json",
        "component.lock.json",
        "src/Main.elm",
        "src/Util/Math.elm",
        "style.css",
    ]


def test_build_output_and_undeclared_files_never_travel(tmp_path):
    make(tmp_path)
    item = only(tmp_path)
    assert isinstance(item, ComponentFile)
    sent = " ".join(paths(item)) + " "
    for left_out in ("dist", ".out", "elm-stuff", "elm.json", "notes.md", ".js "):
        assert left_out not in sent


def test_the_payload_is_the_slug_and_the_sorted_path_hash_pairs(tmp_path):
    make(tmp_path)
    item = only(tmp_path)
    assert isinstance(item, ComponentFile)
    payload = item.payload
    assert payload["slug"] == "pendulo"
    files = payload["files"]
    assert isinstance(files, list)
    assert files[0] == {
        "path": "assets/a.png",
        "hash": hashlib.sha256(b"png-a").hexdigest(),
    }
    assert [f["path"] for f in files] == sorted(f["path"] for f in files)
    assert set(item.blobs) == {f["hash"] for f in files}


def test_the_rev_follows_the_content_and_nothing_else(tmp_path):
    make(tmp_path)
    first = only(tmp_path)
    again = only(tmp_path)
    assert isinstance(first, ComponentFile) and isinstance(again, ComponentFile)
    assert first.rev == again.rev
    (tmp_path / "components/pendulo/src/Main.elm").write_text("module Main\n")
    changed = only(tmp_path)
    assert isinstance(changed, ComponentFile)
    assert changed.rev != first.rev


def test_the_manifest_name_is_the_slug_and_a_different_folder_warns(tmp_path):
    make(
        tmp_path,
        "folder",
        manifest={"name": "pendulo", "main": "src/Main.elm"},
    )
    scan = scan_components(tmp_path)
    (item,) = scan.items
    assert isinstance(item, ComponentFile)
    assert item.slug == "pendulo"
    assert len(scan.warnings) == 1
    assert "folder" in scan.warnings[0] and "pendulo" in scan.warnings[0]


def test_a_missing_lock_is_refused_with_the_command_that_writes_it(tmp_path):
    make(tmp_path, lock=False)
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert item.slug == "pendulo"
    assert "component.lock.json is missing" in item.reason
    assert "codehood-components check components/pendulo" in item.reason


def test_javascript_and_html_assets_are_refused(tmp_path):
    make(
        tmp_path,
        manifest={
            "name": "pendulo",
            "main": "src/Main.elm",
            "assets": ["assets/*.png", "extra/*"],
        },
        extra={"extra/boot.js": "x", "extra/page.html": "x", "extra/m.mjs": "x"},
    )
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    for name in ("extra/boot.js", "extra/page.html", "extra/m.mjs"):
        assert name in item.reason


def test_an_asset_pattern_that_matches_nothing_is_refused(tmp_path):
    make(
        tmp_path,
        manifest={"name": "pendulo", "main": "src/Main.elm", "assets": ["no/*.png"]},
    )
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert '"no/*.png" matches no file' in item.reason


def test_an_asset_pattern_does_not_reach_into_the_build_folders(tmp_path):
    make(
        tmp_path,
        manifest={"name": "pendulo", "main": "src/Main.elm", "assets": ["**/*.png"]},
    )
    item = only(tmp_path)
    assert isinstance(item, ComponentFile)
    assert [p for p in paths(item) if p.endswith(".png")] == [
        "assets/a.png",
        "assets/b.png",
    ]


def test_a_manifest_that_is_not_valid_is_refused_under_the_best_slug(tmp_path):
    make(tmp_path, "bad", manifest={"name": "Not Valid", "main": "src/Main.elm"})
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert item.slug == "bad"
    assert '"name"' in item.reason


def test_a_missing_main_is_refused(tmp_path):
    make(tmp_path, manifest={"name": "pendulo", "main": "src/Nope.elm"})
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert "src/Nope.elm: not found" in item.reason


def test_a_folder_without_a_manifest_is_refused(tmp_path):
    (tmp_path / "components" / "empty").mkdir(parents=True)
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert "no component.json" in item.reason


def test_two_folders_with_one_name_leave_the_second_invalid(tmp_path):
    make(tmp_path, "a", manifest={"name": "same", "main": "src/Main.elm"})
    make(tmp_path, "b", manifest={"name": "same", "main": "src/Main.elm"})
    first, second = scan_components(tmp_path).items
    assert isinstance(first, ComponentFile)
    assert isinstance(second, InvalidComponent)
    assert "components/a" in second.reason


def test_a_file_an_exclude_pattern_matches_is_not_sent(tmp_path):
    make(tmp_path)
    item = only(tmp_path, ["components/pendulo/assets/b.png"])
    assert isinstance(item, ComponentFile)
    assert "assets/b.png" not in paths(item)
    assert "assets/a.png" in paths(item)


def test_a_folder_an_exclude_pattern_matches_is_left_out_whole(tmp_path):
    make(tmp_path)
    scan = scan_components(tmp_path, ["components/pendulo"])
    assert scan.items == ()
    ((kind, slug, path),) = [(e.kind, e.slug, e.path) for e in scan.excluded]
    assert (kind, slug, path) == ("component", "pendulo", "components/pendulo")


def test_underscored_folders_and_loose_files_are_not_read(tmp_path):
    make(tmp_path, "_draft")
    (tmp_path / "components" / "README.md").write_text("x")
    assert scan_components(tmp_path).items == ()


def test_no_components_folder_is_no_components(tmp_path):
    assert scan_components(tmp_path).items == ()


def test_a_path_the_server_would_refuse_is_refused_here(tmp_path):
    make(
        tmp_path,
        manifest={"name": "pendulo", "main": "src/Main.elm", "assets": ["a/*"]},
        extra={"a/-bad.png": b"x"},
    )
    item = only(tmp_path)
    assert isinstance(item, InvalidComponent)
    assert "a/-bad.png" in item.reason


#
# Build report
#
def test_describe_an_ok_build():
    (line,) = describe_build("p", BuildOutcome(build("OK", tag="codehood-u-1")))
    assert line == "build p: ok (builder 0.1.0, tag codehood-u-1)"


def test_describe_a_failed_build_shows_its_whole_log():
    lines = describe_build(
        "p", BuildOutcome(build("FAILED", log="src/Main.elm:3:1\nbad thing\n"))
    )
    assert lines == (
        "build p: failed (builder 0.1.0)",
        "    src/Main.elm:3:1",
        "    bad thing",
    )


def test_describe_a_pending_build_says_how_to_ask_later():
    (line,) = describe_build("p", BuildOutcome(build("QUEUED")))
    assert "codehood component status p" in line
    (line,) = describe_build("p", BuildOutcome(build("RUNNING"), timed_out=True))
    assert "still running" in line and "codehood component status p" in line


def test_describe_a_server_with_no_builder():
    (line,) = describe_build("p", BuildOutcome(None))
    assert "no builder installed" in line


def test_wait_reads_again_until_the_build_ends():
    answers = iter([build("RUNNING"), build("OK")])
    slept: list[float] = []
    outcome = wait_for_build(
        build("QUEUED"),
        lambda: next(answers),
        timeout=60,
        poll=2,
        sleep=slept.append,
        clock=lambda: 0.0,
    )
    assert outcome.build is not None and outcome.build.state == "OK"
    assert not outcome.timed_out
    assert slept == [2, 2]


def test_wait_gives_up_at_the_deadline():
    now = [0.0]

    def sleep(seconds: float) -> None:
        now[0] += seconds

    outcome = wait_for_build(
        build("QUEUED"),
        lambda: build("RUNNING"),
        timeout=5,
        poll=2,
        sleep=sleep,
        clock=lambda: now[0],
    )
    assert outcome.timed_out
    assert outcome.build is not None and outcome.build.state == "RUNNING"


def test_a_zero_timeout_reads_nothing():
    def read() -> generated.Build | None:
        raise AssertionError("must not read")

    outcome = wait_for_build(build("QUEUED"), read, timeout=0)
    assert not outcome.timed_out
    assert outcome.build is not None and outcome.build.state == "QUEUED"
