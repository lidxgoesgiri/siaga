"""`siaga-eval`: the evaluation entry point behind `make eval`."""

from __future__ import annotations

import sys

NOT_IMPLEMENTED = 2


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    print(f"siaga-eval: not implemented yet (arguments: {args})", file=sys.stderr)
    return NOT_IMPLEMENTED


if __name__ == "__main__":
    sys.exit(main())
