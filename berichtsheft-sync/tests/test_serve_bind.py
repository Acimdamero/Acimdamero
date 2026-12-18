"""Serve bind address: VPS worker must stay on loopback."""

from __future__ import annotations

import unittest
from pathlib import Path

from berichtsheft.cli import resolve_bind

ROOT = Path(__file__).resolve().parents[1]


class TestServeBind(unittest.TestCase):
    def test_explicit_host_overrides_public_config(self) -> None:
        host, port = resolve_bind(
            {"server": {"host": "0.0.0.0", "port": 8765}},
            "127.0.0.1",
            None,
        )
        self.assertEqual(host, "127.0.0.1")
        self.assertEqual(port, 8765)

    def test_config_host_used_when_flag_absent(self) -> None:
        host, port = resolve_bind(
            {"server": {"host": "0.0.0.0", "port": 9000}},
            None,
            None,
        )
        self.assertEqual(host, "0.0.0.0")
        self.assertEqual(port, 9000)

    def test_default_is_loopback(self) -> None:
        host, port = resolve_bind({}, None, None)
        self.assertEqual(host, "127.0.0.1")
        self.assertEqual(port, 8765)

    def test_vps_launcher_forces_loopback(self) -> None:
        script = (ROOT / "scripts" / "vps_worker.sh").read_text(encoding="utf-8")
        unit = (ROOT / "scripts" / "berichtsheft-worker.service").read_text(encoding="utf-8")
        self.assertIn("BIND_HOST=127.0.0.1", script)
        self.assertIn('--host "$BIND_HOST"', script)
        self.assertIn("vps_worker.sh run", unit)
        self.assertNotIn("0.0.0.0", unit)
        self.assertNotIn("--host 0.0.0.0", script)
        self.assertNotIn("BIND_HOST=0.0.0.0", script)
