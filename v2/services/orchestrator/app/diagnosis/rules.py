"""Causes that show themselves in a text, found without a model.

A rule knows what a frequent error looks like and what usually causes it. How sure it is follows from where the text
stood: in the failure itself, in a line that belongs to it, or only somewhere near.
"""

import re
from dataclasses import dataclass

from app.diagnosis.model import Cause, Confidence, Material, Piece, clean
from app.diagnosis.reading import frames_of, same_file
from app.diagnosis.timeline import ENVIRONMENT

CAUSES_MAX = 5
CITED_MAX = 6

DATABASES = {"5432": "Postgres", "3306": "MySQL", "27017": "MongoDB", "6379": "Redis", "1433": "SQL Server"}


@dataclass(frozen=True)
class Rule:
    kind: str
    title: str
    """With {} for what the pattern caught."""
    explanation: str
    next_check: str
    weight: int
    """How much it says about the cause, from 1 for a mere symptom to 9."""
    patterns: tuple[re.Pattern[str], ...]


def _rule(
    kind: str, weight: int, title: str, explanation: str, next_check: str, *patterns: str, flags: int = re.IGNORECASE
) -> Rule:
    return Rule(kind, title, explanation, next_check, weight, tuple(re.compile(pattern, flags) for pattern in patterns))


_NAME = r"[\"'`]?(?P<what>[\w./@:-]{1,120})[\"'`]?"
_ENV = r"[\"'`]?(?P<what>[A-Z][A-Z0-9]*_[A-Z0-9_]{1,60}|[A-Z]{3,60})[\"'`]?"

