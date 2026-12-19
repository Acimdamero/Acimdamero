"""Tests for ops dashboard health + catalog save API."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from berichtsheft import catalog, db
from berichtsheft.api_server import app


class TestDashboard(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        # Empty token = open access in tests (setdefault in load_dotenv won't override)
        os.environ["DASHBOARD_TOKEN"] = ""

    def tearDown(self) -> None:
        os.environ["DASHBOARD_TOKEN"] = ""

    def test_health_json(self) -> None:
        r = self.client.get("/dashboard/api/health")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertTrue(data["ok"])
        self.assertTrue(data["api"])
        self.assertIn("gemini_enabled", data)
        self.assertIn("vision_enabled", data)
        self.assertIn("telegram_token_present", data)
        self.assertIn("whatsapp_allowlist_set", data)
        self.assertIn("waha", data)
        self.assertIn("auth_note", data)

    def test_dashboard_html(self) -> None:
        r = self.client.get("/dashboard")
        self.assertEqual(r.status_code, 200)
        self.assertIn("Berichtsheft", r.text)
        self.assertIn("Ops Console", r.text)

    def test_catalog_save_endpoint(self) -> None:
        original = catalog.load_katalog()
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            katalog_path = tmp_path / "katalog_abteilung.json"
            db_path = tmp_path / "test.db"
            katalog_path.write_text(
                json.dumps(original, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

            # Mutate a known field
            mutated = json.loads(json.dumps(original))
            mutated["note"] = "dashboard-test-note"

            with mock.patch.object(catalog, "KATALOG_PATH", katalog_path), mock.patch.object(
                catalog, "AREAS_PATH", tmp_path / "areas_hotel.json"
            ), mock.patch.object(
                catalog, "TEMPLATES_PATH", tmp_path / "templates_hotelfach.json"
            ), mock.patch.object(db, "DEFAULT_DB", db_path), mock.patch(
                "berichtsheft.dashboard.db.DEFAULT_DB", db_path
            ), mock.patch(
                "berichtsheft.dashboard.catalog.KATALOG_PATH", katalog_path
            ), mock.patch(
                "berichtsheft.dashboard.catalog.AREAS_PATH", tmp_path / "areas_hotel.json"
            ), mock.patch(
                "berichtsheft.dashboard.catalog.TEMPLATES_PATH",
                tmp_path / "templates_hotelfach.json",
            ):
                r = self.client.put(
                    "/dashboard/api/catalog",
                    json={
                        "katalog": mutated,
                        "sync_db": True,
                        "export_legacy": True,
                        "write_md": False,
                    },
                )
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertTrue(body["ok"])
                self.assertIsNotNone(body.get("sync"))
                self.assertGreater(body["sync"]["templates"], 0)

                saved = json.loads(katalog_path.read_text(encoding="utf-8"))
                self.assertEqual(saved["note"], "dashboard-test-note")
                saved_rez = next(
                    c
                    for abt in saved["abteilungen"]
                    for c in abt["codes"]
                    if c["code"] == "Rezeption"
                )
                self.assertIn(
                    "check-in-rush",
                    [cond["id"] for cond in saved_rez["conditions"]],
                )

                conn = db.connect(db_path)
                n = conn.execute(
                    "SELECT COUNT(*) AS n FROM activity_templates"
                ).fetchone()["n"]
                conn.close()
                self.assertGreater(n, 0)

    def test_token_required_when_set(self) -> None:
        os.environ["DASHBOARD_TOKEN"] = "secret-test"
        try:
            r = self.client.get("/dashboard/api/health")
            self.assertEqual(r.status_code, 401)
            r2 = self.client.get(
                "/dashboard/api/health",
                headers={"X-Dashboard-Token": "secret-test"},
            )
            self.assertEqual(r2.status_code, 200)
            r3 = self.client.get(
                "/dashboard/api/health",
                headers={"Authorization": "Bearer secret-test"},
            )
            self.assertEqual(r3.status_code, 200)
            r4 = self.client.get("/dashboard/api/health?token=secret-test")
            self.assertEqual(r4.status_code, 200)
            page = self.client.get("/dashboard?token=secret-test")
            self.assertEqual(page.status_code, 200)
            self.assertIn("bh_dashboard_token", page.cookies)
            r5 = self.client.get(
                "/dashboard/api/health",
                cookies={"bh_dashboard_token": "secret-test"},
            )
            self.assertEqual(r5.status_code, 200)
        finally:
            os.environ["DASHBOARD_TOKEN"] = ""

    def test_blok_live_panel_reports_iframe_blocked(self) -> None:
        r = self.client.get("/dashboard/api/blok")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertTrue(data["ok"])
        self.assertFalse(data["iframe_allowed"])
        self.assertEqual(data["embed_mode"], "external_link")
        self.assertIn("frame-ancestors", data.get("iframe_blocked_reason") or "")
        self.assertTrue(str(data.get("login_url", "")).endswith("/blok/login"))
        self.assertIn("credentials", data)
        self.assertIn("live_snapshot", data)
        self.assertFalse(data.get("proxy", {}).get("enabled", True))
        page = self.client.get("/dashboard")
        self.assertIn("BLok Live", page.text)
        self.assertIn("Buka BLok", page.text)
        self.assertIn("Ambil snapshot live", page.text)

    def test_live_snapshot_get_without_file(self) -> None:
        r = self.client.get("/dashboard/api/blok/live-snapshot")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertIn("status", data)
        self.assertIn("credentials", data)

    def test_live_snapshot_post_requires_credentials(self) -> None:
        with mock.patch.dict(
            os.environ,
            {"BLOK_USERNAME": "", "BLOK_PASSWORD": "", "DASHBOARD_TOKEN": ""},
            clear=False,
        ), mock.patch(
            "berichtsheft.credentials.get_credential", return_value=None
        ):
            r = self.client.post("/dashboard/api/blok/live-snapshot")
            self.assertEqual(r.status_code, 400)

    def test_live_snapshot_post_mocked_success(self) -> None:
        fake = {
            "ok": True,
            "logged_in": True,
            "status": "logged_in",
            "error": None,
            "image_url": "/dashboard/blok-live/latest.png",
            "image_path": "output/blok_live/latest.png",
            "taken_at": "2026-09-08T00:00:00+00:00",
        }
        with mock.patch.dict(
            os.environ,
            {
                "BLOK_USERNAME": "testuser",
                "BLOK_PASSWORD": "testpass",
                "DASHBOARD_TOKEN": "",
            },
            clear=False,
        ), mock.patch(
            "berichtsheft.credentials.get_credential",
            return_value=("testuser", "testpass"),
        ), mock.patch(
            "berichtsheft.dashboard.take_live_snapshot", return_value=fake
        ):
            r = self.client.post("/dashboard/api/blok/live-snapshot")
            self.assertEqual(r.status_code, 200, r.text)
            data = r.json()
            self.assertTrue(data["logged_in"])
            self.assertEqual(data["image_url"], "/dashboard/blok-live/latest.png")
            self.assertIn("credentials", data)

    def test_bots_panel_reports_control_without_token(self) -> None:
        fake_identity = {"ok": True, "username": "berichtsheft_azubi_bot", "name": "Berichtsheft"}
        with mock.patch(
            "berichtsheft.telegram_control.telegram_get_me", return_value=fake_identity
        ), mock.patch(
            "berichtsheft.telegram_control.bot_process_alive", return_value=True
        ), mock.patch.dict(
            os.environ,
            {"TELEGRAM_BOT_TOKEN": "1234567890:TESTTOKENVALUE", "DASHBOARD_TOKEN": ""},
            clear=False,
        ):
            r = self.client.get("/dashboard/api/bots")
            self.assertEqual(r.status_code, 200, r.text)
            data = r.json()
            tg = data["telegram"]
            self.assertTrue(data["ok"])
            self.assertTrue(tg["token_present"])
            self.assertTrue(tg["online"])
            self.assertTrue(tg["process_alive"])
            self.assertEqual(tg["username"], "berichtsheft_azubi_bot")
            self.assertIn("status", tg["safe_commands"])
            self.assertIn("/dashboard", tg["control_note"])
            self.assertNotIn("chat_id", tg)
            blob = json.dumps(data)
            self.assertNotIn("TESTTOKENVALUE", blob)
            self.assertNotIn("TELEGRAM_BOT_TOKEN", blob)
            page = self.client.get("/dashboard")
            self.assertIn("Kontrol Telegram ada di dashboard worker ini", page.text)
            self.assertIn("/dashboard/api/bots/telegram/command", self.client.get("/dashboard/static/app.js").text)

    def test_telegram_status_command_local_reply(self) -> None:
        with mock.patch(
            "berichtsheft.telegram_control.send_telegram_text",
            return_value={"ok": False, "error": "Chat Telegram belum tersimpan. Kirim /start ke bot, lalu Refresh."},
        ):
            r = self.client.post(
                "/dashboard/api/bots/telegram/command",
                json={"command": "status", "reply_telegram": True},
            )
            self.assertEqual(r.status_code, 200, r.text)
            data = r.json()
            self.assertTrue(data["ok"])
            self.assertEqual(data["command"], "status")
            self.assertIn("Tanggal:", data["reply"])
            self.assertFalse(data["telegram_sent"])
            self.assertIn("Chat Telegram belum tersimpan", data["telegram_error"])
            self.assertNotIn("token", json.dumps(data).lower())

    def test_telegram_unsafe_command_rejected(self) -> None:
        r = self.client.post(
            "/dashboard/api/bots/telegram/command",
            json={"command": "ok", "reply_telegram": False},
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn("perintah aman", r.json()["detail"])

    def test_telegram_command_requires_dashboard_token(self) -> None:
        os.environ["DASHBOARD_TOKEN"] = "secret-test"
        try:
            r = self.client.post(
                "/dashboard/api/bots/telegram/command",
                json={"command": "status", "reply_telegram": False},
            )
            self.assertEqual(r.status_code, 401)
            r2 = self.client.post(
                "/dashboard/api/bots/telegram/command",
                json={"command": "status", "reply_telegram": False},
                headers={"X-Dashboard-Token": "secret-test"},
            )
            self.assertEqual(r2.status_code, 200, r2.text)
        finally:
            os.environ["DASHBOARD_TOKEN"] = ""


if __name__ == "__main__":
    unittest.main()
