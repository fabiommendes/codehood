from conftest import PROLOG_TESTS

from chalk_worker.locate import locate_prolog, prolog_units


def test_units_in_order() -> None:
    assert prolog_units(PROLOG_TESTS) == ["exemplos", "soma"]
    assert prolog_units(":- begin_tests('com espaço').\n") == ["com espaço"]


def test_case_by_unit_and_name() -> None:
    assert locate_prolog([PROLOG_TESTS], "exemplos", "vazia") == (0, 3)
    assert locate_prolog([PROLOG_TESTS], "soma", "longa") == (0, 9)


def test_same_name_in_two_units() -> None:
    assert locate_prolog([PROLOG_TESTS], "soma", "vazia") == (0, 11)


def test_unknown_unit_or_name() -> None:
    assert locate_prolog([PROLOG_TESTS], "outra", "vazia") is None
    assert locate_prolog([PROLOG_TESTS], "soma", "nope") is None


def test_second_source() -> None:
    other = ":- begin_tests(extra).\ntest(x) :- true.\n:- end_tests(extra).\n"
    assert locate_prolog([PROLOG_TESTS, other], "extra", "x") == (1, 2)


def test_quoted_and_compound_names() -> None:
    src = (
        ":- begin_tests('minha unidade').\n"
        "test('com, vírgula') :- true.\n"
        "test(par(1, [a, b]), [true]) :- true.\n"
        "test(  'it''s') :- true.\n"
        ":- end_tests('minha unidade').\n"
    )
    assert locate_prolog([src], "minha unidade", "com, vírgula") == (0, 2)
    assert locate_prolog([src], "minha unidade", "par(1,[a,b])") == (0, 3)
    assert locate_prolog([src], "minha unidade", "it's") == (0, 4)


def test_test_outside_a_unit_is_ignored() -> None:
    src = "test(solto) :- true.\n:- begin_tests(u).\n:- end_tests(u).\n"
    assert locate_prolog([src], "u", "solto") is None