RULES = (
    _rule(
        "pool_exhausted",
        9,
        "The database has no free connection",
        "Everything that wanted the database had to wait until it gave up. Usually a connection is taken and not given "
        "back, for example when the code throws before it releases it.",
        "Is every connection and transaction given back in a finally block?",
        r"timeout exceeded when trying to connect",
        r"QueuePool limit",
        r"too many clients already|too many connections",
        r"remaining connection slots",
        r"timed out fetching a new connection from the connection pool",
        r"Knex: Timeout acquiring a connection",
    ),
    _rule(
        "database_unreachable",
        9,
        "The database does not answer",
        "The code tried to connect to its database, and nothing listened there.",
        "Is the database running, and does its address in the environment fit?",
        r"ECONNREFUSED[^\n]{0,60}:(?P<port>5432|3306|27017|6379|1433)\b",
        r"connection refused[^\n]{0,80}\b(?P<port>5432|3306|27017|6379|1433)\b",
        r"connection to server at [^\n]{1,120} failed: (?!FATAL)",
        r"(?:port|:) ?(?P<port>5432|3306|27017|6379|1433)\b[^\n]{0,40}(?:failed|refused)",
        r"Can't reach database server",
        r"MongoServerSelectionError|MongoNetworkError",
        r"could not connect to server",
        r"the database system is (?:starting up|shutting down)",
        r"Can't connect to (?:local )?MySQL server",
    ),
    _rule(
        "database_login",
        9,
        "The database refuses the login",
        "The database is there, but the name, the password or the database in the address is wrong.",
        "Does the address of the database in the environment have the right name, password and database?",
        r"password authentication failed for user",
        r"access denied for user",
        r"(?:FATAL|error):[ ]+database [\"']?(?P<what>[\w-]{1,80})[\"']? does not exist",
        r"(?:FATAL|error):[ ]+role [\"']?(?P<what>[\w-]{1,80})[\"']? does not exist",
        r"no pg_hba\.conf entry",
    ),
    _rule(
        "missing_env",
        9,
        "The environment variable {} is missing",
        "The code needs a setting that is not there when the tests run.",
        "Is it set in the shell or the .env file that the tests use?",
        rf"(?-i:{_ENV}) (?:is|was) (?:required|missing|undefined|not (?:set|defined|configured))",
        rf"(?:missing|undefined|unset|no|required)(?: required)? env(?:ironment)?(?: variables?)?:? (?-i:{_ENV})",
        rf"env(?:ironment)? var(?:iable)?s? (?-i:{_ENV}) (?:is|was|must|not|required|missing)",
        r"KeyError: '(?-i:(?P<what>[A-Z][A-Z0-9_]{3,60}))'",
        rf"(?-i:{_ENV}) must be (?:set|defined|provided)",
        rf"(?-i:{_ENV})\n\s+Field required",
        r"Invalid environment(?: variables)?\b",
    ),
    _rule(
        "module_not_found",
        9,
        "{} cannot be found",
        "A file or a package that is imported is not there. A package may not be installed, and a file may have been "
        "moved or renamed.",
        "Install the packages again, and compare the path of the import with the file.",
        rf"cannot find (?:module|package) {_NAME}",
        rf"No module named {_NAME}",
        rf"Failed to resolve import {_NAME}",
        rf"Could not resolve {_NAME}",
        rf"cannot import name {_NAME}",
        rf"does not provide an export named {_NAME}",
        rf"Module not found: [^\n]{{0,80}}?resolve {_NAME}",
    ),
    _rule(
        "port_in_use",
        9,
        "The port {} is already in use",
        "A server could not start, because another program has its port. Often it is the same server of an earlier "
        "run.",
        "Which program listens on that port? Stop it, or use another port.",
        r"EADDRINUSE[^\n]{0,80}?:(?P<what>\d{2,5})\b",
        r"port (?P<what>\d{2,5}) is (?:already )?(?:in use|used|allocated|taken|occupied)",
        r"address already in use[^\n]{0,60}?(?P<what>\d{4,5})?\b",
    ),
    _rule(
        "migration",
        9,
        "The database has no {}",
        "The code expects a table or a column that this database does not have. A migration may be missing or may not "
        "have run.",
        "Which migrations ran on the database of the tests?",
        r"(?:relation|column|table|type) [\"'`]?(?P<what>[\w.]{1,120})[\"'`]?(?: of relation [\"']?\w+[\"']?)? "
        r"does not exist",
        r"no such (?:table|column):? (?P<what>[\w.]{1,120})",
        r"Unknown column [\"'`](?P<what>[\w.]{1,120})",
        r"Table [\"'`](?P<what>[\w.]{1,120})[\"'`] doesn't exist",
        r"has no column named (?P<what>[\w.]{1,120})",
        r"(?:migration|migrations)[^\n]{0,80}(?:failed|pending|not (?:been )?applied|out of date)",
    ),
    _rule(
        "data_conflict",
        8,
        "The data breaks a rule of the database: {}",
        "The database refused a row. Often data of an earlier test is still there, or two tests use the same value.",
        "Does each test clean up, and make values of its own?",
        r"violates (?:unique|foreign key|check|not-null) constraint [\"'](?P<what>[\w.-]{1,120})",
        r"null value in column [\"'](?P<what>[\w.-]{1,120})",
        r"(?:UNIQUE|NOT NULL|FOREIGN KEY|CHECK) constraint failed(?:: (?P<what>[\w.]{1,120}))?",
        r"Duplicate entry [^\n]{1,120} for key [\"'](?P<what>[\w.-]{1,120})",
        r"deadlock detected",
    ),
    _rule(
        "host_unknown",
        8,
        "The name {} leads to no computer",
        "The address in the settings is wrong, or the name exists only in another network, for example between "
        "containers.",
        "Is the host in the environment right for this computer?",
        r"getaddrinfo (?:ENOTFOUND|EAI_AGAIN) (?P<what>[\w.-]{1,200})",
        r"could not translate host name [\"'](?P<what>[\w.-]{1,200})",
        r"net::ERR_NAME_NOT_RESOLVED",
        r"Name or service not known|nodename nor servname provided",
    ),
    _rule(
        "syntax",
        8,
        "A file has a syntax error",
        "The code could not be read, so nothing in the file ran.",
        "Look at the place that the error names, and at the lines just before it.",
        r"\b(?:SyntaxError|IndentationError|TabError)\b",
        r"Transform failed with \d+ error",
        r"error TS1\d{3}:",
        r"Unexpected token (?!<)",
        r"Expected [\"'][^\"'\n]{1,5}[\"'] but found",
    ),
    _rule(
        "no_space",
        9,
        "The computer has no room left",
        "A program could not go on because the disk or the memory is full.",
        "How much disk and memory is free?",
        r"ENOSPC|no space left on device",
        r"heap out of memory|MemoryError\b|Cannot allocate memory",
    ),
    _rule(
        "permission",
        8,
        "A file or folder may not be used",
        "The program does not have the rights for a file it needs.",
        "Who owns the file, and was it made by another user or a container?",
        r"\bE(?:ACCES|PERM)\b",
        r"PermissionError|permission denied(?! for)",
    ),
    _rule(
        "command_not_found",
        9,
        "The program {} is not installed",
        "The test command starts a program that this computer does not have, or that is not on the path.",
        "Install it, or correct the test command in the settings of the project.",
        r"(?:^|\n)(?:[^\n]*: )?(?P<what>[\w./-]{1,80}): (?:command )?not found\b",
        r"'(?P<what>[\w./-]{1,80})' is not recognized as an internal or external command",
        r"spawn (?P<what>[\w./-]{1,80}) ENOENT",
        r"Executable doesn't exist at",
    ),
    _rule(
        "session_expired",
        8,
        "The sign-in is not valid",
        "The server refused who was asking: the token or session is missing, wrong or too old.",
        "Which token do the tests use, and is the secret that signs it the same on both sides?",
        r"\b(?:jwt|token|session)(?: has| is|) (?:expired|malformed|invalid|missing)",
        r"invalid (?:signature|token|credentials|csrf)",
        r"\b(?:TokenExpiredError|JsonWebTokenError)\b",
        r"\b401\b[^\n]{0,20}Unauthorized|Unauthorized[^\n]{0,20}\b401\b",
    ),
    _rule(
        "cross_origin",
        8,
        "The browser blocks the answer of another address",
        "The page and the server have different addresses, and the server does not allow the one of the page.",
        "Does the server allow the address that the tests use?",
        r"blocked by CORS policy",
        r"No 'Access-Control-Allow-Origin' header",
    ),
    _rule(
        "server_unreachable",
        7,
        "The server does not answer",
        "The request got no answer at all: the server is not running, crashed, or has another address.",
        "Is the server running at that address? Look at the last lines of its log.",
        r"ECONNREFUSED",
        r"net::ERR_CONNECTION_(?:REFUSED|RESET|CLOSED)|net::ERR_EMPTY_RESPONSE",
        r"ECONNRESET|socket hang up|other side closed",
        r"(?:ConnectionRefusedError|ConnectError|Connection refused)",
        r"\bfetch failed\b",
    ),
    _rule(
        "not_on_the_page",
        5,
        "The page does not show what the test looks for",
        "The test waited for something on the page that never came. The page may show an error, or the text or the "
        "role of the element changed.",
        "What does the page show at that moment? The errors of the browser say whether it broke.",
        r"waiting for (?:locator|getBy\w+|selector)",
        r"strict mode violation",
        r"Unable to find an? (?:accessible )?element",
        r"TestingLibraryElementError",
        r"element\(s\) not found",
    ),
    _rule(
        "snapshot",
        6,
        "The result differs from the saved snapshot",
        "The output changed. That is either a mistake or a wanted change with an old snapshot.",
        "Is the new output right? Then update the snapshot.",
        r"Snapshot [^\n]{1,200} mismatched",
        r"toMatchSnapshot|toMatchInlineSnapshot|toHaveScreenshot",
    ),
    _rule(
        "missing_value",
        5,
        "Something is empty that the code expects",
        "The code used a value that was never set. Look at where the value should have come from.",
        "Which value is it, and who should have set it?",
        r"Cannot read propert(?:y|ies) (?:of (?:undefined|null)|'[^'\n]{1,80}' of (?:undefined|null))",
        r"(?:undefined|null) is not (?:an object|iterable)|Cannot destructure property",
        r"'NoneType' object (?:has no attribute|is not)",
        r"is not a function|is not defined\b|\bNameError\b|object has no attribute|has no attribute",
        r"\bKeyError\b|\bIndexError\b|list index out of range",
    ),
    _rule(
        "too_slow",
        3,
        "Something took too long",
        "The test gave up waiting. That is a sign and not yet the cause: something else did not answer.",
        "What was the last thing that happened before the wait?",
        r"Test timeout of \d+ ?ms exceeded|Test timed out in \d+",
        r"Exceeded timeout of \d+ ?ms",
        r"\b(?:TimeoutError|ETIMEDOUT|ReadTimeout|ConnectTimeout)\b",
        r"(?:timed out|timeout) (?:after|of|exceeded)",
    ),
)

