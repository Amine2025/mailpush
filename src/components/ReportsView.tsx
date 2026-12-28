import { useMemo, useState } from 'react';
import { Clock, Download, ExternalLink, TrendingUp } from 'lucide-react';
import {
  buildCsvReport,
  computeActivityReport,
  type ReportPeriod,
} from '../lib/analytics';
import type { CrmContact, TrackedEmail, TrackingEvent } from '../lib/types';

interface ReportsViewProps {
  emails: TrackedEmail[];
  events: TrackingEvent[];
  contacts: CrmContact[];
}

export function ReportsView({ emails, events, contacts }: ReportsViewProps) {
  const [period, setPeriod] = useState<ReportPeriod>('30d');

  const report = useMemo(
    () => computeActivityReport({ emails, events, contacts, period }),
    [emails, events, contacts, period],
  );

  const periodEmails = useMemo(() => {
    const days = period === '7d' ? 7 : period === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 86_400_000;
    return emails.filter((e) => {
      const t = Date.parse(e.sentAt);
      return Number.isFinite(t) && t >= cutoff;
    });
  }, [emails, period]);

  const handleExportCsv = () => {
    const csv = buildCsvReport(periodEmails);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mailpulse-rapport-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const maxDailySent = Math.max(1, ...report.series.map((d) => Math.max(d.sent, d.opened)));
  const maxHourlyOpens = Math.max(1, ...report.hourlyOpens.map((h) => h.opens));

  // For 30d/90d series, thin out x-axis labels cleanly
  const labelStride = period === '7d' ? 1 : period === '30d' ? 5 : 15;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Rapports d&apos;activité hebdomadaires &amp; mensuels
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Performance réelle de vos envois, créneaux horaires d&apos;ouverture et export tableur
            CSV
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: '7d', label: '7 jours' },
                { id: '30d', label: '30 jours' },
                { id: '90d', label: '90 jours' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  period === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={periodEmails.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Exporter CSV ({periodEmails.length})
          </button>
        </div>
      </div>

      {/* 4-Column Flat KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">E-mails envoyés</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {report.totalSent}
          </p>
          <p className="mt-1 text-xs text-slate-500">Sur la période sélectionnée</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Taux d&apos;ouverture</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {report.openRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {report.uniqueOpened} e-mail{report.uniqueOpened > 1 ? 's' : ''} ouvert
            {report.uniqueOpened > 1 ? 's' : ''}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Clics &amp; Réponses</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {report.clickRate}% / {report.replyRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {report.uniqueClicked} cliqué{report.uniqueClicked > 1 ? 's' : ''} · {report.totalReplied}{' '}
            réponse{report.totalReplied > 1 ? 's' : ''}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Meilleur créneau</p>
          <p className="mt-1.5 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {report.bestHourLabel}
          </p>
          <p className="mt-1 text-xs text-slate-500">Pic d&apos;ouvertures constaté</p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Daily Sent vs Opened Bar Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <TrendingUp className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                Volume d&apos;envois et d&apos;ouvertures
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Comparaison journalière sur les {period === '7d' ? '7' : period === '30d' ? '30' : '90'} derniers jours
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-slate-300" />
                Envoyés
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
                Ouverts
              </span>
            </div>
          </div>

          <div className="mt-5">
            <svg
              viewBox="0 0 640 210"
              className="h-52 w-full"
              role="img"
              aria-label="Graphique quotidien des e-mails envoyés et ouverts"
            >
              {[0, 0.5, 1].map((ratio) => {
                const y = 175 - ratio * 150;
                const val = Math.round(maxDailySent * ratio);
                return (
                  <g key={ratio}>
                    <line x1="28" x2="632" y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
                    <text
                      x="22"
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {report.series.map((pt, idx) => {
                const slotW = 600 / report.series.length;
                const x = 30 + idx * slotW;
                const barW = Math.max(2, Math.min(18, slotW * 0.42));
                const sentH = (pt.sent / maxDailySent) * 150;
                const openH = (pt.opened / maxDailySent) * 150;
                const showLabel =
                  idx % labelStride === 0 || idx === report.series.length - 1;

                return (
                  <g key={pt.dateKey}>
                    <rect
                      x={x + slotW * 0.1}
                      y={175 - sentH}
                      width={barW}
                      height={Math.max(pt.sent > 0 ? 2 : 0, sentH)}
                      rx="2"
                      fill="#cbd5e1"
                    >
                      <title>{`${pt.label} : ${pt.sent} envoyé(s)`}</title>
                    </rect>
                    <rect
                      x={x + slotW * 0.1 + barW + 1}
                      y={175 - openH}
                      width={barW}
                      height={Math.max(pt.opened > 0 ? 2 : 0, openH)}
                      rx="2"
                      fill="#059669"
                    >
                      <title>{`${pt.label} : ${pt.opened} ouvert(s)`}</title>
                    </rect>
                    {showLabel && (
                      <text
                        x={x + slotW / 2}
                        y="196"
                        textAnchor="middle"
                        className="fill-slate-500 text-[10px] font-mono"
                      >
                        {pt.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Hourly Distribution Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div>
            <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Clock className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              Ouvertures par heure de la journée
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Identifiez l&apos;heure optimale pour programmer vos prochains e-mails
            </p>
          </div>

          <div className="mt-5">
            <svg
              viewBox="0 0 420 210"
              className="h-52 w-full"
              role="img"
              aria-label="Distribution horaire des ouvertures d'e-mails"
            >
              {report.hourlyOpens.map((bucket) => {
                const slotW = 400 / 24;
                const x = 10 + bucket.hour * slotW;
                const h = (bucket.opens / maxHourlyOpens) * 150;
                const isPeak = bucket.opens > 0 && bucket.opens === maxHourlyOpens;
                return (
                  <g key={bucket.hour}>
                    <rect
                      x={x + 2}
                      y={175 - h}
                      width={Math.max(4, slotW - 4)}
                      height={Math.max(bucket.opens > 0 ? 3 : 1, h)}
                      rx="2"
                      fill={
                        bucket.opens === 0
                          ? '#f1f5f9'
                          : isPeak
                            ? '#059669'
                            : '#0f172a'
                      }
                    >
                      <title>{`${bucket.label} : ${bucket.opens} ouverture(s)`}</title>
                    </rect>
                    {bucket.hour % 4 === 0 && (
                      <text
                        x={x + slotW / 2}
                        y="196"
                        textAnchor="middle"
                        className="fill-slate-500 text-[10px] font-mono"
                      >
                        {bucket.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      </div>

      {/* Bottom Tables: Top Engaged Contacts & Top Clicked Links */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-bold text-slate-900">Contacts les plus engagés</h3>
          </div>
          {report.topContacts.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-slate-500">
              Aucune donnée sur cette période.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 font-semibold text-slate-500">
                    <th className="px-5 py-2.5">Contact</th>
                    <th className="px-3 py-2.5 text-right">Envoyés</th>
                    <th className="px-3 py-2.5 text-right">Ouvertures</th>
                    <th className="px-3 py-2.5 text-right">Clics</th>
                    <th className="px-5 py-2.5 text-right">Réponse</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.topContacts.map((c) => (
                    <tr key={c.email}>
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">{c.name || c.email}</p>
                        {c.name && <p className="text-slate-400">{c.email}</p>}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                        {c.sent}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700">
                        {c.opens}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                        {c.clicks}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {c.replied ? (
                          <span className="font-semibold text-emerald-700">Oui</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-bold text-slate-900">Liens les plus cliqués</h3>
          </div>
          {report.topLinks.length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-slate-500">
              Aucun clic enregistré sur cette période.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {report.topLinks.map((lk) => (
                <li key={lk.url} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                  <a
                    href={lk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 items-center gap-1.5 font-mono text-slate-700 hover:text-emerald-700"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="truncate">{lk.url}</span>
                  </a>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                    {lk.clicks} clic{lk.clicks > 1 ? 's' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
