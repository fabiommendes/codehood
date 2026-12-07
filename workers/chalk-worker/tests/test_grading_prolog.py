"""
Grading with the real prolog-plunit profile.
"""

import pytest
from conftest import PROLOG_SOLUTION, PROLOG_TESTS, needs_swipl, prolog_question_doc
from mdq.models import CodeQuestion

from chalk_worker.grading import QuestionGrader, ReferenceError

pytestmark = needs_swipl

#: Ends the recursion at one element, so a wrong empty list breaks nothing else.
SINGLE = "soma([X], X) :- !.\nsoma([X|Xs], S) :- soma(Xs, S0), S is S0 + X.\n"
#: Wrong on the empty list only.
EMPTY_WRONG = "soma([], 1).\n" + SINGLE
#: Loops on the empty list; every other test still runs.
EMPTY_LOOPS = "soma([], _) :- repeat, fail.\n" + SINGLE
BROKEN = "soma([], 0.\n"


def grader_for(tmp_path, **overrides) -> QuestionGrader:
    q = CodeQuestion.model_validate(prolog_question_doc(**overrides))
    return QuestionGrader(q, tmp_path / "work", sandbox="none", timeout=None)


@pytest.fixture(scope="module")
def grader(tmp_path_factory) -> QuestionGrader:
    g = grader_for(tmp_path_factory.mktemp("prolog"))
    g.prepare()
    return g


def verdicts(report) -> dict[str, tuple[int, str]]:
    return {c.id: (c.line, c.verdict) for c in report.cases}


def test_reference_passes_everything(grader) -> None:
    report = grader.grade(PROLOG_SOLUTION)
    assert report.status == "completed"
    assert verdicts(report) == {
        "exemplos:vazia": (3, "pass"),
        "exemplos:um": (4, "pass"),
        "soma:longa": (9, "pass"),
        "soma:vazia": (11, "pass"),
    }


def test_wrong_case_fails_alone(grader) -> None:
    v = verdicts(grader.grade(EMPTY_WRONG))
    assert v["exemplos:vazia"][1] == v["soma:vazia"][1] == "fail"
    assert v["exemplos:um"][1] == v["soma:longa"][1] == "pass"


def test_build_error(grader) -> None:
    report = grader.grade(BROKEN)
    assert report.status == "build-error"
    assert report.build


def test_a_loop_fails_only_its_tests(grader) -> None:
    v = verdicts(grader.grade(EMPTY_LOOPS))
    assert v["exemplos:vazia"][1] == v["soma:vazia"][1] == "fail"
    assert v["exemplos:um"][1] == v["soma:longa"][1] == "pass"


def test_run_timeout_covers_every_test(grader) -> None:
    # 4 tests of 5 s each, 1 s of start each, and the margin of the run.
    assert grader._grader.conf.timeout == 4 * (5 + 1) + 30


def test_explicit_timeout_is_kept(tmp_path) -> None:
    q = CodeQuestion.model_validate(prolog_question_doc())
    g = QuestionGrader(q, tmp_path / "work", sandbox="none", timeout=12)
    g.prepare()
    assert g._grader.conf.timeout == 12


#: More looping tests than the default run (30 s) has time for.
MANY_LOOPS = (
    ":- begin_tests(lacos).\n"
    + "".join(f"test(l{i}, [true(S == 0)]) :- soma([], S).\n" for i in range(7))
    + "% mdq: [+1] Soma um elemento\n"
    + "test(um, [true(S == 7)]) :- soma([7], S).\n"
    + ":- end_tests(lacos).\n"
)


def test_many_loops_do_not_time_out_the_run(tmp_path) -> None:
    tests = [{"format": "prolog", "text": MANY_LOOPS}]
    g = grader_for(tmp_path, tests=tests)
    g.prepare()
    v = verdicts(g.grade(EMPTY_LOOPS))
    assert v["lacos:um"] == (10, "pass")
    assert {v[f"lacos:l{i}"][1] for i in range(7)} == {"fail"}


def test_unit_opened_by_two_sources(tmp_path) -> None:
    tests = [{"format": "prolog", "text": PROLOG_TESTS}] * 2
    with pytest.raises(ReferenceError, match="opened twice"):
        grader_for(tmp_path, tests=tests).prepare()


def test_source_without_units(tmp_path) -> None:
    tests = [{"format": "prolog", "text": "test(x) :- true.\n"}]
    with pytest.raises(ReferenceError, match="no plunit unit"):
        grader_for(tmp_path, tests=tests).prepare()
