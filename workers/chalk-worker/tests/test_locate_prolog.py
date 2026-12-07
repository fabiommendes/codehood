from conftest import PROLOG_TESTS

from chalk_worker.locate import locate_prolog, prolog_test_heads, prolog_units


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


def test_indented_head() -> None:
    src = ":- begin_tests(u).\n  test(indentado) :- true.\n:- end_tests(u).\n"
    assert locate_prolog([src], "u", "indentado") == (0, 2)


def test_name_on_the_next_line() -> None:
    src = ":- begin_tests(u).\ntest(\n    quebrado, [true]) :- true.\n:- end_tests(u).\n"
    assert locate_prolog([src], "u", "quebrado") == (0, 2)


def test_string_name() -> None:
    src = ':- begin_tests(u).\ntest("str") :- true.\n:- end_tests(u).\n'
    assert locate_prolog([src], "u", "str") == (0, 2)


def test_heads_in_block_comments_are_ignored() -> None:
    src = (
        ":- begin_tests(u).\n"
        "/*\n"
        "test(x) :- fail.\n"
        "*/\n"
        "% mdq: [+1] x\n"
        "test(x) :- true.\n"
        ":- end_tests(u).\n"
    )
    assert locate_prolog([src], "u", "x") == (0, 6)
    assert prolog_test_heads(src) == 1


def test_block_comment_start_inside_line_comments_and_quotes() -> None:
    src = (
        "% testes de src/*.pl\n"
        ":- begin_tests(u).\n"
        "% mdq: [+1] aceita caminhos como src/*.pl\n"
        "test(a) :- true.\n"
        "test(glob, [true(X == 'src/*.pl')]) :- X = 'src/*.pl'.\n"
        "test(c) :- atom_codes(A, [0'/, 0'*]), A == '/*'.\n"
        "test(d) :- true.\n"
        ":- end_tests(u).\n"
        ":- begin_tests(v).\n"
        "test(b) :- true.\n"
        ":- end_tests(v).\n"
    )
    assert prolog_units(src) == ["u", "v"]
    assert prolog_test_heads(src) == 5
    assert locate_prolog([src], "u", "a") == (0, 4)
    assert locate_prolog([src], "u", "c") == (0, 6)
    assert locate_prolog([src], "u", "d") == (0, 7)
    assert locate_prolog([src], "v", "b") == (0, 10)


def test_numbers_in_a_base_do_not_open_quotes() -> None:
    src = (
        ":- begin_tests(a).\n"
        "test(w) :- X = 16'FF, X == 255, 2'101 =:= 5.\n"
        "test(after) :- 0''' =:= 39.\n"
        ":- end_tests(a).\n"
        ":- begin_tests(b).\n"
        "test(q) :- atom('q').\n"
        ":- end_tests(b).\n"
    )
    assert prolog_units(src) == ["a", "b"]
    assert locate_prolog([src], "a", "after") == (0, 3)
    assert locate_prolog([src], "b", "q") == (0, 6)


def test_a_call_to_test_in_a_body_is_not_a_head() -> None:
    src = (
        ":- begin_tests(u).\n"
        "test(d) :-\n"
        "    test(e).\n"
        "% mdq: [+1] e\n"
        "test(e) :- X =.. [f, a], X == f(a).\n"
        "test(f) :- true.\n"
        ":- end_tests(u).\n"
    )
    assert locate_prolog([src], "u", "e") == (0, 5)
    assert locate_prolog([src], "u", "f") == (0, 6)
    assert prolog_test_heads(src) == 3


def test_test_outside_a_unit_is_ignored() -> None:
    src = "test(solto) :- true.\n:- begin_tests(u).\n:- end_tests(u).\n"
    assert locate_prolog([src], "u", "solto") is None
