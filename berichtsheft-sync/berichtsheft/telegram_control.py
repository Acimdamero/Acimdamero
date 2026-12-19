"""Dashboard control for the live Telegram bot — no token in responses."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any

import httpx

from berichtsheft.config_loader import ROOT, load_dotenv

SAFE_COMMANDS = ("status", "help", "menu", "lampiran", "foto")
STATE_FILE = ROOT / "data" / "telegram_bot_state.json"
CHAT_ID_FILE = ROOT / "data" / "telegram_chat_id.txt"
BOT_PID_FILE = ROOT / "logs" / "bot.pid"


def redact_secrets(text: str) -> str:
    """Strip bot token and dashboard token from any error or log text."""
    load_dotenv()
    out = str(text or "")
    for key in ("TELEGRAM_BOT_TOKEN", "DASHBOARD_TOKEN", "GEMINI_API_KEY", "BLOK_PASSWORD"):
        secret = os.environ.get(key, "").strip()
        if secret:
            out = out.replace(secret, "[redacted]")
    return out


def _bot_token() -> str:
    load_dotenv()
    return os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()


def saved_chat_id() -> int | None:
    if not CHAT_ID_FILE.is_file():
        return None
    try:
        return int(CHAT_ID_FILE.read_text(encoding="utf-8").strip())
    except ValueError:
        return None


def bot_process_alive() -> bool:
    if not BOT_PID_FILE.is_file():
        return False
    try:
        pid = int(BOT_PID_FILE.read_text(encoding="utf-8").strip())
    except ValueError:
        return False
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def telegram_get_me() -> dict[str, Any]:
    """Call getMe. Never include the token in the returned dict."""
    token = _bot_token()
    if not token or token.startswith("your_") or len(token) < 20:
        return {"ok": False, "error": "TELEGRAM_BOT_TOKEN belum diisi"}
    try:
        r = httpx.get(
            f"https://api.telegram.org/bot{token}/getMe",
            timeout=15,
        )
        data = r.json()
    except Exception as e:  # noqa: BLE001 — surface a redacted status only
        return {"ok": False, "error": redact_secrets(str(e))}
    if not data.get("ok"):
        return {
            "ok": False,
            "error": redact_secrets(str(data.get("description") or "getMe gagal")),
        }
    bot = data.get("result") or {}
    return {
        "ok": True,
        "username": bot.get("username"),
        "name": bot.get("first_name"),
    }


def read_last_state() -> dict[str, Any] | None:
    if not STATE_FILE.is_file():
        return None
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    return {
        "command": data.get("command"),
        "reply": data.get("reply"),
        "source": data.get("source"),
        "ok": data.get("ok"),
        "at": data.get("at"),
        "telegram_sent": data.get("telegram_sent"),
    }


def write_last_state(
    *,
    command: str,
    reply: str,
    source: str,
    ok: bool = True,
    telegram_sent: bool | None = None,
) -> dict[str, Any]:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    previous = read_last_state() or {}
    kept_command = command
    kept_reply = reply
    if command == "reply" and previous.get("command") and previous.get("command") != "reply":
        kept_command = str(previous.get("command"))
    if not reply and previous.get("reply"):
        kept_reply = str(previous.get("reply"))
    payload = {
        "command": kept_command,
        "reply": (kept_reply or "")[:4000],
        "source": source,
        "ok": ok,
        "telegram_sent": telegram_sent,
        "at": datetime.now(timezone.utc).isoformat(),
    }
    STATE_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload


def local_day_status() -> dict[str, Any]:
    """Same fields as GET /status, read from the worker DB."""
    try:
        from berichtsheft import db, orchestrator

        iso = orchestrator.today_iso()
        conn = db.connect()
        db.init_schema(conn)
        shift = db.get_shift(conn, iso)
        logs = db.work_logs_for_date(conn, iso)
        draft = db.get_draft(conn, iso)
        approval = db.get_approval(conn, iso)
        attachments = db.attachments_for_date(conn, iso)
        conn.close()
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": redact_secrets(str(e))}
    return {
        "ok": True,
        "date": iso,
        "has_shift": shift is not None,
        "log_count": len(logs),
        "attachment_count": len(attachments),
        "draft_status": draft["status"] if draft else None,
        "approval": approval["status"] if approval else None,
    }


def local_attachments() -> dict[str, Any]:
    from berichtsheft import db, orchestrator

    iso = orchestrator.today_iso()
    conn = db.connect()
    db.init_schema(conn)
    rows = db.attachments_for_date(conn, iso)
    conn.close()
    return {
        "date": iso,
        "attachments": [
            {
                "id": r["id"],
                "path": r["path"],
                "caption": r["caption"],
                "vision_mode": r["vision_mode"],
                "blok_status": r["blok_status"],
                "blok_filename": r["blok_filename"],
                "created_at": r["created_at"],
            }
            for r in rows
        ],
    }


def format_status_reply(data: dict[str, Any]) -> str:
    return (
        f"Tanggal: {data.get('date')}\n"
        f"Shift: {data.get('has_shift')}\n"
        f"Log: {data.get('log_count')}\n"
        f"Foto: {data.get('attachment_count', 0)}\n"
        f"Draft: {data.get('draft_status')}\n"
        f"Approval: {data.get('approval')}"
    )


def _format_lampiran(data: dict[str, Any]) -> str:
    from berichtsheft.telegram_bot import _format_lampiran as fmt

    return fmt(data)


def _help_reply() -> str:
    from berichtsheft.telegram_bot import _help_text

    return _help_text(0).split("🆔 User ID")[0].strip()


def _foto_reply() -> str:
    return (
        "📷 Kirim foto + caption:\n\n"
        "• stichpunkte / kegiatan → Stichpunkte DE\n"
        "• berufsschule / schule → laporan sekolah rinci\n"
        "• edtime / jadwal → extract JSON shift\n"
        "• lampiran / anhang → deskripsi untuk lampiran\n\n"
        "Setelah foto: /lampirkan ID untuk upload ke BLok.\n"
        "Video belum didukung."
    )


def send_telegram_text(text: str, *, with_menu: bool = True) -> dict[str, Any]:
    """Send a bot reply to the saved chat. Token stays on the server."""
    token = _bot_token()
    chat_id = saved_chat_id()
    if not token:
        return {"ok": False, "error": "TELEGRAM_BOT_TOKEN belum diisi"}
    if chat_id is None:
        return {
            "ok": False,
            "error": "Chat Telegram belum tersimpan. Kirim /start ke bot, lalu Refresh.",
        }
    payload: dict[str, Any] = {"chat_id": chat_id, "text": (text or "")[:4000]}
    if with_menu:
        from berichtsheft.telegram_bot import _main_menu_keyboard

        payload["reply_markup"] = _main_menu_keyboard()
    try:
        r = httpx.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json=payload,
            timeout=30,
        )
        data = r.json()
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": redact_secrets(str(e))}
    if not data.get("ok"):
        return {
            "ok": False,
            "error": redact_secrets(str(data.get("description") or "sendMessage gagal")),
        }
    return {"ok": True}


def build_safe_reply(command: str) -> str:
    cmd = command.lstrip("/").strip().lower()
    if cmd == "status":
        status = local_day_status()
        if not status.get("ok"):
            raise RuntimeError(status.get("error") or "status gagal")
        return format_status_reply(status)
    if cmd == "help":
        return _help_reply()
    if cmd == "menu":
        return (
            "☰ Menu Berichtsheft.\n"
            "Tombol di bawah chat siap dipakai.\n"
            "Atau ketuk ☰ di samping kolom ketik."
        )
    if cmd == "lampiran":
        try:
            return _format_lampiran(local_attachments())
        except Exception as e:  # noqa: BLE001
            raise RuntimeError(redact_secrets(str(e))) from e
    if cmd == "foto":
        return _foto_reply()
    raise ValueError(f"Perintah tidak aman atau tidak dikenal: {command}")


def run_safe_command(command: str, *, reply_telegram: bool = True) -> dict[str, Any]:
    cmd = (command or "").lstrip("/").strip().lower()
    if cmd not in SAFE_COMMANDS:
        raise ValueError(
            "Hanya perintah aman yang bisa dijalankan dari dashboard: "
            + ", ".join(SAFE_COMMANDS)
        )
    reply = build_safe_reply(cmd)
    telegram_sent = False
    telegram_error = None
    if reply_telegram:
        sent = send_telegram_text(reply, with_menu=True)
        telegram_sent = bool(sent.get("ok"))
        if not telegram_sent:
            telegram_error = sent.get("error")
        elif cmd == "menu":
            token = _bot_token()
            chat_id = saved_chat_id()
            if token and chat_id is not None:
                from berichtsheft.telegram_bot import register_bot_commands

                register_bot_commands(token)
    state = write_last_state(
        command=cmd,
        reply=reply,
        source="dashboard",
        ok=True,
        telegram_sent=telegram_sent if reply_telegram else None,
    )
    return {
        "ok": True,
        "command": cmd,
        "reply": reply,
        "reply_telegram": reply_telegram,
        "telegram_sent": telegram_sent if reply_telegram else None,
        "telegram_error": telegram_error,
        "chat_id_saved": saved_chat_id() is not None,
        "last_state": state,
        "local_status": local_day_status() if cmd == "status" else None,
    }


def telegram_dashboard_snapshot() -> dict[str, Any]:
    from berichtsheft.telegram_bot import BOT_COMMANDS, MENU_ACTIONS

    token_present = bool(_bot_token())
    chat_saved = saved_chat_id() is not None
    process_alive = bot_process_alive()
    identity = telegram_get_me() if token_present else {"ok": False, "error": "token missing"}
    api_ok = bool(identity.get("ok"))
    online = bool(token_present and process_alive and api_ok)
    last_state = read_last_state()
    local_status = local_day_status()
    username = identity.get("username")
    hint = "Buka Telegram → cari bot Anda → /start"
    if username:
        hint = f"Buka Telegram → @{username} → /start"
    if not chat_saved:
        hint += ". Chat belum tersimpan, jadi dashboard belum bisa mengirim balasan ke Telegram."
    return {
        "token_present": token_present,
        "chat_id_saved": chat_saved,
        "online": online,
        "process_alive": process_alive,
        "api_ok": api_ok,
        "username": username,
        "bot_name": identity.get("name"),
        "identity_error": None if api_ok else identity.get("error"),
        "commands": BOT_COMMANDS,
        "menu_buttons": list(MENU_ACTIONS.keys()),
        "safe_commands": list(SAFE_COMMANDS),
        "open_hint": hint,
        "docs": "docs/TELEGRAM.md",
        "control_path": "/dashboard",
        "control_note": (
            "Kontrol Telegram ada di dashboard worker ini (/dashboard), panel Bots. "
            "Halaman publik grok.bot hanya menyimpan catatan di browser dan tidak terhubung ke bot."
        ),
        "last_state": last_state,
        "local_status": local_status,
    }
