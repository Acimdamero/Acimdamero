import { headers } from "next/headers";
import { getIdentity } from "../cursor/identity";
import { loadEdtimeSnapshot } from "../lib/edtime";

export const dynamic = "force-dynamic";

function formatWhen(iso: string) {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Berlin",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default async function Page() {
  const h = await headers();
  const req = new Request("http://localhost", {
    headers: Object.fromEntries(h.entries()),
  });
  const viewer = await getIdentity(req);
  const snapshot = await loadEdtimeSnapshot();

  const email =
    viewer.verified && viewer.kind === "person"
      ? viewer.email || "signed in"
      : "Dev Viewer (simulated)";
  const name =
    viewer.verified && viewer.kind === "person" ? viewer.name || email : "Dev Viewer";

  const pendingCount = snapshot.pending.length;
  const scheduleCount = snapshot.schedule.length;
  const systemOk = snapshot.ok && snapshot.tabsReady;

  return (
    <main>
      <header className="top">
        <div>
          <p className="sub">Private · hanya akun Grok Build Anda</p>
          <h1 className="brand">Edtime Sync</h1>
          <p className="sub">Antrian iPhone · jadwal Sheet · status webhook</p>
        </div>
        <div className="viewer">
          <div>
            Signed in as <strong>{name}</strong>
          </div>
          <div className="mono">{email}</div>
        </div>
      </header>

      <section className="grid" aria-label="Ringkasan status">
        <article className="stat">
          <div className="label">Sistem</div>
          <div className="value">
            <span className={`pill ${systemOk ? "ok" : "bad"}`}>
              {systemOk ? "online" : "error"}
            </span>
          </div>
        </article>
        <article className="stat">
          <div className="label">Pending queue</div>
          <div className="value">{pendingCount}</div>
        </article>
        <article className="stat">
          <div className="label">Jadwal tersimpan</div>
          <div className="value">{scheduleCount}</div>
        </article>
      </section>

      <div style={{ marginTop: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {snapshot.sample ? (
          <span className="pill sample">sample data — bind HUB_WEBHOOK_URL</span>
        ) : (
          <span className="pill ok">live webhook</span>
        )}
        {snapshot.webhookConfigured ? (
          <span className="pill ok">webhook configured</span>
        ) : (
          <span className="pill warn">webhook belum di-bind</span>
        )}
        {snapshot.tabsReady ? (
          <span className="pill ok">tabs ready</span>
        ) : (
          <span className="pill warn">tabs unknown</span>
        )}
        {snapshot.error ? <span className="pill bad">{snapshot.error}</span> : null}
      </div>

      <section className="panel">
        <h2>Antrian iPhone (pending)</h2>
        {snapshot.pending.length === 0 ? (
          <p className="empty">Tidak ada perintah pending — antrian bersih.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Command</th>
                  <th>Args</th>
                  <th>Row</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.pending.map((row) => (
                  <tr key={`${row.id}-${row.row}`}>
                    <td className="mono">{row.id}</td>
                    <td>{row.command}</td>
                    <td className="mono">{row.args || "—"}</td>
                    <td className="mono">{row.row}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>EdtimeSchedule → Cursor export</h2>
        {snapshot.schedule.length === 0 ? (
          <p className="empty">
            Belum ada jadwal di Sheet. Jalankan Shortcut{" "}
            <strong>Hub — edtime Fetch</strong> di iPhone, lalu refresh.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Mulai</th>
                  <th>Selesai</th>
                  <th>Kode</th>
                  <th>Jam</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.schedule.map((row, i) => (
                  <tr key={`${row.date}-${row.start_time}-${i}`}>
                    <td>{row.date || "—"}</td>
                    <td className="mono">{row.start_time || "—"}</td>
                    <td className="mono">{row.end_time || "—"}</td>
                    <td>{row.shift_code || "—"}</td>
                    <td className="mono">
                      {row.hours_worked != null ? String(row.hours_worked) : "—"}
                    </td>
                    <td>{row.status || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <footer className="footer">
        <span>Updated {formatWhen(snapshot.fetchedAt)} (Berlin)</span>
        <a
          href="https://docs.google.com/spreadsheets/d/1so9zekw-afSOueqYLNpSl-gfStJc8FsyOknW3QDt5pM/edit"
          target="_blank"
          rel="noreferrer"
        >
          Buka Google Sheet
        </a>
        <span>Refresh halaman untuk data terbaru</span>
      </footer>
    </main>
  );
}
