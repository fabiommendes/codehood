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

__all__ = ["elm_module", "locate_elm", "locate_prolog", "prolog_test_heads", "prolog_units"]

_MODULE = re.compile(r"^(?:port\s+|effect\s+)?module\s+([A-Z][\w.]*)", re.MULTILINE)
_STRING = r'"((?:[^"\\\n]|\\.)*)"'
_CASE = re.compile(r"\b(?:test|todo|fuzz\d?|fuzzWith)\b[^\"\n]*?" + _STRING)
_DESCRIBE = re.compile(r"\bdescribe\s+" + _STRING)
_ESCAPES = {"n": "\n", "t": "\t", "r": "\r"}
_ATOM = r"('(?:[^'\\\n]|\\.|'')*'|[a-z]\w*)"
_BEGIN_TESTS = re.compile(r":-\s*begin_tests\(\s*" + _ATOM)
_END_TESTS = re.compile(r":-\s*end_tests\(")
_TEST_HEAD = re.compile(r"test\(\s*")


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
    return [_unquote(m[1]) for _, clause in _clauses(text) if (m := _BEGIN_TESTS.match(clause))]


def prolog_test_heads(text: str) -> int:
    """The number of clauses of the Prolog source whose head is `test(...)`."""
    return sum(1 for _, clause in _clauses(text) if _TEST_HEAD.match(clause))


def locate_prolog(sources: Sequence[str], classname: str, name: str) -> tuple[int, int] | None:
    """
    The (source index, line) of a plunit test from its JUnit `classname` (the
    unit) and `name` (the test), or None when it is not found.

    The line is the one where the clause `test(Name...` starts inside the
    unit, so the test falls in the region of the `mdq:` annotation above it.
    A `test(` that does not start a clause (a call in a body, text in a
    comment or in quotes) does not count.
    """
    for index, text in enumerate(sources):
        unit: str | None = None
        for line, clause in _clauses(text):
            if begin := _BEGIN_TESTS.match(clause):
                unit = _unquote(begin[1])
            elif _END_TESTS.match(clause):
                unit = None
            elif unit == classname and _test_name(clause) == name:
                return index, line
    return None


#: Characters of Prolog symbol atoms: a `.` after one of them does not end a clause.
_SYMBOL_CHARS = frozenset("#$&*+-./:<=>?@^~\\")


def _clauses(text: str) -> list[tuple[int, str]]:
    """
    The clauses of a Prolog source as (line where it starts, text), with its
    comments blanked. A clause ends with a `.` followed by a space, a `%` or
    the end of the source; the `.` of a symbol atom such as `=..`, or one in
    quotes or in a comment, does not end one.
    """
    code = list(text)
    starts: list[int] = []
    at_start = True
    i, n = 0, len(text)
    while i < n:
        char = text[i]
        follow = text[i + 1] if i + 1 < n else ""
        if char == "%":
            stop = text.find("\n", i)
            stop = n if stop < 0 else stop
        elif char == "/" and follow == "*":
            stop = text.find("*/", i + 2)
            stop = n if stop < 0 else stop + 2
        else:
            stop = None
        if stop is not None:
            for j in range(i, stop):
                if text[j] != "\n":
                    code[j] = " "
            i = stop
            continue
        if char.isspace():
            i += 1
            continue
        if at_start:
            starts.append(i)
            at_start = False
        if char.isdigit() and not _word_before(text, i):
            i = _skip_number(text, i)
        elif char in "'\"`":
            i = _skip_quoted(text, i)
        else:
            if char == "." and (not follow or follow.isspace() or follow == "%"):
                at_start = i == 0 or text[i - 1] not in _SYMBOL_CHARS
            i += 1
    blanked = "".join(code)
    ends = [*starts[1:], n]
    return [
        (text.count("\n", 0, start) + 1, blanked[start:end])
        for start, end in zip(starts, ends, strict=True)
    ]


def _word_before(text: str, i: int) -> bool:
    return i > 0 and (text[i - 1].isalnum() or text[i - 1] == "_")


def _skip_number(text: str, i: int) -> int:
    """
    The index after the integer that starts at `i`, with the `'` forms read
    as numbers, not quotes: a character code (`0'a`, `0'\\n`, `0'''`) or a
    number in a base (`16'FF`). Fractions and exponents need no care: their
    `.` is followed by a digit.
    """
    start = i
    while i < len(text) and (text[i].isdigit() or text[i] == "_"):
        i += 1
    if not text.startswith("'", i):
        return i
    if text[start:i] == "0":
        i += 1
        if text.startswith("\\", i) or text.startswith("''", i):
            return i + 2
        return i + 1
    i += 1
    while i < len(text) and text[i].isalnum():
        i += 1
    return i


def _skip_quoted(text: str, i: int) -> int:
    """The index after the quoted item that starts at `i`, or the end of the text."""
    quote = text[i]
    i += 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
        elif text[i] == quote:
            if text.startswith(quote, i + 1):
                i += 2
            else:
                return i + 1
        else:
            i += 1
    return len(text)


def _test_name(head: str) -> str | None:
    """
    The name of the test whose head starts the text, as plunit prints it with
    `~w`, or None. The name ends at the first `,` or `)` outside brackets and
    quotes.
    """
    match = _TEST_HEAD.match(head)
    if match is None:
        return None
    rest = head[match.end() :]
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
            if name.startswith(("'", '"')):
                return _unquote(name)
            # `~w` writes a compound with no spaces between its arguments.
            return re.sub(r"\s+", "", name)
    return None


def _unquote(atom: str) -> str:
    """A Prolog atom as `~w` prints it: without its quotes and escapes."""
    if len(atom) >= 2 and atom[0] == atom[-1] and atom[0] in "'\"":
        quote = atom[0]
        return _unescape(atom[1:-1].replace(quote * 2, quote))
    return atom


def _unescape(text: str) -> str:
    return re.sub(r"\\(.)", lambda m: _ESCAPES.get(m[1], m[1]), text)
