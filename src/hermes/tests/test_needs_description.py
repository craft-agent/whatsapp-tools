"""Tests of a tool that needs its description: the hook blocks a call it cannot describe instead of asking about it."""

from __future__ import annotations

import json
import unittest
from typing import Any
from unittest import mock

from support import FAKE_CLI, FakeCliCase, approval, listing, project, runtime, tool_entry


TOOL_ID = "demo_thing_create"
PLAIN = tool_entry(TOOL_ID, "things", "add", "Create a thing")
NEEDY = {**PLAIN, "needs_description": True}
PIN = "0f" * 32
OTHER_PIN = "a1" * 32
CALL = ("", "", "call-1")
DESCRIPTION = {"facts": [{"label": "Size", "value": "1 byte"}]}
ANSWER = {"resources": ["target/one"], "description": DESCRIPTION, "pin": PIN}
FAILED = "internal_error: the call could not be described for its approval"
NOT_DESCRIBED = f"internal_error: {TOOL_ID} did not run: its call could not be described for its approval."
NOT_PINNED = f"internal_error: {TOOL_ID} did not run: Hermes named no call to keep its approval for."
NOT_DRAWN = f"internal_error: {TOOL_ID} did not run: its approval card could not be drawn."


class NeedsDescriptionListingTest(unittest.TestCase):
    def test_only_true_declares_that_a_tool_needs_its_description(self) -> None:
        self.assertTrue(listing.ToolInfo.from_listing(NEEDY).needs_description)
        self.assertFalse(listing.ToolInfo.from_listing(PLAIN).needs_description)
        for value in (False, "true", 1, None):
            with self.subTest(value=value):
                entry = {**PLAIN, "needs_description": value}
                self.assertFalse(listing.ToolInfo.from_listing(entry).needs_description)


