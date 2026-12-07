"""
Grade the answers to one `code` question with a chalk-grader profile.

The project the profile runs is built from the question: the test sources
become the test files, the reference solution comes from the answer key and
the answer goes to the file the question names.
"""

from __future__ import annotations

import json
import shutil
from hashlib import sha256
from importlib import resources
from pathlib import Path

from chalk_grader import disqualification as dq
from chalk_grader import models
from chalk_grader.graded import DEFAULT_TIMEOUT
from chalk_grader.profile_grader import ProfileGrader, resolve_profile
from chalk_grader.profiles import PrepareError, ReferenceMemoryLimit
from chalk_grader.script_runner import RunError
from chalk_grader.task import Task
from mdq.models import CodeQuestion, RunnerReport

from .examples import ExampleError, answer_module, examples_module, module_name
from .locate import elm_module, prolog_test_heads, prolog_units
from .report import Run, to_report

__all__ = [
    "PROFILE_BY_LANGUAGE",
    "PrepareFailed",
    "QuestionGrader",
    "ReferenceError",
    "question_hash",
    "run_vars",
]

#: The chalk-grader profile of each language a question may declare.
PROFILE_BY_LANGUAGE = {"elm": "elm-test", "prolog": "prolog-plunit"}

MiB = 1024 * 1024

#: Seconds a prolog-plunit run gets beyond the time of its tests: the build
#: check and the listing of the tests.
RUN_MARGIN = 30.0


