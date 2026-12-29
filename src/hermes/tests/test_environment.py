"""Tests of the environment the command line runs in: the calling profile's secrets over the process's own."""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import types
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from support import environment, project, runtime


def hermes(scope: dict[str, str] | None, *, several: bool) -> Any:
    """Patch in a stand-in for ``agent.secret_scope`` with ``scope`` bound, in a gateway of ``several`` profiles or one.

    ``PATH`` stands for the names Hermes keeps for the whole process.
    """

    def get_secret(name: str, default: str | None = None) -> str | None:
        if name == "PATH":
            return os.environ.get(name, default)
        if scope is not None and name in scope:
            return scope[name]
        if several:
            if scope is None:
                raise RuntimeError(f"no secret scope is bound for {name}")
            return default
        return os.environ.get(name, default)

    stub = types.SimpleNamespace(current_secret_scope=lambda: scope, get_secret=get_secret)
    return mock.patch.dict(sys.modules, {"agent": types.ModuleType("agent"), "agent.secret_scope": stub})


class ChildEnvironmentTest(unittest.TestCase):
    def process_environment(self, values: dict[str, str]) -> None:
        """Replace the whole environment, so that a failing comparison can only print made-up values."""
        patcher = mock.patch.dict(os.environ, values, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def declare_secrets(self) -> None:
        """Declare made-up secrets, one of them a prefix, in place of the package's."""
        patcher = mock.patch.object(project, "SECRET_VARIABLES", ["DEMO_KEY", "DEMO_TOKEN", "DEMO_TOKEN_*"])
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_without_hermes_scopes_it_is_a_copy_of_the_process_environment(self) -> None:
        self.process_environment({"PATH": "/bin", "DEMO_TOKEN": "gateway"})
        with mock.patch.dict(sys.modules, {"agent": None}):
            result = environment.child_environment()
        self.assertEqual(result, {"PATH": "/bin", "DEMO_TOKEN": "gateway"})
        result["DEMO_TOKEN"] = "changed"
        self.assertEqual(os.environ["DEMO_TOKEN"], "gateway")

    def test_a_module_that_lost_a_function_is_an_error(self) -> None:
        self.process_environment({"DEMO_TOKEN": "gateway"})
        stub = types.SimpleNamespace(get_secret=lambda name, default=None: default)
        modules = {"agent": types.ModuleType("agent"), "agent.secret_scope": stub}
        with mock.patch.dict(sys.modules, modules), self.assertRaises(ImportError):
            environment.child_environment()

    def test_a_gateway_of_one_profile_changes_nothing(self) -> None:
        self.process_environment({"PATH": "/bin", "DEMO_TOKEN": "gateway"})
        with hermes(None, several=False):
            self.assertEqual(environment.child_environment(), {"PATH": "/bin", "DEMO_TOKEN": "gateway"})

    def test_the_calling_profiles_values_win(self) -> None:
        self.process_environment(
            {"PATH": "/bin", "DEMO_TOKEN": "gateway", "DEMO_READ_ONLY": "false", "DEMO_OTHER": "gateway"}
        )
        with hermes({"DEMO_TOKEN": "caller", "DEMO_READ_ONLY": "true", "DEMO_NEW": "caller"}, several=True):
            self.assertEqual(
                environment.child_environment(),
                {
                    "PATH": "/bin",
                    "DEMO_TOKEN": "caller",
                    "DEMO_READ_ONLY": "true",
                    "DEMO_NEW": "caller",
                    "DEMO_OTHER": "gateway",
                },
            )

    def test_a_blank_value_of_the_profile_wins_too(self) -> None:
        self.process_environment({"DEMO_TOKEN": "gateway"})
        with hermes({"DEMO_TOKEN": ""}, several=True):
            self.assertEqual(environment.child_environment(), {"DEMO_TOKEN": ""})

    def test_a_name_hermes_keeps_for_the_process_is_not_the_profiles(self) -> None:
        self.process_environment({"PATH": "/bin"})
        with hermes({"PATH": "/profile"}, several=True):
            self.assertEqual(environment.child_environment(), {"PATH": "/bin"})

    def test_a_secret_the_calling_profile_lacks_is_left_out(self) -> None:
        self.declare_secrets()
        self.process_environment(
            {
                "PATH": "/bin",
                "DEMO_KEY": "gateway",
                "DEMO_TOKEN": "gateway",
                "DEMO_TOKEN_WORK": "gateway",
                "DEMO_TOKENS": "gateway",
                "DEMO_READ_ONLY": "true",
            }
        )
        with hermes({"DEMO_TOKEN_HOME": "caller"}, several=True):
            self.assertEqual(
                environment.child_environment(),
                {"PATH": "/bin", "DEMO_TOKENS": "gateway", "DEMO_READ_ONLY": "true", "DEMO_TOKEN_HOME": "caller"},
            )

    def test_a_secret_the_calling_profile_has_is_its_own(self) -> None:
        self.declare_secrets()
        self.process_environment({"DEMO_KEY": "gateway", "DEMO_TOKEN_WORK": "gateway"})
        with hermes({"DEMO_KEY": "caller-key", "DEMO_TOKEN_WORK": "caller-token"}, several=True):
            self.assertEqual(
                environment.child_environment(), {"DEMO_KEY": "caller-key", "DEMO_TOKEN_WORK": "caller-token"}
            )

    def test_no_secret_is_passed_while_no_profile_is_bound(self) -> None:
        self.declare_secrets()
        secret = "made-up-gateway-value"
        self.process_environment(
            {"PATH": "/bin", "DEMO_KEY": secret, "DEMO_TOKEN_WORK": secret, "DEMO_READ_ONLY": "true"}
        )
        with hermes(None, several=True), self.assertLogs(environment.logger, level="DEBUG") as logs:
            self.assertEqual(environment.child_environment(), {"PATH": "/bin", "DEMO_READ_ONLY": "true"})
        output = "\n".join(logs.output)
        self.assertIn("DEMO_KEY", output)
        self.assertNotIn(secret, output)

    def test_a_gateway_of_one_profile_keeps_its_secrets(self) -> None:
        self.declare_secrets()
        self.process_environment({"DEMO_KEY": "gateway", "DEMO_TOKEN_WORK": "gateway"})
        for scope in (None, {"DEMO_NEW": "caller"}):
            with self.subTest(scope=scope), hermes(scope, several=False):
                result = environment.child_environment()
                self.assertEqual((result["DEMO_KEY"], result["DEMO_TOKEN_WORK"]), ("gateway", "gateway"))


class RuntimeEnvironmentTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = Path(tempfile.mkdtemp(prefix="whatsapp-tools-hermes-"))
        self.addCleanup(shutil.rmtree, directory, True)
        script = directory / "print_variables.py"
        script.write_text(
            "import json, os, sys\nprint(json.dumps({name: os.environ.get(name) for name in sys.argv[1:]}))\n",
            encoding="utf-8",
        )
        self.caller = runtime.Runtime(node=sys.executable, cli=script, skills_dir=directory)

    def test_each_call_gets_the_values_of_the_profile_that_makes_it(self) -> None:
        for value in ("first", "second"):
            with hermes({"DEMO_TOKEN": value}, several=True):
                result = self.caller.run(["DEMO_TOKEN"], timeout=10)
            self.assertEqual(json.loads(result.stdout), {"DEMO_TOKEN": value})

    def test_an_environment_that_cannot_be_made_is_an_error_of_the_call(self) -> None:
        modules = {"agent": types.ModuleType("agent"), "agent.secret_scope": types.SimpleNamespace()}
        cases = {
            "the module lost its functions": mock.patch.dict(sys.modules, modules),
            "a value holds a null character": hermes({"DEMO_TOKEN": "a\0b"}, several=True),
        }
        for case, scope in cases.items():
            with self.subTest(case), scope, self.assertRaisesRegex(runtime.CliError, "could not be started"):
                self.caller.run(["DEMO_TOKEN"], timeout=10)


if __name__ == "__main__":
    unittest.main()