WRONG_ANSWERS = re.compile(
    r"(?i)\bAssertionError\b|\bassert(?:ion)?\b|expect\(|"
    r"expected\b[\s\S]{0,300}\b(?:received|got|to (?:be|equal|have)|but)"
)

UNNAMED = {"migration": " table or column that the code needs"}
"""For a title when a pattern caught no name."""

Found = tuple[Rule, Piece, "re.Match[str]"]


def find_causes(pieces: list[Piece], material: Material) -> list[Cause]:
    """The likely causes, the most likely one first."""
    scored: list[tuple[float, Cause]] = []
    is_down = material.healthy is False or any(request.status is None for request in material.requests)
    groups: dict[tuple[str, str], list[Found]] = {}
    for found in _matches(pieces):
        rule, _, match = found
        groups.setdefault((rule.kind, _caught(match)), []).append(found)
    for (_, what), matches in groups.items():
        rule = matches[0][0]
        nearness = max(_nearness(piece, is_down) for _, piece, _ in matches)
        cited = _around([piece for _, piece, _ in matches], pieces)
        title = rule.title.format(what) if what else re.sub(r":? ?\{\}", UNNAMED.get(rule.kind, ""), rule.title)
        scored.append((rule.weight * nearness, _cause(rule, title, cited, _sure(rule.weight, nearness))))
    scored += _from_answers(pieces, material)
    scored += _from_code(pieces, material)
    scored += _from_environment(pieces, material)
    scored.sort(key=lambda entry: -entry[0])
    return _without_doubles([cause for _, cause in scored])[:CAUSES_MAX]


