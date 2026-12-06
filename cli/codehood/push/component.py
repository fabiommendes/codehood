"""
The pure core that turns folders under `components/` into `ComponentFile`s.

A component is a folder, `components/<folder>/`: the manifest `component.json`,
the lock `component.lock.json` that `codehood-components check` writes, the
Elm sources under `src/`, the stylesheet and the assets the manifest declares.
Only those are sent. The server compiles them; what a local build leaves in
the folder (`dist/`, `.out/`, `elm-stuff/`) never travels, and neither does
JavaScript or HTML.

Nothing here touches the network; `plan.py` diffs the result against the
server's state. A folder that cannot be read yields an `InvalidComponent`
instead of raising, so one bad component fails alone and the others still push.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from glob import glob
from pathlib import Path

from pydantic import JsonValue

from ..globs import is_excluded
from ..repo.file_tracker import DEFAULT_EXCLUDE
from .exclude import ExcludedFile
from .resource import REF_PREFIX
from .wire import Payload, component_payload

__all__ = [
    "COMPONENTS_DIR",
    "COMPONENT_LOCK",
    "COMPONENT_MANIFEST",
    "ComponentFile",
    "ComponentScan",
    "InvalidComponent",
    "SourceEntry",
    "component_rev",
    "scan_components",
]

#: The folder that holds one subfolder per component.
COMPONENTS_DIR = "components"

#: The manifest at the root of a component.
COMPONENT_MANIFEST = "component.json"

#: The resolved packages `codehood-components check` writes beside the manifest.
COMPONENT_LOCK = "component.lock.json"

#: Folders of a component that a local build or tool leaves behind: never sent.
_BUILD_DIRS = frozenset({"dist", ".out", "elm-stuff", "node_modules", ".codehood"})

#: Suffixes of files that run in a page: the server builds its own JavaScript.
_REFUSED_SUFFIXES = (".js", ".mjs", ".html")

#: The logical name of a component, as the server accepts it.
_NAME = re.compile(r"^[a-z][a-z0-9_-]{0,63}$")

#: One segment of a path the server accepts in a component's source.
_SEGMENT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]*$")

#: Limits the server enforces on a component's source.
MAX_PATH_DEPTH = 8
MAX_PATH_LENGTH = 200
MAX_FILES = 500
MAX_SOURCE_BYTES = 20 * 1024 * 1024


@dataclass(frozen=True)
class SourceEntry:
    """
    One file of a component's source: its path inside the component, the
    sha-256 of its bytes and where they are read from.
    """

    path: str
    sha256: str
    source: Path


@dataclass(frozen=True)
class ComponentFile:
    """
    One component folder, read and validated.

    `slug` is the manifest's `name`, which is the component's name on the
    server; `path` is the folder. `files` are sorted by path.
    """

    slug: str
    path: Path
    files: tuple[SourceEntry, ...]

    @property
    def payload(self) -> Payload:
        """
        The body of the component's `PUT`, without its `rev`.
        """
        return component_payload(self)

    @property
    def rev(self) -> str:
        """
        The `rev` of the component's payload.
        """
        return component_rev(self.payload)

    @property
    def blobs(self) -> Mapping[str, Path]:
        """
        Sha-256 -> the file its bytes are read from.
        """
        return {entry.sha256: entry.source for entry in self.files}


@dataclass(frozen=True)
class InvalidComponent:
    """
    A folder under `components/` that cannot be pushed, kept so the push fails
    and leaves what the server holds under its slug alone.

    `reason` says what is wrong and, when there is one, the way out.
    """

    slug: str
    path: Path
    reason: str


@dataclass(frozen=True)
class ComponentScan:
    """
    What `scan_components` found: the folders, the ones an exclude pattern
    removed, and warnings about what it left alone.
    """

    items: tuple[ComponentFile | InvalidComponent, ...] = ()
    excluded: tuple[ExcludedFile, ...] = ()
    warnings: tuple[str, ...] = ()


def scan_components(root: Path, exclude: Sequence[str] = ()) -> ComponentScan:
    """
    Read every folder of `components/`, sorted by folder name.

    A folder whose name starts with `_` or `.` is not read, and neither is a
    file. `exclude` are the `[push] exclude` patterns, relative to `root`: a
    file they match is not sent, and a folder (or its manifest) they match
    leaves the component out whole, which protects what the server holds.
    The name of a component is the manifest's `name`; a folder called
    otherwise earns a warning.
    """
    base = root / COMPONENTS_DIR
    if not base.is_dir():
        return ComponentScan()
    patterns = (*DEFAULT_EXCLUDE, *exclude)
    items: list[ComponentFile | InvalidComponent] = []
    excluded: list[ExcludedFile] = []
    warnings: list[str] = []
    owners: dict[str, str] = {}
    for folder in sorted(base.iterdir(), key=lambda entry: entry.name):
        if folder.name.startswith(("_", ".")) or not folder.is_dir():
            continue
        rel = f"{COMPONENTS_DIR}/{folder.name}"
        manifest = _manifest(folder)
        slug = _name_of(manifest) or folder.name
        if is_excluded(rel, patterns) or is_excluded(
            f"{rel}/{COMPONENT_MANIFEST}", patterns
        ):
            excluded.append(ExcludedFile("component", slug, rel))
            continue
        item = _read(folder, rel, manifest, patterns)
        if item.slug in owners:
            item = InvalidComponent(
                item.slug,
                folder,
                f"name {item.slug!r} is already the name of {owners[item.slug]}: "
                "each component needs its own `name` in component.json",
            )
        else:
            owners[item.slug] = rel
        if isinstance(item, ComponentFile) and item.slug != folder.name:
            warnings.append(
                f"{rel}: the folder is called {folder.name!r} but the component "
                f"is named {item.slug!r}; the server uses the name"
            )
        items.append(item)
    return ComponentScan(tuple(items), tuple(excluded), tuple(warnings))


def component_rev(payload: Mapping[str, JsonValue]) -> str:
    """
    Digest a component payload into the `rev` the server stores, the way
    `resource.content_ref` digests a resource.
    """
    canonical = json.dumps(
        {"v": REF_PREFIX, **payload},
        separators=(",", ":"),
        sort_keys=True,
        ensure_ascii=False,
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return f"{REF_PREFIX}:{digest}"


#
# Utilities
#
def _manifest(folder: Path) -> object:
    """
    The parsed `component.json` of `folder`, `None` when it is missing or not JSON.
    """
    try:
        return json.loads((folder / COMPONENT_MANIFEST).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError):
        return None


def _name_of(manifest: object) -> str | None:
    """
    The valid `name` of a parsed manifest, if it has one.
    """
    if isinstance(manifest, dict):
        name = manifest.get("name")
        if isinstance(name, str) and _NAME.match(name):
            return name
    return None


def _read(
    folder: Path, rel: str, manifest: object, patterns: Sequence[str]
) -> ComponentFile | InvalidComponent:
    """
    Read one folder into a `ComponentFile`, or say what is wrong with it.
    """
    slug = _name_of(manifest) or folder.name

    def refuse(reason: str) -> InvalidComponent:
        return InvalidComponent(slug, folder, f"{rel}: {reason}")

    if not (folder / COMPONENT_MANIFEST).is_file():
        return refuse(f"no {COMPONENT_MANIFEST}: it is the manifest of the component")
    if not isinstance(manifest, dict):
        return refuse(f"{COMPONENT_MANIFEST} is not a JSON object")
    if _name_of(manifest) is None:
        return refuse(
            f'{COMPONENT_MANIFEST}: "name" must match [a-z][a-z0-9_-]{{0,63}}'
        )
    try:
        main = _declared(manifest, "main")
        css = _declared(manifest, "css", required=False)
    except ValueError as exc:
        return refuse(str(exc))
    assets = manifest.get("assets", [])
    if not isinstance(assets, list) or not all(isinstance(a, str) for a in assets):
        return refuse(f'{COMPONENT_MANIFEST}: "assets" must be a list of paths')
    if not (folder / COMPONENT_LOCK).is_file():
        return refuse(
            f"{COMPONENT_LOCK} is missing: run `codehood-components check {rel}` "
            "to write it, then push again. The server builds with it, so the "
            "build is the one you checked"
        )

    chosen: dict[str, Path] = {}
    errors: list[str] = []
    for name in (COMPONENT_MANIFEST, COMPONENT_LOCK):
        chosen[name] = folder / name
    for declared in (main, css):
        if declared is not None:
            chosen[declared] = folder / declared
    for found in _elm_files(folder / "src", folder):
        chosen[found] = folder / found
    for pattern in assets:
        matches = _expand(folder, pattern)
        if not matches:
            errors.append(f'assets: "{pattern}" matches no file')
        for match in matches:
            chosen[match] = folder / match

    files: list[SourceEntry] = []
    total = 0
    for name, source in sorted(chosen.items()):
        if is_excluded(f"{rel}/{name}", patterns):
            continue
        problem = _problem(name, source, folder)
        if problem is not None:
            errors.append(problem)
            continue
        data = source.read_bytes()
        total += len(data)
        files.append(SourceEntry(name, hashlib.sha256(data).hexdigest(), source))
    if len(files) > MAX_FILES:
        errors.append(
            f"{len(files)} files are more than the {MAX_FILES} a component may have"
        )
    if total > MAX_SOURCE_BYTES:
        errors.append(
            f"the source adds up to {total} bytes, over the "
            f"{MAX_SOURCE_BYTES // (1024 * 1024)} MB a component may have"
        )
    if errors:
        return refuse("; ".join(errors))
    return ComponentFile(slug, folder, tuple(files))


def _declared(
    manifest: dict[str, object], key: str, *, required: bool = True
) -> str | None:
    """
    A path the manifest declares.

    Raises:
        ValueError: The key is not a path, or is missing and required.
    """
    value = manifest.get(key)
    if value is None and not required:
        return None
    if not isinstance(value, str) or not value:
        raise ValueError(f'{COMPONENT_MANIFEST}: "{key}" must be a path')
    return value


def _elm_files(source: Path, folder: Path) -> Iterator[str]:
    """
    The `.elm` files under `source`, relative to `folder`, skipping hidden and
    build folders.
    """
    if not source.is_dir():
        return
    for entry in sorted(source.rglob("*.elm")):
        parts = entry.relative_to(source).parts
        if any(part.startswith(".") or part in _BUILD_DIRS for part in parts[:-1]):
            continue
        yield entry.relative_to(folder).as_posix()


def _expand(folder: Path, pattern: str) -> list[str]:
    """
    The files an `assets` pattern selects, relative to `folder`, skipping the
    folders a build leaves behind.
    """
    found = glob(pattern, root_dir=folder, recursive=True)
    return sorted(
        path
        for path in (Path(found_path).as_posix() for found_path in found)
        if (folder / path).is_file()
        and not any(part in _BUILD_DIRS for part in path.split("/"))
    )


def _problem(name: str, source: Path, folder: Path) -> str | None:
    """
    Why a file cannot be sent as `name`, or `None` when it can.
    """
    segments = name.split("/")
    if (
        len(segments) > MAX_PATH_DEPTH
        or len(name) > MAX_PATH_LENGTH
        or not all(_SEGMENT.match(segment) for segment in segments)
    ):
        return (
            f"{name}: the server takes up to {MAX_PATH_DEPTH} segments of "
            "[A-Za-z0-9_][A-Za-z0-9._-]* between single slashes"
        )
    if name.lower().endswith(_REFUSED_SUFFIXES):
        return (
            f"{name}: JavaScript and HTML are never sent, the server builds the "
            "component's own"
        )
    if not source.is_file():
        return f"{name}: not found"
    if not source.resolve().is_relative_to(folder.resolve()):
        return f"{name}: resolves outside the component folder"
    return None
