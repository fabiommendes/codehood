"""
Find where a test case is defined in the test sources of a question.

A runner report names a case by the index of its test source and the line
of its definition, which decide the rubric item that owns it. The test
tools report names, so each format needs a locator.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

from .examples import locate_example, module_name

__all__ = ["elm_module", "locate_elm", "locate_prolog", "prolog_units"]

_MODULE = re.compile(r"^(?:port\s+|effect\s+)?module\s+([A-Z][\w.]*)", re.MULTILINE)
_STRING = r'"((?:[^"\\\n]|\\.)*)"'
_CASE = re.compile(r"\b(?:test|todo|fuzz\d?|fuzzWith)\b[^\"\n]*?" + _STRING)
_DESCRIBE = re.compile(r"\bdescribe\s+" + _STRING)
_ESCAPES = {"n": "\n", "t": "\t", "r": "\r"}
_ATOM = r"('(?:[^'\\\n]|\\.|'')*'|[a-z]\w*)"
_BEGIN_TESTS = re.compile(r"^\s*:-\s*begin_tests\(\s*" + _ATOM)
_END_TESTS = re.compile(r"^\s*:-\s*end_tests\(")
_TEST_HEAD = re.compile(r"^test\(\s*")


def elm_module(text: str) -> str | None:
    """
    The name of the module the Elm source declares, or None without a header.
    """
    match = _MODULE.search(text)
    return match[1] if match else None


def locate_elm(sources: Sequence[str], classname: str, name: str) -> tuple[int, int] | None:
    """
    The (source index, line) of an elm-test case from its JUnit `classname`
    (`<Module> <describe>...`) and `name`, or None when it is not found.

    Two cases with the same name are told apart by the innermost `describe`
    before each, which must end the classname.
    """
    module, _, path = classname.partition(" ")
    for index, text in enumerate(sources):
        if elm_module(text) is None and module == module_name(index):
            line = locate_example(text, name)
            return None if line is None else (index, line)
        if elm_module(text) != module:
            continue
        lines = text.splitlines()
        found: list[tuple[int, str | None]] = []
        describe: str | None = None
        for number, line in enumerate(lines, start=1):
            for match in _DESCRIBE.finditer(line):
                describe = _unescape(match[1])
            for match in _CASE.finditer(line):
                if _unescape(match[1]) == name:
                    found.append((number, describe))
        if not found:
            return None
        if len(found) > 1:
            for number, inner in found:
                if inner is not None and (path == inner or path.endswith(f" {inner}")):
                    return index, number
        return index, found[0][0]
    return None


def prolog_units(text: str) -> list[str]:
    """
    The plunit units the Prolog source opens with `:- begin_tests(Unit)`, in
    order.
    """
    return [_unquote(m[1]) for line in text.splitlines() if (m := _BEGIN_TESTS.match(line))]


def locate_prolog(sources: Sequence[str], classname: str, name: str) -> tuple[int, int] | None:
    """
    The (source index, line) of a plunit test from its JUnit `classname` (the
    unit) and `name` (the test), or None when it is not found.

    The line is the one that starts with the head `test(Name` inside the
    unit, so the test falls in the region of the `mdq:` annotation above it.
    """
    for index, text in enumerate(sources):
        unit: str | None = None
        for number, line in enumerate(text.splitlines(), start=1):
            if begin := _BEGIN_TESTS.match(line):
                unit = _unquote(begin[1])
            elif _END_TESTS.match(line):
                unit = None
            elif unit == classname and _test_name(line) == name:
                return index, number
    return None


def _test_name(line: str) -> str | None:
    """
    The name of the test whose head starts the line, as plunit prints it with
    `~w`, or None. The name ends at the first `,` or `)` outside brackets and
    quotes.
    """
    head = _TEST_HEAD.match(line)
    if head is None:
        return None
    rest = line[head.end() :]
    depth = 0
    quote: str | None = None
    escaped = False
    for i, char in enumerate(rest):
        if escaped:
            escaped = False
        elif quote:
            if char == "\\":
                escaped = True
            elif char == quote:
                quote = None
        elif char in "'\"":
            quote = char
        elif char in "([{":
            depth += 1
        elif char in ")]}" and depth:
            depth -= 1
        elif char in ",)" and not depth:
            name = rest[:i].strip()
            # `~w` writes a compound with no spaces between its arguments.
            return _unquote(name) if name.startswith("'") else re.sub(r"\s+", "", name)
    return None


def _unquote(atom: str) -> str:
    """A Prolog atom as `~w` prints it: without its quotes and escapes."""
    if len(atom) >= 2 and atom[0] == atom[-1] == "'":
        return _unescape(atom[1:-1].replace("''", "'"))
    return atom


def _unescape(text: str) -> str:
    return re.sub(r"\\(.)", lambda m: _ESCAPES.get(m[1], m[1]), text)