def _matches(pieces: list[Piece]) -> list[Found]:
    found: list[Found] = []
    for piece in pieces:
        if piece.source not in ("test", "console", "log", "command"):
            continue
        for rule in RULES:
            match = next((match for pattern in rule.patterns if (match := pattern.search(piece.detail))), None)
            if match is None:
                continue
            # What listens on the port of a database is the database.
            if rule.kind == "server_unreachable" and any(
                kind == "database_unreachable" for kind in (one[0].kind for one in found if one[1] is piece)
            ):
                continue
            found.append((rule, piece, match))
    return found


def _caught(match: re.Match[str]) -> str:
    groups = match.groupdict()
    return clean(groups.get("what") or DATABASES.get(groups.get("port") or "", ""), 120)


def _nearness(piece: Piece, is_down: bool = False) -> float:
    """How surely a text belongs to the failure. When the server is down, that is all its log is about."""
    if piece.source in ("test", "command"):
        return 1.0
    if piece.linked_by == "path":
        return 0.95
    if piece.linked_by == "time" or piece.failure is not None:
        return 0.8
    return 0.85 if is_down and piece.source == "log" else 0.55


def _sure(weight: float, nearness: float) -> Confidence:
    if weight >= 7 and nearness >= 0.95:
        return "high"
    # By time alone, two things at the same moment can be mixed up.
    return "medium" if weight >= 5 and nearness >= 0.8 else "low"


def _around(matched: list[Piece], pieces: list[Piece]) -> list[int]:
    """The pieces that speak for a cause: the matching ones, then their request and their test."""
    numbers = [piece.number for piece in matched]
    links = {piece.link for piece in matched} - {None}
    failures = {piece.failure for piece in matched} - {None}
    numbers += [piece.number for piece in pieces if piece.source == "request" and piece.link in links]
    numbers += [piece.number for piece in pieces if piece.source == "test" and piece.failure in failures]
    return sorted(list(dict.fromkeys(numbers))[:CITED_MAX])


