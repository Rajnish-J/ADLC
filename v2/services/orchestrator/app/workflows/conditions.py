"""The expressions of a workflow: the predicate of a condition, and a set-variable value that starts with `=`.

    Local.Kind = "bug" And Not(Local.GateResult.pass)

- Comparisons: = <> < <= > >=. Logic: And, Or, Not(...) and parentheses. And binds tighter than Or.
- Values: "text" or 'text' (a doubled quote stands for one), numbers, true, false and variables.
- `Local.GateResult.pass` is the field `pass` of the variable `Local.GateResult`. What is not set is blank.
- A leading `=` is optional in a predicate. Keywords may have any case; names and text must match exactly.

There is no arithmetic and there are no other functions. Text is never run as code.
"""

import re
from collections.abc import Callable, Mapping
from typing import Any

Variables = Mapping[str, Any]
Expression = Callable[[Variables], Any]

NAME = r"[A-Za-z_][\w-]*(?:\.[\w-]+)*"
TOKEN = re.compile(
    rf"""\s*(?:(?P<text>"(?:[^"]|"")*"|'(?:[^']|'')*')|(?P<number>-?\d+(?:\.\d+)?(?![\w.]))"""
    rf"""|(?P<name>{NAME})|(?P<symbol><>|<=|>=|[=<>()]))""",
    re.ASCII,
)
NUMBER = re.compile(r"-?\d+(\.\d+)?", re.ASCII)
KEYWORDS = ("and", "or", "not", "true", "false")
COMPARISONS = ("=", "<>", "<", "<=", ">", ">=")
MAX_DEPTH = 50


class ExpressionError(ValueError):
    """The expression cannot be read. The message is for the author of the workflow."""


def is_variable_name(name: str) -> bool:
    """Whether an expression can refer to a variable with this name."""
    return re.fullmatch(NAME, name, re.ASCII) is not None and name.lower() not in KEYWORDS


def lookup(variables: Variables, name: str) -> Any:
    """The variable, or a field of one. None when it is not set."""
    if name in variables:
        return variables[name]
    owner, _, field = name.rpartition(".")
    if not owner:
        return None
    value = lookup(variables, owner)
    return value.get(field) if isinstance(value, Mapping) else None


def is_true(value: Any) -> bool:
    """Blank, false, 0 and the text "false" do not hold. An agent's output is text, hence the last one."""
    if isinstance(value, str):
        return value.strip().lower() not in ("", "false")
    return bool(value)


def _alike(left: Any, right: Any) -> tuple[Any, Any]:
    """Reads text as a number or as true or false when it is compared with one."""

    def like(value: Any, other: Any) -> Any:
        if not isinstance(value, str):
            return value
        text = value.strip()
        if isinstance(other, bool):
            return {"true": True, "false": False}.get(text.lower(), value)
        if isinstance(other, int | float) and NUMBER.fullmatch(text):
            return float(text)
        return value

    return like(left, right), like(right, left)


def _equal(left: Any, right: Any) -> bool:
    if left is None or right is None:
        return left in (None, "") and right in (None, "")
    left, right = _alike(left, right)
    # In Python, True == 1.
    return isinstance(left, bool) == isinstance(right, bool) and bool(left == right)


def _compare(operator: str, left: Any, right: Any) -> bool:
    if operator == "=":
        return _equal(left, right)
    if operator == "<>":
        return not _equal(left, right)
    left, right = _alike(left, right)
    numbers = all(isinstance(value, int | float) and not isinstance(value, bool) for value in (left, right))
    if not numbers and not (isinstance(left, str) and isinstance(right, str)):
        return False  # No order, for example between text and a number.
    if operator in ("<", "<="):
        return bool(left < right or (operator == "<=" and left == right))
    return bool(left > right or (operator == ">=" and left == right))


class _Parser:
    def __init__(self, source: str) -> None:
        self._tokens: list[tuple[str, str]] = []
        self._next = 0
        self._depth = 0
        position, end = 0, len(source.rstrip())
        while position < end:
            match = TOKEN.match(source, position)
            if match is None:
                raise ExpressionError(f'cannot read "{source[position:end].strip()[:40]}"')
            self._tokens.append((match.lastgroup or "", match.group(match.lastgroup or 0)))
            position = match.end()

    def parse(self) -> Expression:
        expression = self._or()
        if self._next < len(self._tokens):
            raise ExpressionError(f"did not expect {self._tokens[self._next][1]}")
        return expression

    def _take(self, *wanted: str) -> str | None:
        """The next token, in lower case, when it is one of these symbols or keywords."""
        if self._next < len(self._tokens):
            kind, token = self._tokens[self._next]
            if kind in ("symbol", "name") and token.lower() in wanted:
                self._next += 1
                return token.lower()
        return None

    def _or(self) -> Expression:
        parts = [self._and()]
        while self._take("or"):
            parts.append(self._and())
        return parts[0] if len(parts) == 1 else lambda variables: any(is_true(part(variables)) for part in parts)

    def _and(self) -> Expression:
        parts = [self._comparison()]
        while self._take("and"):
            parts.append(self._comparison())
        return parts[0] if len(parts) == 1 else lambda variables: all(is_true(part(variables)) for part in parts)

    def _comparison(self) -> Expression:
        left = self._value()
        operator = self._take(*COMPARISONS)
        if operator is None:
            return left
        right = self._value()
        return lambda variables: _compare(operator, left(variables), right(variables))

    def _value(self) -> Expression:
        if self._take("not"):
            if not self._take("("):
                raise ExpressionError("Not needs parentheses, as in Not(Local.Done)")
            inner = self._group()
            return lambda variables: not is_true(inner(variables))
        if self._take("("):
            return self._group()
        if self._next == len(self._tokens):
            raise ExpressionError("something is missing at the end")
        kind, token = self._tokens[self._next]
        if kind == "symbol" or token.lower() in ("and", "or"):
            raise ExpressionError(f"did not expect {token}")
        self._next += 1
        constant: Any
        if kind == "text":
            constant = token[1:-1].replace(token[0] * 2, token[0])
        elif kind == "number":
            constant = float(token) if "." in token else int(token)
        elif token.lower() in ("true", "false"):
            constant = token.lower() == "true"
        else:
            return lambda variables: lookup(variables, token)
        return lambda _variables: constant

    def _group(self) -> Expression:
        """What is between parentheses, after the opening one."""
        self._depth += 1
        if self._depth > MAX_DEPTH:
            raise ExpressionError("there are too many parentheses inside each other")
        inner = self._or()
        if not self._take(")"):
            raise ExpressionError("a closing parenthesis is missing")
        self._depth -= 1
        return inner


def parse_expression(source: str) -> Expression:
    """Raises an ExpressionError when the text is not an expression."""
    return _Parser(source.strip().removeprefix("=")).parse()


def parse_value(source: str) -> Expression:
    """The value of a set-variable step: an expression when it starts with `=`, otherwise the text itself."""
    if source.strip().startswith("="):
        return parse_expression(source)
    return lambda _variables: source
