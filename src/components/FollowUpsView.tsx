import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Clock,
  RefreshCw,
  Reply,
  Send,
  Trash2,
} from 'lucide-react';
import { formatDateTimeFr, formatRelativeFr } from '../lib/api';
import { evaluateFollowUpStatus } from '../lib/trackingLogic';
import type { ScheduledEmail, TrackedEmail, UserSettings } from '../lib/types';

type TabKey = 'not_opened' | 'no_reply' | 'replied' | 'scheduled';

interface FollowUpsViewProps {
  emails: TrackedEmail[];
  scheduledEmails: ScheduledEmail[];
  settings: UserSettings;
  syncingReplies: boolean;
  sendingScheduledId: string | null;
  onSyncReplies: () => void;
  onFollowUp: (email: TrackedEmail) => void;
  onDismissReminder: (emailId: string) => void;
  onSendScheduledNow: (scheduled: ScheduledEmail) => void;
  onDeleteScheduled: (scheduled: ScheduledEmail) => void;
}

export function FollowUpsView({
  emails,
  scheduledEmails,
  settings,
  syncingReplies,
  sendingScheduledId,
  onSyncReplies,
  onFollowUp,
  onDismissReminder,
  onSendScheduledNow,
  onDeleteScheduled,
}: FollowUpsViewProps) {
  const [tab, setTab] = useState<TabKey>('not_opened');

  const classified = useMemo(() => {
    const now = Date.now();
    const notOpened: Array<{ email: TrackedEmail; hours: number; overdue: boolean; reason: string | null }> = [];
    const noReply: Array<{ email: TrackedEmail; hours: number; overdue: boolean; reason: string | null }> = [];
    const replied: Array<{ email: TrackedEmail }> = [];

    for (const email of emails) {
      const status = evaluateFollowUpStatus(email, settings, now);
      if (status.bucket === 'replied') {
        replied.push({ email });
      } else if (status.bucket === 'not_opened' && !email.reminderDismissed) {
        notOpened.push({
          email,
          hours: status.hoursElapsed,
          overdue: status.needsFollowUp,
          reason: status.reason,
        });
      } else if (!email.reminderDismissed && email.monitorReply) {
        noReply.push({
          email,
          hours: status.hoursElapsed,
          overdue: status.needsFollowUp,
          reason: status.reason,
        });
      }
    }

    notOpened.sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.hours - a.hours);
    noReply.sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.hours - a.hours);

    return { notOpened, noReply, replied };
  }, [emails, settings]);

  const activeScheduledCount = useMemo(
    () =>
      scheduledEmails.filter((s) => s.status === 'scheduled' || s.status === 'awaiting_auth').length,
    [scheduledEmails],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Rappels de suivi &amp; Envois programmés</h2>
          <p className="mt-1 text-xs text-slate-500">
            Seuils actifs : non ouvert après{' '}
            <span className="font-mono font-semibold text-slate-700">{settings.notOpenedHours} h</span>{' '}
            · sans réponse après{' '}
            <span className="font-mono font-semibold text-slate-700">{settings.monitorReplyHours} h</span>
          </p>
        </div>

        <button
          type="button"
          onClick={onSyncReplies}
          disabled={syncingReplies}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncingReplies ? 'animate-spin' : ''}`} aria-hidden="true" />
          {syncingReplies ? 'Vérification Gmail...' : 'Vérifier les réponses Gmail'}
        </button>
      </div>

      {/* Segmented Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('not_opened')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'not_opened'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Non ouverts ({classified.notOpened.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('no_reply')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'no_reply'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Ouverts sans réponse ({classified.noReply.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('replied')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'replied'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Répondus ({classified.replied.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('scheduled')}
          className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'scheduled'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Envois programmés ({activeScheduledCount > 0 ? activeScheduledCount : scheduledEmails.length})
        </button>
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {tab === 'not_opened' && (
          classified.notOpened.length === 0 ? (
            <div className="px-6 py-14 text-center text-sm text-slate-500">
              Aucun e-mail non ouvert en attente de relance.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {classified.notOpened.map(({ email, overdue, reason }) => (
                <li
                  key={email.id}
                  className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <Clock
                        className={`h-3.5 w-3.5 shrink-0 ${
                          overdue ? 'text-amber-600' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className={overdue ? 'font-semibold text-amber-700' : 'text-slate-500'}>
                        {reason || `Envoyé ${formatRelativeFr(email.sentAt)}`}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                      {email.subject}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {email.recipientName ? `${email.recipientName} · ` : ''}
                      {email.recipientEmail}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onFollowUp(email)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                    >
                      <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                      Relancer
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissReminder(email.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Ignorer
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}

        {tab === 'no_reply' && (
          classified.noReply.length === 0 ? (
            <div className="px-6 py-14 text-center text-sm text-slate-500">
              Aucun e-mail ouvert en attente de réponse.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {classified.noReply.map(({ email, overdue, reason }) => (
                <li
                  key={email.id}
                  className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <Clock
                        className={`h-3.5 w-3.5 shrink-0 ${
                          overdue ? 'text-amber-600' : 'text-emerald-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className={overdue ? 'font-semibold text-amber-700' : 'text-slate-600'}>
                        {reason || `Ouvert ${email.openCount} fois · En attente de réponse`}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                      {email.subject}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {email.recipientName ? `${email.recipientName} · ` : ''}
                      {email.recipientEmail}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onFollowUp(email)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                      Relancer dans le fil
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissReminder(email.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Ignorer
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}

        {tab === 'replied' && (
          classified.replied.length === 0 ? (
            <div className="px-6 py-14 text-center text-sm text-slate-500">
              Aucune réponse détectée pour l&apos;instant. Cliquez sur « Vérifier les réponses
              Gmail » pour synchroniser vos fils.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {classified.replied.map(({ email }) => (
                <li
                  key={email.id}
                  className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Réponse reçue {formatRelativeFr(email.repliedAt)}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                      {email.subject}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {email.recipientName ? `${email.recipientName} · ` : ''}
                      {email.recipientEmail}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onFollowUp(email)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                    Répondre
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        {tab === 'scheduled' && (
          scheduledEmails.length === 0 ? (
            <div className="px-6 py-14 text-center text-sm text-slate-500">
              Aucun e-mail programmé. Activez « Programmer l&apos;envoi différé » dans le
              compositeur « Nouvel e-mail » pour planifier vos envois.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {scheduledEmails.map((job) => {
                const isPending =
                  job.status === 'scheduled' ||
                  job.status === 'awaiting_auth' ||
                  job.status === 'failed';
                const isSendingThis = sendingScheduledId === job.id || job.status === 'sending';
                return (
                  <li
                    key={job.id}
                    className="flex flex-col justify-between gap-4 px-5 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {job.status === 'sent' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Envoyé le {formatDateTimeFr(job.sentAt)}
                          </span>
                        ) : job.status === 'awaiting_auth' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            En attente d&apos;envoi (session Gmail expirée à l&apos;échéance)
                          </span>
                        ) : job.status === 'failed' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            Échec : {job.errorMessage || 'Erreur Gmail'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                            <CalendarClock className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            Prévu le {formatDateTimeFr(job.scheduledFor)} ({formatRelativeFr(job.scheduledFor)})
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                        {job.subject}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        À : {job.recipients.slice(0, 3).join(', ')}
                        {job.recipients.length > 3 ? ` (+${job.recipients.length - 3} autres)` : ''}
                        {job.senderEmail ? ` · De : ${job.senderEmail}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => onSendScheduledNow(job)}
                          disabled={isSendingThis}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          {isSendingThis ? 'Envoi...' : 'Envoyer maintenant'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteScheduled(job)}
                        aria-label={`Supprimer l'envoi programmé ${job.subject}`}
                        className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        )}
      </div>
    </div>
  );
}
