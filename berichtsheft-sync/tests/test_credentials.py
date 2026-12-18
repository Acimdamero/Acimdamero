"""Credential resolution without macOS Keychain and without calling BLok."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from berichtsheft import credentials


class TestEnvCredentials(unittest.TestCase):
    def _isolated(self, secrets: Path, env: dict[str, str]):
        return mock.patch.multiple(
            credentials,
            _keychain_available=mock.Mock(return_value=False),
            SECRETS_FILE=secrets,
            load_dotenv=mock.Mock(return_value=None),
        ), mock.patch.dict(os.environ, env, clear=False), mock.patch.object(
            credentials.subprocess,
            "run",
            side_effect=AssertionError("Keychain subprocess must not run"),
        )

    def test_env_used_when_keychain_absent(self) -> None:
        missing = Path(tempfile.gettempdir()) / "berichtsheft-no-such-credentials"
        self.assertFalse(missing.exists())
        patches = self._isolated(
            missing,
            {"BLOK_USERNAME": "azubi-env", "BLOK_PASSWORD": "env-only-secret"},
        )
        with patches[0], patches[1], patches[2]:
            got = credentials.get_credential("blok")
        self.assertEqual(got, ("azubi-env", "env-only-secret"))

    def test_incomplete_env_is_not_a_credential(self) -> None:
        missing = Path(tempfile.gettempdir()) / "berichtsheft-no-such-credentials"
        patches = self._isolated(
            missing,
            {"BLOK_USERNAME": "azubi-env", "BLOK_PASSWORD": "   "},
        )
        with patches[0], patches[1], patches[2]:
            got = credentials.get_credential("blok")
        self.assertIsNone(got)

    def test_secrets_file_preferred_over_env_when_keychain_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            secrets = Path(tmp) / "credentials.local"
            secrets.write_text("blok:from-file:file-secret\n", encoding="utf-8")
            patches = self._isolated(
                secrets,
                {"BLOK_USERNAME": "from-env", "BLOK_PASSWORD": "env-secret"},
            )
            with patches[0], patches[1], patches[2]:
                got = credentials.get_credential("blok")
        self.assertEqual(got, ("from-file", "file-secret"))

    def test_other_services_do_not_read_blok_env(self) -> None:
        missing = Path(tempfile.gettempdir()) / "berichtsheft-no-such-credentials"
        patches = self._isolated(
            missing,
            {"BLOK_USERNAME": "azubi-env", "BLOK_PASSWORD": "env-only-secret"},
        )
        with patches[0], patches[1], patches[2]:
            got = credentials.get_credential("edtime")
        self.assertIsNone(got)
