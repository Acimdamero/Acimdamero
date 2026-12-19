"""Tests for dashboard Telegram control helpers."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from berichtsheft import telegram_control


class TestTelegramControl(unittest.TestCase):
    def test_redact_secrets(self) -> None:
        with mock.patch.dict(
            os.environ,
            {"TELEGRAM_BOT_TOKEN": "1234567890:SECRETTOKEN", "DASHBOARD_TOKEN": "dash-secret"},
            clear=False,
        ):
            text = telegram_control.redact_secrets(
                "https://api.telegram.org/bot1234567890:SECRETTOKEN/getMe dash-secret"
            )
            self.assertNotIn("SECRETTOKEN", text)
            self.assertNotIn("dash-secret", text)
            self.assertIn("[redacted]", text)

    def test_safe_command_rejects_ok(self) -> None:
        with self.assertRaises(ValueError):
            telegram_control.run_safe_command("ok", reply_telegram=False)

    def test_status_reply_without_telegram(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "telegram_bot_state.json"
            with mock.patch.object(telegram_control, "STATE_FILE", state):
                result = telegram_control.run_safe_command("status", reply_telegram=False)
            self.assertTrue(result["ok"])
            self.assertEqual(result["command"], "status")
            self.assertIn("Tanggal:", result["reply"])
            self.assertIsNone(result["telegram_sent"])
            saved = json.loads(state.read_text(encoding="utf-8"))
            self.assertEqual(saved["command"], "status")
            self.assertEqual(saved["source"], "dashboard")

    def test_snapshot_hides_token(self) -> None:
        with mock.patch.object(
            telegram_control,
            "telegram_get_me",
            return_value={"ok": True, "username": "berichtsheft_azubi_bot", "name": "BH"},
        ), mock.patch.object(telegram_control, "bot_process_alive", return_value=True), mock.patch.dict(
            os.environ,
            {"TELEGRAM_BOT_TOKEN": "1234567890:SECRETTOKEN"},
            clear=False,
        ):
            snap = telegram_control.telegram_dashboard_snapshot()
        blob = json.dumps(snap)
        self.assertTrue(snap["online"])
        self.assertNotIn("SECRETTOKEN", blob)
        self.assertNotIn("chat_id", snap)


if __name__ == "__main__":
    unittest.main()
