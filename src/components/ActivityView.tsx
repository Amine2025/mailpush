import { useMemo, useState } from 'react';
import {
  Copy,
  Check,
  ExternalLink,
  Mail,
  MousePointerClick,
  RefreshCw,
  Reply,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { formatDateTimeFr, formatRelativeFr } from '../lib/api';
import type { TrackedEmail, TrackingEvent } from '../lib/types';
import { DoubleCheckIcon } from './BrandMark';

type FilterMode = 'all' | 'opened' | 'unopened' | 'clicked' | 'replied' | 'grouped';

interface ActivityViewProps {
  emails: TrackedEmail[];
  events: TrackingEvent[];
  trackingBaseUrl: string;
  syncingReplies: boolean;
  onSyncReplies: () => void;
  onComposeNew: () => void;
  onFollowUp: (email: TrackedEmail) => void;
  onRequestDelete: (email: TrackedEmail) => void;
}

export function ActivityView({
  emails,
  events,
  trackingBaseUrl,
  syncingReplies,
  onSyncReplies,
  onComposeNew,
  onFollowUp,
  onRequestDelete,
}: ActivityViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedId, setSelectedId] = useState<string | null>(emails[0]?.id ?? null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const total = emails.length;
    const opened = emails.filter((e) => e.openCount > 0).length;
    const clicked = emails.filter((e) => e.clickCount > 0).length;
    const replied = emails.filter((e) => Boolean(e.repliedAt)).length;
    return {
      total,
      opened,
      openRate: total > 0 ? Math.round((opened / total) * 100) : 0,
      clickRate: total > 0 ? Math.round((clicked / total) * 100) : 0,
      replyRate: total > 0 ? Math.round((replied / total) * 100) : 0,
    };
  }, [emails]);

  const groupMembersMap = useMemo(() => {
    const map = new Map<string, TrackedEmail[]>();
    for (const e of emails) {
      if (!e.groupId) continue;
      const arr = map.get(e.groupId) ?? [];
      arr.push(e);
      map.set(e.groupId, arr);
    }
    return map;
  }, [emails]);

  const filteredEmails = useMemo(() => {
    const q = search.trim().toLowerCase();
    return emails.filter((e) => {
      if (filter === 'opened' && e.openCount === 0) return false;
      if (filter === 'unopened' && e.openCount > 0) return false;
      if (filter === 'clicked' && e.clickCount === 0) return false;
      if (filter === 'replied' && !e.repliedAt) return false;
      if (filter === 'grouped' && !e.groupId) return false;
      if (!q) return true;
      return (
        e.recipientEmail.toLowerCase().includes(q) ||
        e.recipientName.toLowerCase().includes(q) ||
        e.subject.toLowerCase().includes(q)
      );
    });
  }, [emails, filter, search]);

  const selectedEmail = useMemo(() => {
    return (
      filteredEmails.find((e) => e.id === selectedId) ??
      emails.find((e) => e.id === selectedId) ??
      filteredEmails[0] ??
      null
    );
  }, [emails, filteredEmails, selectedId]);

  const selectedGroupSiblings = useMemo(() => {
    if (!selectedEmail?.groupId) return [];
    const list = groupMembersMap.get(selectedEmail.groupId) ?? [];
    return list.length > 1 ? list : [];
  }, [groupMembersMap, selectedEmail]);

  const selectedEvents = useMemo(() => {
    if (!selectedEmail) return [];
    return events.filter((ev) => ev.emailId === selectedEmail.id);
  }, [events, selectedEmail]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const base = trackingBaseUrl.replace(/\/+$/, '');

  return (
    <div className="space-y-6">
      {/* 4-Column Flat KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">E-mails suivis</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.total}
          </p>
          <p className="mt-1 text-xs text-slate-500">Envoyés via Gmail</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Taux d&apos;ouverture</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {metrics.openRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.opened} ouvert{metrics.opened > 1 ? 's' : ''}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Taux de clic</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.clickRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500">Liens suivis actifs</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Taux de réponse</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {metrics.replyRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500">Détecté dans Gmail</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'all', label: 'Tous' },
              { id: 'opened', label: 'Ouverts' },
              { id: 'unopened', label: 'Non ouverts' },
              { id: 'clicked', label: 'Cliqués' },
              { id: 'replied', label: 'Répondus' },
              { id: 'grouped', label: 'Groupes' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="activity-search" className="sr-only">
              Rechercher un e-mail suivi
            </label>
            <input
              id="activity-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Destinataire ou objet..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={onSyncReplies}
            disabled={syncingReplies}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncingReplies ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {syncingReplies ? 'Synchronisation...' : 'Synchroniser réponses Gmail'}
          </button>
        </div>
      </div>

      {/* Main Split: Tracked Emails Table + Detail Inspector */}
      {emails.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100">
            <DoubleCheckIcon opened size={22} />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            Aucun e-mail suivi envoyé pour le moment
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Envoyez votre premier e-mail suivi via Gmail pour injecter un pixel d&apos;ouverture
            temps réel et voir la double-coche verte s&apos;activer dès la lecture.
          </p>
          <button
            type="button"
            onClick={onComposeNew}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <Mail className="h-4 w-4" aria-hidden="true" />
            Envoyer mon premier e-mail suivi
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Email List */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 pl-4 pr-2">État</th>
                    <th className="px-3 py-3">Destinataire &amp; Objet</th>
                    <th className="px-3 py-3 text-right">Ouvertures</th>
                    <th className="px-3 py-3 text-right">Clics</th>
                    <th className="py-3 pl-3 pr-4 text-right">Envoyé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredEmails.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-xs text-slate-500">
                        Aucun e-mail ne correspond à votre filtre actuel.
                      </td>
                    </tr>
                  ) : (
                    filteredEmails.map((email) => {
                      const isSelected = selectedEmail?.id === email.id;
                      const isOpened = email.openCount > 0;
                      const groupList = email.groupId ? groupMembersMap.get(email.groupId) : null;
                      return (
                        <tr
                          key={email.id}
                          onClick={() => setSelectedId(email.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 pl-4 pr-2 align-top">
                            <span
                              title={isOpened ? 'E-mail ouvert' : 'Envoyé, non encore ouvert'}
                              className="inline-flex pt-0.5"
                            >
                              <DoubleCheckIcon opened={isOpened} size={18} />
                            </span>
                          </td>
                          <td className="max-w-[260px] px-3 py-3 align-top">
                            <p className="truncate font-semibold text-slate-900">
                              {email.recipientName || email.recipientEmail}
                            </p>
                            <p className="truncate text-xs text-slate-600">{email.subject}</p>
                            <p className="mt-0.5 truncate text-xs text-slate-400">
                              {email.recipientEmail}
                              {groupList && groupList.length > 1
                                ? ` · Groupe (${groupList.length})`
                                : ''}
                              {email.repliedAt ? ' · Répondu' : ''}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums">
                            <span
                              className={
                                isOpened ? 'font-semibold text-emerald-700' : 'text-slate-400'
                              }
                            >
                              {email.openCount}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums text-slate-700">
                            {email.clickCount}
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right align-top font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                            {formatRelativeFr(email.sentAt)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Detail Inspector */}
          <div className="space-y-6 lg:col-span-5">
            {selectedEmail ? (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                      <DoubleCheckIcon opened={selectedEmail.openCount > 0} size={16} />
                      <span>
                        {selectedEmail.openCount > 0
                          ? `Ouvert ${selectedEmail.openCount} fois`
                          : 'Non encore ouvert'}
                      </span>
                      {selectedEmail.repliedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-emerald-700">Répondu</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-base font-bold text-slate-900">
                      {selectedEmail.subject}
                    </h3>
                    <p className="mt-0.5 truncate text-xs text-slate-600">
                      À : {selectedEmail.recipientName ? `${selectedEmail.recipientName} ` : ''}
                      &lt;{selectedEmail.recipientEmail}&gt;
                    </p>
                    {selectedEmail.senderEmail && selectedEmail.senderEmail !== selectedEmail.userEmail && (
                      <p className="mt-0.5 truncate font-mono text-[11px] text-emerald-700">
                        De : {selectedEmail.senderEmail}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onRequestDelete(selectedEmail)}
                    aria-label={`Supprimer le suivi de ${selectedEmail.subject}`}
                    className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {/* Group Individual Tracking Breakdown */}
                {selectedGroupSiblings.length > 1 && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                        <Users className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        Suivi individuel du groupe ({selectedGroupSiblings.length})
                      </span>
                      <span className="font-mono text-emerald-700 tabular-nums">
                        {selectedGroupSiblings.filter((s) => s.openCount > 0).length}/
                        {selectedGroupSiblings.length} ouverts
                      </span>
                    </div>
                    <ul className="mt-2.5 divide-y divide-slate-200/70">
                      {selectedGroupSiblings.map((member) => {
                        const isCurrent = member.id === selectedEmail.id;
                        return (
                          <li key={member.id} className="py-1.5 first:pt-0 last:pb-0">
                            <button
                              type="button"
                              onClick={() => setSelectedId(member.id)}
                              className={`flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors ${
                                isCurrent ? 'bg-white font-semibold text-slate-900 shadow-2xs' : 'text-slate-600 hover:bg-white/70'
                              }`}
                            >
                              <span className="inline-flex min-w-0 items-center gap-2">
                                <DoubleCheckIcon opened={member.openCount > 0} size={14} />
                                <span className="truncate">{member.recipientEmail}</span>
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                {member.openCount > 0
                                  ? `${member.openCount} ouv.${member.clickCount > 0 ? ` · ${member.clickCount} clic` : ''}`
                                  : 'Non ouvert'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Preview & Metadata */}
                <p className="mt-4 text-xs leading-relaxed text-slate-600">
                  {selectedEmail.bodyPreview}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-100 py-3 text-xs">
                  <div>
                    <span className="text-slate-400">Envoyé le</span>
                    <p className="mt-0.5 font-mono text-slate-800 tabular-nums">
                      {formatDateTimeFr(selectedEmail.sentAt)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Dernière ouverture</span>
                    <p className="mt-0.5 font-mono text-slate-800 tabular-nums">
                      {formatDateTimeFr(selectedEmail.lastOpenedAt)}
                    </p>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onFollowUp(selectedEmail)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                    Relancer dans le fil
                  </button>

                  {selectedEmail.gmailThreadId && (
                    <a
                      href={`https://mail.google.com/mail/u/0/#sent/${selectedEmail.gmailThreadId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Voir dans Gmail
                    </a>
                  )}
                </div>

                {/* Tracked Links Breakdown */}
                {selectedEmail.links && selectedEmail.links.length > 0 && (
                  <div className="mt-5 border-t border-slate-100 pt-4">
                    <h4 className="text-xs font-semibold text-slate-700">
                      Liens suivis ({selectedEmail.links.length})
                    </h4>
                    <ul className="mt-2.5 space-y-2">
                      {selectedEmail.links.map((lk) => (
                        <li
                          key={lk.id}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate font-mono text-slate-600" title={lk.targetUrl}>
                            {lk.targetUrl}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                            <MousePointerClick className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            {lk.clickCount}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Event Timeline */}
                <div className="mt-5 border-t border-slate-100 pt-4">
                  <h4 className="text-xs font-semibold text-slate-700">
                    Chronologie d&apos;activité ({selectedEvents.length})
                  </h4>
                  {selectedEvents.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      En attente d&apos;ouverture ou de clic par le destinataire.
                    </p>
                  ) : (
                    <ul className="mt-2.5 max-h-52 space-y-2.5 overflow-y-auto pr-1">
                      {selectedEvents.map((ev) => (
                        <li
                          key={ev.id}
                          className="flex items-start justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800">
                              {ev.eventType === 'open' && 'E-mail ouvert'}
                              {ev.eventType === 'click' && 'Lien cliqué'}
                              {ev.eventType === 'reply' && 'Réponse reçue dans Gmail'}
                            </p>
                            <p className="truncate text-slate-500">
                              {ev.clientLabel} · {ev.deviceLabel} · {ev.ipMasked}
                            </p>
                          </div>
                          <span className="font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                            {formatRelativeFr(ev.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Live Pixel Technical Reference */}
                {selectedEmail.trackOpens && (
                  <div className="mt-5 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="truncate font-mono">
                        Pixel : {base}/api/t/open/{selectedEmail.id}.gif
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(`px_${selectedEmail.id}`, `${base}/api/t/open/${selectedEmail.id}.gif`)
                        }
                        aria-label="Copier l'URL du pixel de suivi"
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-slate-100 shrink-0"
                      >
                        {copiedKey === `px_${selectedEmail.id}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Global Real-time Feed */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-bold text-slate-900">Flux en direct</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Ouvertures, clics, PDF, sondages, vidéos, signatures et réponses en temps réel
              </p>

              {events.length === 0 ? (
                <p className="mt-4 text-xs text-slate-500">
                  Les événements apparaîtront ici automatiquement dès qu&apos;un destinataire
                  interagira avec vos messages ou outils.
                </p>
              ) : (
                <ul className="mt-4 max-h-64 divide-y divide-slate-100 overflow-y-auto">
                  {events.slice(0, 15).map((ev) => (
                    <li key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {ev.eventType === 'open' && `Ouverture · ${ev.recipientEmail}`}
                          {ev.eventType === 'click' && `Clic · ${ev.recipientEmail}`}
                          {ev.eventType === 'doc_view' && `Document lu · ${ev.subject}`}
                          {ev.eventType === 'reply' && `Réponse · ${ev.recipientEmail}`}
                          {ev.eventType === 'poll_vote' && `Vote sondage · ${ev.recipientEmail}`}
                          {ev.eventType === 'video_view' && `Vidéo vue · ${ev.subject}`}
                          {ev.eventType === 'signature_signed' && `Signé · ${ev.recipientEmail}`}
                        </p>
                        <p className="truncate text-slate-500">
                          {ev.subject} · {ev.clientLabel}
                        </p>
                      </div>
                      <span className="font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                        {formatRelativeFr(ev.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
