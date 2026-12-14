"""Turn one oha JSON report into loadtest/results/<scenario>.json (contracts: LoadtestResult).

Records the machine the server ran on. For a local run it is read from this machine (CPU model,
vCPUs from the cgroup quota when there is one, RAM, OS); for a remote target pass it with
--machine-json, since it cannot be measured from here. Fields that were not measured are null;
nothing is estimated. Standard library only.

Usage:
  python3 loadtest/summarize.py --oha oha.json --scenario steady --description "..." \
      --target local --llm on --requested-rps 50 --duration-s 300 \
      [--decisions-stored N] [--queue-depth-max N] [--drain-s S] [--machine-json '{...}'] \
      --out loadtest/results/steady.json
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ENDPOINT = "POST /v1/messages"


def git_commit() -> str:
    """HEAD, with -dirty when the work tree has changes (refused by the production validator)."""
    try:
        sha = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown-dirty"
    return f"{sha}-dirty" if dirty else sha


def read(path: str) -> str | None:
    try:
        return Path(path).read_text(encoding="utf-8")
    except OSError:
        return None


def cpu_model() -> str:
    text = read("/proc/cpuinfo") or ""
    match = re.search(r"^model name\s*:\s*(.+)$", text, re.MULTILINE)
    if match:
        return match.group(1).strip()
    return platform.processor() or platform.machine() or "unknown"


def vcpus() -> float:
    """CPU quota of this cgroup when set (containers), else the online CPU count."""
    count = float(os.cpu_count() or 1)
    cpu_max = read("/sys/fs/cgroup/cpu.max")
    if cpu_max:
        quota, _, period = cpu_max.strip().partition(" ")
        if quota != "max" and period:
            count = min(count, int(quota) / int(period))
    return round(count, 2)


def physical_ram() -> int | None:
    """Bytes of RAM: GlobalMemoryStatusEx on Windows, sysconf on Linux and macOS."""
    if sys.platform == "win32":
        import ctypes

        class MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        status = MemoryStatusEx(dwLength=ctypes.sizeof(MemoryStatusEx))
        return status.ullTotalPhys if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)) else None
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except (AttributeError, OSError, ValueError):
        return None


def ram_gb() -> float:
    total = physical_ram()
    limit = (read("/sys/fs/cgroup/memory.max") or "").strip()
    if limit.isdigit():
        total = min(total, int(limit)) if total else int(limit)
    if total is None:
        raise SystemExit("cannot read the RAM size; pass --machine-json")
    return round(total / 2**30, 2)


def local_machine(provider: str | None) -> dict[str, Any]:
    return {
        "cpu": cpu_model(),
        "vcpus": vcpus(),
        "ram_gb": ram_gb(),
        "os": f"{platform.system()} {platform.release()}",
        "provider": provider,
    }


def oha_version() -> str:
    try:
        out = subprocess.run(["oha", "--version"], capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return out.stdout.strip().removeprefix("oha ").strip() or "unknown"


def summarize(
    oha: dict[str, Any],
    *,
    scenario: str,
    description: str,
    target: str,
    llm: str,
    requested_rps: float | None,
    duration_s: float,
    decisions_stored: int | None,
    messages_stored: int | None = None,
    queue_depth_max: int | None,
    drain_s: float | None,
    machine: dict[str, Any],
    tool_version: str,
    commit: str,
    now: datetime,
) -> dict[str, Any]:
    codes = {int(k): int(v) for k, v in (oha.get("statusCodeDistribution") or {}).items()}
    transport_errors = sum(int(v) for v in (oha.get("errorDistribution") or {}).values())
    ok = sum(n for code, n in codes.items() if 200 <= code < 300)
    n_requests = sum(codes.values()) + transport_errors
    n_errors = n_requests - ok
    pct = oha.get("latencyPercentiles") or {}

    def ms(key: str) -> float:
        value = pct.get(key)
        return round(float(value) * 1000, 3) if value is not None else 0.0

    elapsed = float((oha.get("summary") or {}).get("total") or duration_s)
    # oha -Z picks body lines at random, so some messages are sent more than once and the server's
    # deduplication keeps one copy. With the database counted, messages_sent is the number of
    # distinct messages the server stored for the run; without it, the accepted requests.
    messages_sent = ok if messages_stored is None else messages_stored
    lost = None if decisions_stored is None else max(messages_sent - decisions_stored, 0)
    return {
        "commit": commit,
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "fixture": False,
        "scenario": scenario,
        "description": description,
        "target": target,
        "endpoint": ENDPOINT,
        "llm": llm,
        "tool": {"name": "oha", "version": tool_version},
        "duration_s": duration_s,
        "requested_rps": requested_rps,
        "rps": round(ok / elapsed, 2) if elapsed > 0 else 0.0,
        "p50_ms": ms("p50"),
        "p95_ms": ms("p95"),
        "p99_ms": ms("p99"),
        "n_requests": n_requests,
        "n_errors": n_errors,
        "error_rate": round(n_errors / n_requests, 6) if n_requests else 0.0,
        "messages_sent": messages_sent,
        "decisions_stored": decisions_stored,
        "lost": lost,
        "queue_depth_max": queue_depth_max,
        "drain_s": drain_s,
        "machine": machine,
    }


def optional_int(text: str | None) -> int | None:
    return int(text) if text not in (None, "", "null") else None


def optional_float(text: str | None) -> float | None:
    return float(text) if text not in (None, "", "null") else None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--oha", type=Path, required=True, help="oha --output-format json report")
    parser.add_argument("--scenario", required=True)
    parser.add_argument("--description", required=True)
    parser.add_argument("--target", choices=["local", "render"], required=True)
    parser.add_argument("--llm", choices=["on", "off"], required=True)
    parser.add_argument("--requested-rps", type=optional_float)
    parser.add_argument("--duration-s", type=float, required=True)
    parser.add_argument("--decisions-stored", type=optional_int)
    parser.add_argument("--messages-stored", type=optional_int)
    parser.add_argument("--queue-depth-max", type=optional_int)
    parser.add_argument("--drain-s", type=optional_float)
    parser.add_argument("--provider", help="hosting provider and plan of this machine, if any")
    parser.add_argument("--machine-json", help="machine object for a server that is not this one")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    if args.machine_json:
        machine = json.loads(args.machine_json)
    elif args.target == "local":
        machine = local_machine(args.provider)
    else:
        raise SystemExit("--target render needs --machine-json describing the server's instance")

    result = summarize(
        json.loads(args.oha.read_text(encoding="utf-8")),
        scenario=args.scenario,
        description=args.description,
        target=args.target,
        llm=args.llm,
        requested_rps=args.requested_rps,
        duration_s=args.duration_s,
        decisions_stored=args.decisions_stored,
        messages_stored=args.messages_stored,
        queue_depth_max=args.queue_depth_max,
        drain_s=args.drain_s,
        machine=machine,
        tool_version=oha_version(),
        commit=git_commit(),
        now=datetime.now(UTC),
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
