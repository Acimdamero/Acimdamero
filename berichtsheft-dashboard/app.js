(() => {
  const TITLES = {
    overview: "Overview",
    hari: "Hari & BLok",
    katalog: "Katalog / Abteilung",
    shifts: "Jadwal",
    school: "Sekolah",
  };
  const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const pill = document.getElementById("status-pill");
  const title = document.getElementById("panel-title");
  let katalog = { abteilungen: [] };
  let shifts = [];

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function notes() {
    try {
      return JSON.parse(localStorage.getItem("bh-day-notes") || "{}");
    } catch {
      return {};
    }
  }

  function saveNotes(all) {
    localStorage.setItem("bh-day-notes", JSON.stringify(all));
  }

  function iso(d) {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 10);
  }

  function show(name) {
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    document.querySelectorAll("#nav button").forEach((b) => b.classList.remove("active"));
    document.getElementById("panel-" + name).classList.add("active");
    document.querySelector(`#nav button[data-panel="${name}"]`).classList.add("active");
    title.textContent = TITLES[name];
    if (name === "overview") renderOverview();
    if (name === "hari") renderHari();
    if (name === "katalog") renderKatalog();
    if (name === "shifts") renderShifts();
    if (name === "school") renderSchool();
  }

  document.querySelectorAll("#nav button").forEach((b) => {
    b.addEventListener("click", () => show(b.dataset.panel));
  });

  function renderOverview() {
    const codes = katalog.abteilungen.reduce((n, a) => n + (a.codes || []).length, 0);
    const saved = Object.keys(notes()).length;
    const cells = [
      ["Katalog", codes + " kode", "ok"],
      ["Abteilung", String(katalog.abteilungen.length), "ok"],
      ["Jadwal contoh", String(shifts.length) + " hari", "ok"],
      ["Catatan di browser ini", String(saved), saved ? "ok" : "bad"],
      ["Mac / BLok live", "offline", "bad"],
      ["Akses", "akun Grok Build", "ok"],
    ];
    document.getElementById("health-grid").innerHTML = cells
      .map(
        ([label, val, cls]) =>
          `<div class="stat"><div class="label">${esc(label)}</div><div class="value ${cls}">${esc(val)}</div></div>`
      )
      .join("");
    document.getElementById("auth-note").textContent =
      "Mac mati, jadi bot dan isi BLok langsung tidak jalan dari laptop itu. Dashboard ini tetap bisa dibuka. Catatan yang Anda simpan tinggal di browser ini sampai worker online tersambung.";
    pill.textContent = "Katalog siap";
    pill.className = "pill ok";
  }

  function selectedDate() {
    return document.getElementById("hari-date").value || iso(new Date());
  }

  function renderHari() {
    const input = document.getElementById("hari-date");
    if (!input.value) input.value = iso(new Date());
    const d = new Date(input.value + "T12:00:00");
    document.getElementById("hari-weekday").textContent = DAYS[d.getDay()];
    const start = document.getElementById("hari-start").value;
    const end = document.getElementById("hari-end").value;
    document.getElementById("hari-duration").textContent = start && end ? `${start}–${end}` : "";
    const dayNotes = notes()[input.value] || [];
    document.getElementById("hari-logs").innerHTML =
      dayNotes
        .map((n) => `<div class="feed-item"><div class="meta">${esc(n.at)}</div>${esc(n.text)}</div>`)
        .join("") || '<div class="feed-item meta">Belum ada catatan untuk hari ini.</div>';
    document.getElementById("hari-draft").textContent = dayNotes.map((n) => n.text).join("\n\n");
    const groups = [];
    for (const abt of katalog.abteilungen) {
      for (const code of abt.codes || []) {
        const chips = [];
        for (const c of code.conditions || []) {
          const text = (c.texts_de || [])[0] || "";
          if (!text) continue;
          chips.push(
            `<button type="button" class="chip" data-text="${esc(text)}">${esc(c.label_de || c.id)}</button>`
          );
        }
        (code.templates_de || []).slice(0, 2).forEach((t, i) => {
          chips.push(`<button type="button" class="chip" data-text="${esc(t)}">Vorlage ${i + 1}</button>`);
        });
        groups.push(
          `<details><summary>${esc(code.code)} — ${esc(code.name_de || "")}</summary><div class="chips">${chips.join("")}</div></details>`
        );
      }
    }
    document.getElementById("hari-phrases").innerHTML = groups.join("");
  }

  document.getElementById("hari-prev").addEventListener("click", () => shiftDay(-1));
  document.getElementById("hari-next").addEventListener("click", () => shiftDay(1));
  document.getElementById("hari-date").addEventListener("change", renderHari);
  document.getElementById("hari-start").addEventListener("change", renderHari);
  document.getElementById("hari-end").addEventListener("change", renderHari);

  function shiftDay(delta) {
    const input = document.getElementById("hari-date");
    const d = new Date((input.value || iso(new Date())) + "T12:00:00");
    d.setDate(d.getDate() + delta);
    input.value = iso(d);
    renderHari();
  }

  document.getElementById("hari-phrases").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-text]");
    if (!btn) return;
    const box = document.getElementById("hari-composer");
    const text = btn.getAttribute("data-text");
    box.value = box.value ? box.value.trim() + "\n" + text : text;
  });

  document.getElementById("hari-save").addEventListener("click", () => {
    const box = document.getElementById("hari-composer");
    const text = box.value.trim();
    if (!text) return;
    const date = selectedDate();
    const all = notes();
    const start = document.getElementById("hari-start").value;
    const end = document.getElementById("hari-end").value;
    all[date] = all[date] || [];
    all[date].push({ text, at: `${start}–${end}`, saved: new Date().toISOString() });
    saveNotes(all);
    box.value = "";
    renderHari();
  });

  function renderKatalog() {
    const html = katalog.abteilungen
      .map((abt) => {
        const codes = (abt.codes || [])
          .map((c) => {
            const cond = (c.conditions || [])
              .map((x) => `<li><strong>${esc(x.label_de || x.id)}</strong> — ${esc((x.texts_de || [])[0] || "")}</li>`)
              .join("");
            return `<h3>${esc(c.code)} — ${esc(c.name_de || "")}</h3><ul>${cond}</ul>`;
          })
          .join("");
        return `<section class="feed-item"><h2>${esc(abt.blok_name || "Frei")}</h2><p class="hint">${esc(abt.description_de || "")}</p>${codes}</section>`;
      })
      .join("");
    document.getElementById("katalog-view").innerHTML = html;
  }

  function renderShifts() {
    document.getElementById("shifts-view").innerHTML =
      shifts
        .map((s) => {
          const hours = s.start && s.end ? `${s.start}–${s.end}` : "—";
          const tags = (s.tags || []).join(", ");
          return `<div class="feed-item"><div class="meta">${esc(s.date)} · ${esc(s.day_type)} · ${esc(hours)}</div>${esc(tags)}</div>`;
        })
        .join("") || '<div class="feed-item meta">Tidak ada jadwal contoh.</div>';
  }

  function renderSchool() {
    const school = katalog.abteilungen.find((a) => (a.blok_name || "").includes("Schule") || (a.blok_name || "").includes("Beruf"));
    if (!school) {
      document.getElementById("school-view").textContent = "Tidak ada materi sekolah di katalog.";
      return;
    }
    document.getElementById("school-view").innerHTML = (school.codes || [])
      .map((c) => `<section class="feed-item"><h2>${esc(c.name_de)}</h2><ul>${(c.templates_de || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ul></section>`)
      .join("");
  }

  async function boot() {
    const [katRes, shiftRes] = await Promise.all([fetch("./data/katalog.json"), fetch("./data/shifts.json")]);
    katalog = await katRes.json();
    const shiftFile = await shiftRes.json();
    shifts = shiftFile.shifts || [];
    renderOverview();
  }

  boot().catch((err) => {
    pill.textContent = "Gagal memuat katalog";
    pill.className = "pill warn";
    document.getElementById("auth-note").textContent = err.message;
  });
})();