def run_vars(memory: int | None = None) -> dict[str, str]:
    """
    The profile variables of a job with `memory` bytes: its runs get that
    much memory (the `memory.max` of their cgroup, and node's heap in Elm).

    The budget goes in as the profile's own `vars.memory_mib`, not as
    `limits.memory`: without a delegated cgroup chalk-grader turns
    `limits.memory` into `RLIMIT_AS`, and node does not start with an
    address space below about 1.4 GiB, so every Elm run would fail.
    """
    if not memory:
        return {}
    return {"memory_mib": str(max(1, memory // MiB))}


class ReferenceError(ValueError):
    """
    The question cannot be graded: it has no reference solution, the profile
    cannot run it, or the reference solution fails a test.
    """


class PrepareFailed(RuntimeError):
    """
    The profile could not be prepared on this machine: a package download
    failed, a tool is missing, the tests do not compile, or the system
    killed the run of the reference solution. It may pass on
    the next try, so it is not held against the question.
    """


def question_hash(question: CodeQuestion) -> str:
    """
    A digest of the question document, which changes whenever its tests or
    its answer key do.
    """
    doc = question.model_dump(by_alias=True, exclude_none=True, mode="json")
    return sha256(json.dumps(doc, sort_keys=True).encode()).hexdigest()


class QuestionGrader:
    """
    Grades answers to one question, preparing its project once. `memory`
    is what each run may take (see `run_vars`); without it, the profile's
    default holds (512 MiB in Elm).
    """

    def __init__(
        self,
        question: CodeQuestion,
        workdir: Path,
        *,
        sandbox: str | None = None,
        timeout: float | None = None,
        memory: int | None = None,
    ) -> None:
        self.question = question
        workdir = workdir.absolute()
        self.workdir = workdir
        language = question.language or ""
        profile = PROFILE_BY_LANGUAGE.get(language)
        if profile is None:
            raise ReferenceError(f"no profile for language {language!r}")
        self._answer = _answer_path(language, question.file or "")
        self._template = workdir / "template"
        self._timeout = timeout
        self._grader = ProfileGrader(
            script=None,
            task=Task(question.id or "question", "codehood", root=workdir, template=self._template),
            conf=models.Autograder(
                profile=profile,
                answer=self._answer,
                sandbox=sandbox,
                timeout=timeout,
                vars=run_vars(memory),
            ),
            name=profile,
            profile=resolve_profile(profile),
            solution=_with_header(language, question.file, question.reference_solution),
            cache_dir=workdir.parent / "cache",
        )

    def prepare(self) -> None:
        """
        Write the project, fill the cache of the profile and check that the
        reference solution passes every test.

        Raises:
            ReferenceError: the question cannot be graded.
            PrepareFailed: the profile could not be prepared on this machine.
        """
        if self.question.reference_solution is None:
            raise ReferenceError("the question has no reference solution (answer key)")
        _write_template(self.question, self._template)
        # The run that collects the tests needs the time too: guess their
        # number from the heads in the sources, and fix it once collected.
        self._fit_timeout(_count_prolog_tests(self.question))
        try:
            self._grader.prepare()
        except ReferenceMemoryLimit as e:
            # The reference goes past the memory of a run while its tests
            # are collected: more tries would fail the same way.
            budget = f" ({e.memory // MiB} MiB)" if e.memory else ""
            raise ReferenceError(
                f"the reference solution goes past the memory of a run{budget} while its "
                "tests are collected; give the worker more --memory"
            ) from None
        except (PrepareError, OSError, RuntimeError) as e:
            raise PrepareFailed(f"cannot prepare the profile: {e}") from None
        tests = self._grader.prepare().tests
        if not tests:
            raise ReferenceError("the reference run found no tests")
        self._fit_timeout(len(tests))
        try:
            report = self.grade(self.question.reference_solution)
        except RunError as e:
            raise PrepareFailed(f"cannot run the reference solution: {e}") from None
        failed = [c.id for c in report.cases if c.verdict != "pass"]
        if any(c.verdict == "resource-limit" for c in report.cases):
            raise ReferenceError(
                "the reference solution goes past the memory of a run; "
                "give the worker more --memory"
            )
        if report.status != "completed" or failed:
            detail = report.build or report.message or ", ".join(str(f) for f in failed)
            raise ReferenceError(f"the reference solution does not pass: {report.status} {detail}")

    def _fit_timeout(self, tests: int) -> None:
        """
        Give a prolog-plunit run time for every test to reach its own
        timeout, unless the worker set one. With the default of chalk-grader
        (30 s), a few tests that loop would use up the run, and every test,
        even the ones that pass, would fail with a timeout.
        """
        if self.question.language != "prolog" or self._timeout is not None:
            return
        variables = {**self._grader.spec.vars, **self._grader.conf.vars}
        per_test = float(variables.get("test_timeout", "5"))
        self._grader.conf.timeout = max(DEFAULT_TIMEOUT, tests * (per_test + 1) + RUN_MARGIN)

    def grade(self, answer: str) -> RunnerReport:
        """
        The runner report of an answer.

        Raises:
            RunError: a run failed for a reason that is not the answer's
                fault, such as `RunKilled` when the system's OOM killer
                stopped it twice; the answer is not graded.
            PrepareError, OSError, RuntimeError: the infrastructure failed.
        """
        graded = self._grader(
            "answer", _with_header(self.question.language, self.question.file, answer)
        )
        expected = self._grader.prepare().tests
        crashed = graded.score == dq.Error() and self._reference_passes(answer)
        run = Run(graded=graded, expected=expected, crashed=crashed)
        return to_report(run, self.question, answer)

    def _reference_passes(self, answer: str) -> bool:
        """
        Whether the reference solution still passes every test, which tells
        an answer that broke the test runner from a broken environment.
        """
        reference = self.question.reference_solution
        if reference is None or reference == answer:
            return False
        graded = self._grader(
            "answer", _with_header(self.question.language, self.question.file, reference)
        )
        cases = graded.cases or ()
        return bool(cases) and graded.score == 1 and all(case.passed for case in cases)


def _answer_path(language: str, file: str) -> str:
    if not file:
        raise ReferenceError("the question does not name its file")
    return f"src/{file}" if language == "elm" else file


def _with_header[T: (str, None)](language: str | None, file: str | None, text: T) -> T:
    """
    The Elm source with a `module <File> exposing (..)` header when it has
    none, so an answer may be only the declarations. Other languages and
    sources that declare a module are left alone.
    """
    if language != "elm" or text is None or elm_module(text) is not None:
        return text
    return f"module {answer_module(file or '')} exposing (..)\n\n{text}"  # type: ignore[return-value]


def _count_prolog_tests(question: CodeQuestion) -> int:
    """The `test(` heads of the test sources of a Prolog question."""
    if question.language != "prolog":
        return 0
    return sum(prolog_test_heads(source.text or "") for source in question.tests)


def _write_template(question: CodeQuestion, template: Path) -> None:
    if template.exists():
        shutil.rmtree(template)
    if question.language == "prolog":
        _write_prolog_template(question, template)
    else:
        _write_elm_template(question, template)


def _write_prolog_template(question: CodeQuestion, template: Path) -> None:
    """
    The test sources, one after the other, in the `tests.pl` the
    prolog-plunit profile runs. A test is found by its unit, so no two
    sources may open the same unit.
    """
    seen: set[str] = set()
    texts: list[str] = []
    for index, source in enumerate(question.tests):
        text = source.text or ""
        units = prolog_units(text)
        if not units:
            raise ReferenceError(f"test source {index}: no plunit unit (:- begin_tests(Unit).)")
        for unit in units:
            if unit in seen:
                raise ReferenceError(f"test source {index}: unit {unit} is opened twice")
            seen.add(unit)
        texts.append(text if text.endswith("\n") else text + "\n")
    template.mkdir(parents=True)
    (template / "tests.pl").write_text("\n".join(texts))


def _write_elm_template(question: CodeQuestion, template: Path) -> None:
    (template / "tests").mkdir(parents=True)
    elm_json = resources.files("chalk_worker").joinpath("resources/elm.json").read_text()
    (template / "elm.json").write_text(elm_json)
    answer = answer_module(question.file or "")
    declared = [elm_module(source.text or "") for source in question.tests]
    names: set[str] = set()
    for index, source in enumerate(question.tests):
        text = source.text or ""
        module = declared[index]
        if module is None:
            if source.origin is not None:
                raise ReferenceError(f"test source {index}: the linked file has no module header")
            if source.format != "elm":
                raise ReferenceError(
                    f"test source {index}: a {source.format!r} source needs a module header"
                )
            module = module_name(index)
            if module == answer or module in declared:
                raise ReferenceError(f"test source {index}: module {module} collides with another")
            try:
                text = examples_module(text, index, question.file or "") or ""
            except ExampleError as e:
                raise ReferenceError(f"test source {index}: {e}") from None
        if module in names:
            raise ReferenceError(f"two test sources declare module {module}")
        names.add(module)
        path = template / "tests" / (module.replace(".", "/") + ".elm")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
