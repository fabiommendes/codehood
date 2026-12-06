"""
`codehood component`: commands that act on the components of the course on the server.
"""

from __future__ import annotations

from pathlib import Path
from typing import Annotated

import httpx
import typer
from pydantic import ValidationError

from .. import repo
from ..api import generated
from ..api.base import get_client
from ..api.pages import read_all
from ..models.repo import RepoConfig
from ..push.component_build import BuildOutcome, describe_build
from .base import app

__all__ = ["component", "status"]

component = typer.Typer(name="component", help="Act on the components of the course.")
app.add_typer(component)


@component.command()
def status(
    slug: Annotated[
        str | None,
        typer.Argument(help="Name of one component. Defaults to all of them."),
    ] = None,
    path: Annotated[
        Path,
        typer.Argument(help="Course repository. Defaults to the current directory."),
    ] = Path("."),
) -> None:
    """
    Show the build of the components on the server, with the log of a failed one.

    The server builds a component after a push. A push that did not wait for it
    (`--no-wait`), or waited too little, leaves it `queued` or `running`.

    Raises:
        typer.Exit: With code 1 when the repository has no valid
            `codehood.toml`, the server has no such component, or a build failed.
    """
    try:
        config = RepoConfig.open(repo.config_path(path))
    except (FileNotFoundError, ValidationError) as exc:
        typer.echo(f"error: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    client = get_client(config.server.url)
    discipline = config.course.discipline
    course = f"{config.course.instructor}_{config.course.edition}"
    try:
        found = (
            [
                generated.read_component(
                    discipline=discipline, course=course, slug=slug, client=client
                )
            ]
            if slug is not None
            else read_all(
                generated.list_component,
                discipline=discipline,
                course=course,
                client=client,
            )
        )
    except httpx.HTTPStatusError as exc:
        if slug is not None and exc.response.status_code == 404:
            typer.echo(f"error: no component {slug} in this course", err=True)
        else:
            typer.echo(f"error: could not read the components: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    if not found:
        typer.echo("no components on the server")
        return
    failed = False
    for item in sorted(found, key=lambda item: item.slug):
        outcome = BuildOutcome(item.build, timed_out=True)
        failed = failed or outcome.failed
        for line in describe_build(item.slug, outcome):
            typer.echo(line)
    if failed:
        raise typer.Exit(code=1)
