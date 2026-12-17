export type PendingCommand = {
  row: number;
  id: string;
  device: string;
  command: string;
  args: string;
};

export type ScheduleRow = {
  id?: string;
  date?: string;
  start_time?: string;
  end_time?: string;
  shift_code?: string;
  break_minutes?: string | number;
  location?: string;
  status?: string;
  source?: string;
  hours_worked?: number;
  notes?: string;
};

export type EdtimeSnapshot = {
  ok: boolean;
  sample: boolean;
  webhookConfigured: boolean;
  fetchedAt: string;
  pending: PendingCommand[];
  schedule: ScheduleRow[];
  tabsReady: boolean;
  error?: string;
};

const SAMPLE: EdtimeSnapshot = {
  ok: true,
  sample: true,
  webhookConfigured: false,
  fetchedAt: new Date().toISOString(),
  pending: [
    {
      row: 5,
      id: "004",
      device: "iphone",
      command: "edtime-fetch",
      args: "week=current",
    },
  ],
  schedule: [
    {
      date: "2026-12-15",
      start_time: "08:00",
      end_time: "16:30",
      shift_code: "SpV",
      status: "planned",
      hours_worked: 8,
      source: "sample",
    },
  ],
  tabsReady: true,
};

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    redirect: "follow",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function loadEdtimeSnapshot(): Promise<EdtimeSnapshot> {
  const webhook = (process.env.HUB_WEBHOOK_URL || "").trim().replace(/\/$/, "");
  if (!webhook) {
    return { ...SAMPLE, fetchedAt: new Date().toISOString() };
  }

  try {
    const [poll, exportData, setup] = await Promise.all([
      fetchJson(`${webhook}?device=iphone`) as Promise<{ pending?: PendingCommand[] }>,
      fetchJson(`${webhook}?action=cursor-edtime-export`) as Promise<{
        schedule?: ScheduleRow[];
        exported_at?: string;
      }>,
      fetchJson(`${webhook}?action=setup-edtime`) as Promise<{ ok?: boolean }>,
    ]);

    return {
      ok: true,
      sample: false,
      webhookConfigured: true,
      fetchedAt: exportData.exported_at || new Date().toISOString(),
      pending: Array.isArray(poll.pending) ? poll.pending : [],
      schedule: Array.isArray(exportData.schedule) ? exportData.schedule : [],
      tabsReady: Boolean(setup.ok),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "fetch failed";
    return {
      ...SAMPLE,
      ok: false,
      sample: true,
      webhookConfigured: true,
      fetchedAt: new Date().toISOString(),
      error: message,
    };
  }
}