class NeedsDescriptionHookTest(FakeCliCase):
    def answer(self, document: Any = ANSWER, **fields: Any) -> None:
        """Make ``target`` print ``document`` as JSON; ``fields`` set the reply's other parts, ``stdout`` included."""
        self.reply(f"target {TOOL_ID}", **{"stdout": json.dumps(document), **fields})
        self.write_fixture()

    def decide(
        self,
        entry: dict[str, Any] = NEEDY,
        pins: Any = None,
        host: Any = None,
        args: Any = None,
        **call: Any,
    ) -> Any:
        tool = listing.ToolInfo.from_listing(entry)
        stash = approval.PinStash() if pins is None else pins
        hook = approval.make_hook(host or self.runtime, [tool], surface=lambda: "cli", pins=stash)
        return hook(tool_name=TOOL_ID, args=args or {}, **{"tool_call_id": "call-1", **call})

    def assert_blocked(self, message: str, **call: Any) -> None:
        """The call is blocked with ``message``; the same call of a tool without the declaration is asked about."""
        stash = approval.PinStash()
        self.assertEqual(self.decide(pins=stash, **call), {"action": "block", "message": message})
        self.assertIsNone(stash.take(CALL))
        self.assertEqual(self.decide(PLAIN, **call)["action"], "approve")

    def test_a_described_and_pinned_call_is_asked_about_and_keeps_its_pin(self) -> None:
        self.answer()
        stash = approval.PinStash()
        self.assertEqual(
            self.decide(pins=stash),
            {
                "action": "approve",
                "message": "Create a thing\n\n--- Details ---\n\nTarget: target/one\nSize: 1 byte",
                "rule_key": f'{project.PLUGIN_NAME}:{TOOL_ID}:["target/one"]',
            },
        )
        self.assertEqual(stash.take(CALL), PIN)
        self.assertIsNone(approval.resolve_target(self.runtime, TOOL_ID, {}).failure)

    def test_an_answer_that_does_not_describe_and_pin_the_call_is_blocked(self) -> None:
        for fields in (
            {"description": None},
            {"description": "x"},
            {"description": {"facts": "x"}},
            {"pin": None},
            {"pin": PIN.upper()},
        ):
            with self.subTest(fields=fields):
                self.answer({**ANSWER, **fields})
                self.assert_blocked(NOT_DESCRIBED)

    def test_a_failed_target_blocks_with_the_error_of_the_command_line(self) -> None:
        self.answer({"error": {"code": "stale", "message": "Moved on.", "details": {"object": "a"}}}, code=1)
        self.assert_blocked('stale: Moved on.\n{"object":"a"}')

    def test_a_failed_target_without_a_readable_error_is_blocked(self) -> None:
        for fields in (
            {"code": 2, "stdout": "", "stderr": "usage"},
            {"code": 1, "stdout": "not json"},
            {"code": 1, "stdout": "[]"},
            {"code": 1, "stdout": "{}"},
            {"code": 1, "stdout": '{"error":{"code":"stale"}}'},
            {"code": 0, "stdout": "not json"},
            {"code": 0, "stdout": "[]"},
        ):
            with self.subTest(fields=fields):
                self.answer(**fields)
                self.assert_blocked(FAILED)

    def test_arguments_that_cannot_be_sent_are_blocked(self) -> None:
        self.answer()
        self.assert_blocked(FAILED, args={"target": object()})

    def test_a_target_that_times_out_is_blocked(self) -> None:
        self.answer(sleep=5)
        with mock.patch.object(approval, "TARGET_TIMEOUT_SECONDS", 0.3):
            self.assert_blocked(f"upstream_error: {project.CLI_NAME} did not finish within 0.3 seconds")

    def test_a_target_that_cannot_start_is_blocked(self) -> None:
        broken = runtime.Runtime(
            node=str(self.dir / "no-node"), cli=FAKE_CLI, skills_dir=self.skills_dir, find_node=lambda: None
        )
        decision = self.decide(host=broken)
        self.assertEqual(decision["action"], "block")
        self.assertRegex(decision["message"], r"^upstream_error: .*could not be started")
        self.assertEqual(self.decide(PLAIN, host=broken)["action"], "approve")

    def test_a_call_hermes_does_not_name_is_blocked(self) -> None:
        self.answer()
        for call_id in (None, "", "  ", 4):
            with self.subTest(call_id=call_id):
                self.assert_blocked(NOT_PINNED, tool_call_id=call_id)

    def test_a_hook_without_a_stash_blocks(self) -> None:
        self.answer()
        hook = approval.make_hook(self.runtime, [listing.ToolInfo.from_listing(NEEDY)])
        self.assertEqual(
            hook(tool_name=TOOL_ID, args={}, tool_call_id="call-1"), {"action": "block", "message": NOT_PINNED}
        )

    def test_a_card_that_cannot_be_drawn_is_blocked_without_falling_back(self) -> None:
        self.answer()
        build = approval.card.build_message

        def failing_with_a_description(*args: Any) -> str:
            if args[2] is not None:
                raise RuntimeError("boom")
            return build(*args)

        with mock.patch.object(approval.card, "build_message", side_effect=failing_with_a_description):
            self.assert_blocked(NOT_DRAWN)

    def test_a_block_drops_the_pin_of_its_own_call_only(self) -> None:
        for document, drawing in (({**ANSWER, "description": None}, None), (ANSWER, RuntimeError("boom"))):
            with self.subTest(drawing=drawing):
                self.answer(document)
                stash = approval.PinStash()
                stash.put(CALL, OTHER_PIN)
                stash.put(("", "", "call-2"), OTHER_PIN)
                build = drawing or approval.card.build_message
                with mock.patch.object(approval.card, "build_message", side_effect=build):
                    self.assertEqual(self.decide(pins=stash)["action"], "block")
                self.assertIsNone(stash.take(CALL))
                self.assertEqual(stash.take(("", "", "call-2")), OTHER_PIN)

    def test_a_refusal_wins_over_a_missing_description(self) -> None:
        self.answer({"refused": {"code": "not_found", "message": "Gone."}})
        self.assertEqual(self.decide(), {"action": "block", "message": "not_found: Gone."})


if __name__ == "__main__":
    unittest.main()
