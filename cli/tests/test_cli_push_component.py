"""
`codehood push` and `components/`: what is sent, the three-way sync, the wait
for the build and what is shown of it, and `codehood component status`. The
server is `FakeCourseServer`.
"""

from __future__ import annotations

import importlib
import json
import shutil

import pytest
from fake_course_server import BASE, FakeCourseServer, build_json
from test_cli_push import CALENDAR_MD, SERVER, TARGET, TOML, _install_transport
from test_push_component import make
from typer.testing import CliRunner

from codehood.api import base as base_module
from codehood.cli.base import app
from codehood.push.base import base_dir

push_module = importlib.import_module("codehood.cli.push")
runner = CliRunner()

COMPONENT = f"{BASE}/component"


@pytest.fixture(autouse=True)
def credentials_path(tmp_path_factory, monkeypatch):
    store = tmp_path_factory.mktemp("credentials") / "credentials.toml"
    monkeypatch.setattr(base_module, "CREDENTIALS_PATH", store)
    base_module.save_token(SERVER, "test-token")


@pytest.fixture
def course(tmp_path):
    (tmp_path / "codehood.toml").write_text(TOML, encoding="utf-8")
    (tmp_path / "README.md").write_text("# CS101\n\nA description.\n", encoding="utf-8")
    (tmp_path / "calendar.md").write_text(CALENDAR_MD, encoding="utf-8")
    return tmp_path


@pytest.fixture
def server():
    held = FakeCourseServer()
    held.blobs = set()
    return held


def push(course, monkeypatch, server, *args):
    _install_transport(monkeypatch, server.transport())
    return runner.invoke(app, ["push", str(course), *args])


def component_requests(server, method):
    return [
        r
        for r in server.requests
        if r.url.path.startswith(COMPONENT) and r.method == method
    ]


def stored_base(course) -> dict:
    path = base_dir(course, TARGET) / "components.json"
    return json.loads(path.read_text(encoding="utf-8"))["entries"]


def test_a_new_component_is_created_with_its_bytes_and_the_build_is_shown(
    course, monkeypatch, server
):
    make(course)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "component pendulo (7 files)" in result.output
    assert "build pendulo: ok (builder 0.1.0, tag codehood-u-0123)" in result.output
    (put,) = component_requests(server, "PUT")
    assert put.headers["If-None-Match"] == "*"
    assert put.headers["content-type"].startswith("multipart/form-data")
    (sent,) = server.component_uploads
    assert len(sent) == len({f["hash"] for f in server.components["pendulo"]["files"]})
    assert set(stored_base(course)) == {"pendulo"}