def _cause(rule: Rule, title: str, cited: list[int], confidence: Confidence) -> Cause:
    return Cause(clean(title, 200), rule.explanation, confidence, cited, rule.next_check, rule.kind)


def _from_answers(pieces: list[Piece], material: Material) -> list[tuple[float, Cause]]:
    """What the status of a failed request says, when nothing explains it better."""
    causes: list[tuple[float, Cause]] = []
    seen: set[tuple[str, str]] = set()
    for piece in reversed([piece for piece in pieces if piece.source == "request" and piece.link is not None]):
        assert piece.link is not None
        request = material.requests[piece.link]
        where = piece.detail.split("?")[0].split(" ", 2)
        name = f"{where[0]} {re.sub(r'^https?://[^/]+', '', where[1]) or '/'}"
        kind, title, why, check, weight = _answer(request.status, name)
        if (kind, name) in seen or not kind:
            continue
        seen.add((kind, name))
        near = 1.0 if piece.failure is not None or len(material.failures) == 1 else 0.7
        rule = Rule(kind, title, why, check, weight, ())
        causes.append((weight * near, _cause(rule, title, _around([piece], pieces), _sure(weight, near))))
    if material.healthy is False:
        rule = next(rule for rule in RULES if rule.kind == "server_unreachable")
        cited = [piece.number for piece in pieces if piece.source == "health" and not _is_environment(piece)]
        causes.append((rule.weight * 0.8, _cause(rule, rule.title, cited, "medium")))
    return causes


def _is_environment(piece: Piece) -> bool:
    return piece.source == "health" and piece.text.startswith(ENVIRONMENT)


def _from_environment(pieces: list[Piece], material: Material) -> list[tuple[float, Cause]]:
    """A check that failed before the tests. It may not matter for this failure, so it is never the surest cause."""
    if material.environment is None:
        return []
    cited = [piece.number for piece in pieces if _is_environment(piece)]
    rule = Rule(
        "environment",
        f"{ENVIRONMENT} when this failed",
        f"The last check before it found something that the project needs. {material.environment.text}. That can fail "
        "a test although the code is right.",
        "Check the environment again, fix what it says, and run the tests once more before you change code.",
        7,
        (),
    )
    return [(rule.weight * 0.9, _cause(rule, rule.title, cited, _sure(rule.weight, 0.9)))]


def _answer(status: int | None, name: str) -> tuple[str, str, str, str, int]:
    if status is None:
        rule = next(rule for rule in RULES if rule.kind == "server_unreachable")
        return rule.kind, f"{name} got no answer", rule.explanation, rule.next_check, 6
    if status in (401, 403):
        why = "The server refused who was asking, or what they may do."
        check = "Is the test signed in, and with a role that may do this?"
        return "not_allowed", f"{name} is refused ({status})", why, check, 7
    if status in (404, 405):
        why = "The page asks for an address that the server does not know. It may have been renamed on one side."
        return "wrong_address", f"The server does not know {name}", why, "Does the server have this address?", 6
    if status in (400, 409, 422):
        why = "The server did not accept what was sent. Both sides may have a different idea of the data."
        check = "What does the server expect, and what does the page send?"
        return "bad_request", f"The server does not accept {name} ({status})", why, check, 6
    if status == 429:
        why = "The tests ask more often than the server allows."
        return "rate_limit", f"{name} is asked too often", why, "Is there a limit that the tests need to switch off?", 7
    if status >= 500:
        why = "The server had an error of its own while it answered. The cause is in its log."
        check = "What did the server log at that moment?"
        return "server_error", f"The server failed at {name} ({status})", why, check, 4
    return "", "", "", "", 0


