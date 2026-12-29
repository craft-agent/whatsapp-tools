"""The environment the command line runs in."""

from __future__ import annotations

import logging
import os
from fnmatch import fnmatchcase

from . import project

logger = logging.getLogger(__name__)


def child_environment() -> dict[str, str]:
    """A copy of this process's environment with the calling profile's secrets and no other profile's.

    A gateway that serves several profiles keeps each one's secrets in a scope bound to the turn, while the process's
    environment has those of the profile it was started for. So what the scope holds wins, and a variable named in
    ``SECRET_VARIABLES`` is left out when the calling profile has no value for it. Hermes resolves the names, so one it
    keeps for the whole process, such as ``PATH``, stays as it is. A Hermes without scopes serves one profile and gives
    a plain copy.
    """
    environment = dict(os.environ)
    try:
        from agent.secret_scope import current_secret_scope, get_secret
    except ModuleNotFoundError:  # not ImportError: a function gone from the module must not pass for an older Hermes
        return environment
    for name in {*(current_secret_scope() or ()), *filter(_is_secret, environment)}:
        try:
            value = get_secret(name)
        except Exception as error:  # no profile is bound, so the secret could be any profile's
            logger.debug("%s: %s is left out of the command line's environment: %s", project.PLUGIN_NAME, name, error)
            value = None
        if value is None:
            environment.pop(name, None)
        else:
            environment[name] = value
    return environment


def _is_secret(name: str) -> bool:
    """Whether the package names the variable among its ``SECRET_VARIABLES``."""
    return any(fnmatchcase(name, pattern) for pattern in project.SECRET_VARIABLES)
