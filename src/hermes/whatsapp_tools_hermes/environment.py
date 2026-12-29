"""The environment the command line runs in."""

from __future__ import annotations

import os


def child_environment() -> dict[str, str]:
    """A copy of this process's environment in which the calling profile's secrets win.

    A gateway that serves several profiles keeps each one's secrets out of the process's environment, in a scope
    bound to the turn. Hermes resolves every name the scope holds, so one it keeps for the whole process, such as
    ``PATH``, stays as it is. A Hermes without scopes serves one profile and gives a plain copy.
    """
    environment = dict(os.environ)
    try:
        from agent.secret_scope import current_secret_scope, get_secret
    except ModuleNotFoundError:  # not ImportError: a function gone from the module must not pass for an older Hermes
        return environment
    for name in current_secret_scope() or ():
        value = get_secret(name)
        if value is None:
            environment.pop(name, None)
        else:
            environment[name] = value
    return environment