def _from_code(pieces: list[Piece], material: Material) -> list[tuple[float, Cause]]:
    """Where in the code it failed, and whether the run changed that place."""
    causes: list[tuple[float, Cause]] = []
    changed = {piece.detail: piece.number for piece in pieces if piece.source == "change"}
    tests = [failure.file for failure in material.failures if failure.file]
    seen: set[str] = set()
    for piece in pieces:
        if piece.source not in ("test", "log", "console", "command"):
            continue
        frames = [frame for frame in frames_of(piece.detail) if not any(same_file(frame.path, test) for test in tests)]
        near = _nearness(piece)
        touched = next(
            ((frame, number) for frame in frames for path, number in changed.items() if same_file(frame.path, path)),
            None,
        )
        frame = touched[0] if touched else (frames[0] if frames else None)
        if frame is None or frame.path in seen:
            continue
        seen.add(frame.path)
        place = f"{frame.path}:{frame.line}"
        inside = f" in {frame.code}" if frame.code else ""
        cited = _around([piece], pieces)
        if touched:
            title = f"The change in {place}{inside}"
            why = "It failed in a file that this run changed. What worked before may not fit the change."
            cause = Cause(
                title, why, "medium", sorted({*cited, touched[1]}), "What did the change do there?", "changed_code"
            )
            causes.append((6.5 * near, cause))
        else:
            title = f"The code at {place}{inside}"
            why = "It failed there. The run did not change this file, so the values it gets may be the cause."
            causes.append((3.5 * near, Cause(title, why, "low", cited, "Which values does it get?", "code")))
    causes += _wrong_results(pieces, material, changed)
    return causes


def _wrong_results(pieces: list[Piece], material: Material, changed: dict[str, int]) -> list[tuple[float, Cause]]:
    """A result that is not what a test expects, without any error on the way."""
    wrong = [piece for piece in pieces if piece.source == "test" and WRONG_ANSWERS.search(piece.detail)]
    if not wrong:
        return []
    cited = [piece.number for piece in wrong][:CITED_MAX]
    tested = {_stem(failure.file) for failure in material.failures if failure.file}
    likely = [(path, number) for path, number in changed.items() if not _is_test(path) and not _is_text(path)]
    # The test of a file usually has its name.
    near = [entry for entry in likely if _stem(entry[0]) in tested]
    causes: list[tuple[float, Cause]] = []
    if likely:
        path, number = (near or likely)[0]
        why = "The code runs, but gives another result than the test expects. This run changed the file."
        check = "Is the new result a mistake, or does the test expect something old?"
        cause = Cause(
            f"The change in {path}", why, "medium" if near else "low", [*cited, number], check, "changed_code"
        )
        causes.append((5.5 if near else 3.8, cause))
    why = "The code runs, but gives another result than the test expects. Nothing on the way reported an error."
    check = "Which of the two is right, the code or the test?"
    causes.append((2.0, Cause("The result is not what the test expects", why, "low", cited, check, "wrong_result")))
    return causes


def _is_test(path: str) -> bool:
    return (
        re.search(r"(^|/)(tests?|__tests__|e2e|spec)/|[._](test|spec)\.\w+$|(^|/)test_[^/]*$|_test\.\w+$", path)
        is not None
    )


def _is_text(path: str) -> bool:
    return re.search(r"(?i)\.(md|mdx|rst|txt)$|(^|/)(license|changelog)$", path) is not None


def _stem(path: str | None) -> str:
    name = (path or "").replace("\\", "/").rsplit("/", 1)[-1]
    return re.sub(r"^test_|([._](test|spec)|_test)?(\.\w+)+$", "", re.sub(r"[._](test|spec)(?=\.)", "", name)).lower()


def _without_doubles(causes: list[Cause]) -> list[Cause]:
    """One cause for each title. The later one gives its evidence to the first."""
    kept: dict[tuple[str, str], Cause] = {}
    for cause in causes:
        # A place in the code and the file of it are the same change.
        name = re.sub(r":\d+.*$", "", cause.title) if cause.kind == "changed_code" else cause.title
        first = kept.setdefault((cause.kind, name), cause)
        if first is not cause:
            first.evidence = sorted({*first.evidence, *cause.evidence})[:CITED_MAX]
    return list(kept.values())