def test_the_lock_is_always_part_of_the_push(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    sent = {f["path"] for f in server.components["pendulo"]["files"]}
    assert "component.lock.json" in sent
    assert "component.json" in sent
    assert not {p for p in sent if p.startswith(("dist", ".out", "elm-stuff"))}


def test_a_second_push_of_the_same_source_writes_nothing(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    again = push(course, monkeypatch, server)
    assert again.exit_code == 0, again.output
    assert len(component_requests(server, "PUT")) == 1


def test_an_edit_sends_only_the_changed_file_under_if_match(
    course, monkeypatch, server
):
    make(course)
    push(course, monkeypatch, server)
    updated_at = server.components["pendulo"]["updatedAt"]
    (course / "components/pendulo/src/Main.elm").write_text("module Main\n")
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    second = component_requests(server, "PUT")[1]
    assert second.headers["If-Match"] == f'"{updated_at}"'
    assert len(server.component_uploads[1]) == 1


def test_a_push_without_the_lock_stops_that_component_and_names_the_command(
    course, monkeypatch, server
):
    make(course, lock=False)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 1
    assert "invalid  component pendulo" in result.output
    assert "codehood-components check components/pendulo" in result.output
    assert component_requests(server, "PUT") == []


def test_a_failed_build_shows_its_log_and_fails_the_push(course, monkeypatch, server):
    server.builds = [build_json("FAILED", log="src/Main.elm:3:1\nNAMING ERROR")]
    make(course)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 1
    assert "build pendulo: failed" in result.output
    assert "    src/Main.elm:3:1" in result.output
    assert "    NAMING ERROR" in result.output
    # The source is on the server: the next push has nothing to send.
    assert set(stored_base(course)) == {"pendulo"}


def test_a_queued_build_is_waited_for(course, monkeypatch, server):
    server.builds = [
        build_json("QUEUED"),
        build_json("RUNNING"),
        build_json("OK"),
    ]
    monkeypatch.setattr("time.sleep", lambda seconds: None)
    make(course)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "build pendulo: ok" in result.output
    assert len(component_requests(server, "GET")) >= 2


def test_a_build_that_does_not_end_says_how_to_ask_later(course, monkeypatch, server):
    server.builds = [build_json("QUEUED")]
    monkeypatch.setattr(push_module, "BUILD_WAIT_SECONDS", 0.05)
    monkeypatch.setattr("time.sleep", lambda seconds: None)
    make(course)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "still queued" in result.output
    assert "codehood component status pendulo" in result.output


def test_no_wait_reads_the_build_no_further(course, monkeypatch, server):
    server.builds = [build_json("QUEUED")]
    make(course)
    result = push(course, monkeypatch, server, "--no-wait")
    assert result.exit_code == 0, result.output
    assert "not waited for" in result.output
    assert "codehood component status pendulo" in result.output
    assert component_requests(server, "GET") == []


def test_a_server_with_no_builder_is_reported_not_waited_for(
    course, monkeypatch, server
):
    server.builds = [None]
    make(course)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "no builder installed" in result.output


def test_a_folder_that_is_gone_is_deleted_from_the_server(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    shutil.rmtree(course / "components/pendulo")
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "delete component pendulo" in result.output
    assert server.components == {}


def test_no_prune_keeps_the_server_copy(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    shutil.rmtree(course / "components/pendulo")
    result = push(course, monkeypatch, server, "--no-prune")
    assert "skipped  delete component pendulo (--no-prune)" in result.output
    assert "pendulo" in server.components


def test_an_excluded_folder_is_neither_sent_nor_deleted(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    (course / "codehood.toml").write_text(
        TOML + '\n[push]\nexclude = ["components/pendulo"]\n', encoding="utf-8"
    )
    result = push(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "excluded  components/pendulo" in result.output
    assert "pendulo" in server.components
    assert component_requests(server, "DELETE") == []


def test_a_dry_run_plans_the_component_and_writes_nothing(course, monkeypatch, server):
    make(course)
    result = push(course, monkeypatch, server, "--dry-run")
    assert result.exit_code == 0, result.output
    assert "planned  component pendulo (7 files)" in result.output
    assert component_requests(server, "PUT") == []


def test_a_component_the_server_changed_is_not_overwritten(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    server.components["pendulo"]["files"] = [
        {"path": "component.json", "hash": "f" * 64}
    ]
    server.components["pendulo"]["updatedAt"] = server.tick()
    (course / "components/pendulo/src/Main.elm").write_text("module Main\n")
    result = push(course, monkeypatch, server)
    assert result.exit_code == 1
    assert "pendulo" in result.output
    assert len(component_requests(server, "PUT")) == 1


def test_a_stale_version_is_reported_as_a_failure(course, monkeypatch, server):
    make(course)
    push(course, monkeypatch, server)
    (course / "components/pendulo/src/Main.elm").write_text("module Main\n")
    original = server.put_component

    def stale(request):
        server.components["pendulo"]["updatedAt"] = server.tick()
        return original(request)

    monkeypatch.setattr(server, "put_component", stale)
    result = push(course, monkeypatch, server)
    assert result.exit_code == 1
    assert "failed: 412" in result.output


#
# codehood component status
#
def status(course, monkeypatch, server, *args):
    component_module = importlib.import_module("codehood.cli.component")
    _install_transport(monkeypatch, server.transport())
    monkeypatch.setattr(
        component_module,
        "get_client",
        lambda base_url=None: push_module.get_client(base_url),
    )
    monkeypatch.chdir(course)
    return runner.invoke(app, ["component", "status", *args])


def test_status_lists_every_component_with_its_build(course, monkeypatch, server):
    make(course, "a")
    make(course, "b")
    push(course, monkeypatch, server)
    server.builds = [build_json("RUNNING")]
    result = status(course, monkeypatch, server)
    assert result.exit_code == 0, result.output
    assert "build a: still running" in result.output
    assert "build b: still running" in result.output


def test_status_of_one_failed_component_shows_the_log_and_exits_1(
    course, monkeypatch, server
):
    make(course)
    push(course, monkeypatch, server)
    server.builds = [build_json("FAILED", log="boom")]
    result = status(course, monkeypatch, server, "pendulo")
    assert result.exit_code == 1
    assert "build pendulo: failed" in result.output
    assert "    boom" in result.output


def test_status_of_an_unknown_component(course, monkeypatch, server):
    result = status(course, monkeypatch, server, "nope")
    assert result.exit_code == 1
    assert "no component nope" in result.output


def test_status_with_no_components(course, monkeypatch, server):
    result = status(course, monkeypatch, server)
    assert result.exit_code == 0
    assert "no components on the server" in result.output
