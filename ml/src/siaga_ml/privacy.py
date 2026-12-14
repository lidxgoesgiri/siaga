"""Phone-number masking, as specified in contracts/schemas/data/phone-mask-cases.schema.json.

The Rust server masks with the same rule, and both are tested against
contracts/fixtures/data/phone-mask-cases.json, so the UI, logs and committed data agree.
"""

from __future__ import annotations

import re

MASK = "[phone]"
MIN_DIGITS = 9

# ASCII digits only; the only separators are space, dot, hyphen and parentheses.
_CANDIDATE = re.compile(r"\+?\(?[0-9][0-9 ().\-]*[0-9]")
# One part of a coordinate pair: 1 to 3 digits, a dot, at least 4 digits.
_COORDINATE = re.compile(r"[0-9]{1,3}\.[0-9]{4,}")


def mask_phones(text: str) -> str:
    """Replaces every phone-like run of at least 9 digits that stands on its own by [phone]."""
    out: list[str] = []
    last = 0
    for match in _CANDIDATE.finditer(text):
        before = text[match.start() - 1] if match.start() > 0 else ""
        after = text[match.end()] if match.end() < len(text) else ""
        digits = sum(ch in "0123456789" for ch in match.group())
        if digits >= MIN_DIGITS and not _wordish(before) and not _wordish(after) and not _is_coordinates(match.group()):
            out.append(text[last : match.start()])
            out.append(MASK)
            last = match.end()
    out.append(text[last:])
    return "".join(out)


def _wordish(ch: str) -> bool:
    return ch != "" and ch.isascii() and (ch.isalnum() or ch == "_")


def _is_coordinates(candidate: str) -> bool:
    """18.4655 -66.1057 is a place: split at spaces, hyphens and parentheses, every part is a
    decimal with 1 to 3 digits, a dot and at least 4 digits, and a whole part of at most 180."""
    parts = [p for p in re.split(r"[ ()\-]", candidate) if p]
    return bool(parts) and all(_COORDINATE.fullmatch(p) and int(p.split(".")[0]) <= 180 for p in parts)
