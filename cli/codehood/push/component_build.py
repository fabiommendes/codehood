"""
What a push tells about the build of a component, and the wait for it.

The server compiles a component's source after the `PUT`. The answer carries
the build of the installed builder: `QUEUED` or `RUNNING` while it works, `OK`
or `FAILED` once it ended. Nothing here touches the network: the caller says
how to read the build again.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass

from ..api import generated

__all__ = [
    "BUILD_POLL_SECONDS",
    "BUILD_WAIT_SECONDS",
    "BuildOutcome",
    "describe_build",
    "wait_for_build",
]

#: How long a push waits for a build to end before it says to look later.
BUILD_WAIT_SECONDS = 120.0

#: Pause between two reads of a build that has not ended.
BUILD_POLL_SECONDS = 2.0

#: The states in which a build is still to run.
_PENDING = ("QUEUED", "RUNNING")


@dataclass(frozen=True)
class BuildOutcome:
    """
    The last build seen for a component, and whether the wait for it ran out.
    """

    build: generated.Build | None
    timed_out: bool = False

    @property
    def failed(self) -> bool:
        """
        The build ended with an error.
        """
        return self.build is not None and self.build.state == "FAILED"


def wait_for_build(
    first: generated.Build | None,
    read: Callable[[], generated.Build | None],
    *,
    timeout: float,
    poll: float = BUILD_POLL_SECONDS,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> BuildOutcome:
    """
    Read a build again until it ends or `timeout` seconds pass.

    `first` is the build the server answered the write with. A `timeout` of
    zero reads nothing. A build that is `None` (no builder installed) is not
    waited for: nothing would change it.
    """
    build = first
    deadline = clock() + timeout
    while build is not None and build.state in _PENDING:
        if clock() >= deadline:
            return BuildOutcome(build, timed_out=timeout > 0)
        sleep(min(poll, max(deadline - clock(), 0.0)))
        build = read()
    return BuildOutcome(build)


def describe_build(slug: str, outcome: BuildOutcome) -> tuple[str, ...]:
    """
    The lines that tell how the build of component `slug` stands.

    A build still pending says how to ask for it later; a failed one shows
    its log.
    """
    build = outcome.build
    if build is None:
        return (
            (
                f"build {slug}: the server has no builder installed, so nothing is "
                "built; it is queued for when one is"
            ),
        )
    later = f"codehood component status {slug}"
    match build.state:
        case "OK":
            tag = f", tag {build.tag}" if build.tag else ""
            return (f"build {slug}: ok (builder {build.builder}{tag})",)
        case "FAILED":
            log = (build.log or "no log").rstrip().splitlines() or ["no log"]
            return (
                f"build {slug}: failed (builder {build.builder})",
                *(f"    {line}" for line in log),
            )
        case "QUEUED" | "RUNNING":
            state = build.state.lower()
            if outcome.timed_out:
                return (
                    (
                        f"build {slug}: still {state} (builder {build.builder}); "
                        f"ask later with `{later}`"
                    ),
                )
            return (
                (
                    f"build {slug}: {state} (builder {build.builder}); "
                    f"not waited for, ask later with `{later}`"
                ),
            )
