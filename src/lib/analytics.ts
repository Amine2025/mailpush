import type {
  CrmContact,
  TrackedEmail,
  TrackingEvent,
} from './types.ts';

export type ReportPeriod = '7d' | '30d' | '90d';

export interface DailySeriesPoint {
  dateKey: string; // YYYY-MM-DD
  label: string;
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
}

export interface HourlyBucket {
  hour: number; // 0..23
  label: string;
  opens: number;
}

export interface ActivityReport {
  period: ReportPeriod;
  totalSent: number;
  uniqueOpened: number;
  uniqueClicked: number;
  totalReplied: number;
  openRate: number;
  clickRate: number;
  replyRate: number;
  series: DailySeriesPoint[];
  hourlyOpens: HourlyBucket[];
  bestHourLabel: string;
  topContacts: Array<{
    email: string;
    name: string;
    sent: number;
    opens: number;
    clicks: number;
    replied: boolean;
  }>;
  topLinks: Array<{
    url: string;
    clicks: number;
  }>;
}

/**
 * Parses a comma/semicolon/newline separated list of recipient emails into deduplicated valid addresses.
 */
export function parseRecipientList(raw: string): {
  valid: string[];
  invalid: string[];
} {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const tokens = (raw || '')
    .split(/[\n,;]+/)
    .map((t) => {
      const trimmed = t.trim();
      const angle = trimmed.match(/<([^<>]+)>/);
      return (angle ? angle[1] : trimmed).trim().toLowerCase();
    })
    .filter(Boolean);

  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    if (emailRegex.test(token)) {
      valid.push(token);
    } else {
      invalid.push(token);
    }
  }

  return { valid, invalid };
}

/**
 * Computes weekly (7d), monthly (30d), or quarterly (90d) activity metrics and time series from real tracked emails & events.
 */
export function computeActivityReport(params: {
  emails: TrackedEmail[];
  events: TrackingEvent[];
  contacts?: CrmContact[];
  period: ReportPeriod;
  nowMs?: number;
}): ActivityReport {
  const days = params.period === '7d' ? 7 : params.period === '30d' ? 30 : 90;
  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs = nowMs - days * 86_400_000;

  const periodEmails = params.emails.filter((e) => {
    const t = Date.parse(e.sentAt);
    return Number.isFinite(t) && t >= cutoffMs && t <= nowMs + 60_000;
  });

  const periodEvents = params.events.filter((ev) => {
    const t = Date.parse(ev.createdAt);
    return Number.isFinite(t) && t >= cutoffMs && t <= nowMs + 60_000;
  });

  // Build continuous day buckets
  const bucketMap = new Map<string, DailySeriesPoint>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    bucketMap.set(key, {
      dateKey: key,
      label,
      sent: 0,
      opened: 0,
      clicked: 0,
      replied: 0,
    });
  }

  const contactAgg = new Map<
    string,
    { email: string; name: string; sent: number; opens: number; clicks: number; replied: boolean }
  >();
  const linkAgg = new Map<string, number>();

  for (const e of periodEmails) {
    const key = e.sentAt.slice(0, 10);
    const pt = bucketMap.get(key);
    if (pt) {
      pt.sent += 1;
      if (e.openCount > 0) pt.opened += 1;
      if (e.clickCount > 0) pt.clicked += 1;
      if (e.repliedAt) pt.replied += 1;
    }

    const rKey = e.recipientEmail.toLowerCase();
    const cur = contactAgg.get(rKey) ?? {
      email: rKey,
      name: e.recipientName || '',
      sent: 0,
      opens: 0,
      clicks: 0,
      replied: false,
    };
    cur.sent += 1;
    cur.opens += e.openCount;
    cur.clicks += e.clickCount;
    if (e.repliedAt) cur.replied = true;
    if (!cur.name && e.recipientName) cur.name = e.recipientName;
    contactAgg.set(rKey, cur);

    for (const lk of e.links ?? []) {
      if (lk.clickCount > 0) {
        linkAgg.set(lk.targetUrl, (linkAgg.get(lk.targetUrl) ?? 0) + lk.clickCount);
      }
    }
  }

  // Hourly engagement distribution from real open events
  const hourlyCounts = new Array<number>(24).fill(0);
  for (const ev of periodEvents) {
    if (ev.eventType === 'open') {
      const h = new Date(ev.createdAt).getHours();
      if (h >= 0 && h < 24) hourlyCounts[h] += 1;
    }
  }

  const hourlyOpens: HourlyBucket[] = hourlyCounts.map((opens, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}h`,
    opens,
  }));

  let bestHour = -1;
  let maxHourOpens = 0;
  for (const b of hourlyOpens) {
    if (b.opens > maxHourOpens) {
      maxHourOpens = b.opens;
      bestHour = b.hour;
    }
  }

  const totalSent = periodEmails.length;
  const uniqueOpened = periodEmails.filter((e) => e.openCount > 0).length;
  const uniqueClicked = periodEmails.filter((e) => e.clickCount > 0).length;
  const totalReplied = periodEmails.filter((e) => Boolean(e.repliedAt)).length;

  const topContacts = Array.from(contactAgg.values())
    .sort((a, b) => b.opens + b.clicks * 2 - (a.opens + a.clicks * 2) || b.sent - a.sent)
    .slice(0, 8);

  const topLinks = Array.from(linkAgg.entries())
    .map(([url, clicks]) => ({ url, clicks }))
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 8);

  return {
    period: params.period,
    totalSent,
    uniqueOpened,
    uniqueClicked,
    totalReplied,
    openRate: totalSent > 0 ? Math.round((uniqueOpened / totalSent) * 100) : 0,
    clickRate: totalSent > 0 ? Math.round((uniqueClicked / totalSent) * 100) : 0,
    replyRate: totalSent > 0 ? Math.round((totalReplied / totalSent) * 100) : 0,
    series: Array.from(bucketMap.values()),
    hourlyOpens,
    bestHourLabel:
      bestHour >= 0
        ? `${String(bestHour).padStart(2, '0')}h00 – ${String((bestHour + 1) % 24).padStart(2, '0')}h00`
        : 'Données insuffisantes',
    topContacts,
    topLinks,
  };
}

/**
 * Escapes a CSV cell safely and neutralizes spreadsheet formula injection (=, +, -, @).
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[;"\n\r,]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates a French Excel-compatible UTF-8 BOM CSV export of tracked emails for a report period.
 */
export function buildCsvReport(emails: TrackedEmail[]): string {
  const header = [
    'Date envoi',
    'Expéditeur',
    'Destinataire',
    'Nom',
    'Objet',
    'Groupe',
    'Ouvertures',
    'Première ouverture',
    'Clics',
    'Répondu le',
  ];

  const rows = emails.map((e) =>
    [
      e.sentAt,
      e.senderEmail,
      e.recipientEmail,
      e.recipientName,
      e.subject,
      e.groupId ? 'Oui' : 'Non',
      e.openCount,
      e.firstOpenedAt ?? '',
      e.clickCount,
      e.repliedAt ?? '',
    ]
      .map(escapeCsvCell)
      .join(';'),
  );

  return `\uFEFF${header.join(';')}\r\n${rows.join('\r\n')}`;
}

export function formatDurationFr(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} min ${rem} s` : `${m} min`;
}
