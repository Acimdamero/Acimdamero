# Edtime Sync Dashboard

Private web dashboard for edtime queue + schedule status.

- Auth: Grok Build sign-in (private app — only you)
- Data: `HUB_WEBHOOK_URL` Apps Script webhook
- Local: `npm run dev` → http://127.0.0.1:3456

Bind secret `HUB_WEBHOOK_URL` in Apps → App Secrets before expecting live Sheet data.
