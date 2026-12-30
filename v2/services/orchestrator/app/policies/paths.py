"""Whether a file is one that a rule is about. The extension refuses with the same rules before a change, in
packages/contracts/src/policyMatch.ts. Both are tested with tests/policy-cases.json.

Without regular expressions: many stars in a pattern would make them slow.
"""

from unicodedata import normalize


def _matches_name(pattern: str, name: str) -> bool:
    """`*` stands for any part of the name."""
    at, star, retry, i = 0, -1, 0, 0
    while i < len(name):
        if at < len(pattern) and pattern[at] == "*":
            star, retry = at, i
            at += 1
        elif at < len(pattern) and pattern[at] == name[i]:
            at += 1
            i += 1
        elif star >= 0:
            retry += 1
            at, i = star + 1, retry
        else:
            return False
    return not pattern[at:].strip("*")


def _plain(path: str) -> str:
    """On some computers "é" is one character in a path and on others two."""
    return normalize("NFC", path).lower()


def matches_path(pattern: str, path: str) -> bool:
    """Whether a pattern of PathPatternSchema is about a path from the root of the repository."""
    is_folder = pattern.endswith("/")
    wanted = [part for part in _plain(pattern).split("/") if part]
    parts = _plain(path).split("/")
    if len(wanted) == 1 and wanted[0] != "**":  # A name without a place can be in any folder.
        wanted.insert(0, "**")
    reached = {0}
    """The places in the path that the pattern can have reached."""
    for part in wanted:
        if part == "**":
            reached = set(range(min(reached), len(parts) + 1)) if reached else reached
        else:
            reached = {at + 1 for at in reached if at < len(parts) and _matches_name(part, parts[at])}
    # What is left of the path is inside the folder that the pattern names.
    return any(at < len(parts) or not is_folder for at in reached)
