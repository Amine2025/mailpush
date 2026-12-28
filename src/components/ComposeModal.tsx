import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  CalendarClock,
  CheckCircle2,
  FileSignature,
  FileText,
  Link2,
  Paperclip,
  Send,
  ShieldAlert,
  Users,
  Video,
  X,
} from 'lucide-react';
import { parseRecipientList } from '../lib/analytics';
import { analyzeSpamScore } from '../lib/trackingLogic';
import type {
  EmailTemplate,
  Poll,
  SignatureRequest,
  TrackedDocument,
  TrackedEmail,
  UserSettings,
  VideoMessage,
} from '../lib/types';

export interface ComposePrefill {
  to?: string;
  recipientName?: string;
  subject?: string;
  body?: string;
  replyThreadId?: string;
  inReplyToMessageId?: string;
  templateId?: string;
}

interface ComposeModalProps {
  open: boolean;
  userEmail: string;
  prefill: ComposePrefill | null;
  templates: EmailTemplate[];
  documents: TrackedDocument[];
  polls?: Poll[];
  videos?: VideoMessage[];
  signatures?: SignatureRequest[];
  settings: UserSettings;
  trackingBaseUrl: string;
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (payload: {
    fromEmail: string;
    to: string;
    recipients: string[];
    recipientName: string;
    subject: string;
    body: string;
    trackOpens: boolean;
    trackLinks: boolean;
    monitorReply: boolean;
    includeSignature: boolean;
    signatureText: string;
    templateId: string | null;
    replyThreadId?: string;
    inReplyToMessageId?: string;
  }) => Promise<void>;
  onSchedule: (payload: {
    fromEmail: string;
    to: string;
    recipients: string[];
    recipientName: string;
    subject: string;
    body: string;
    trackOpens: boolean;
    trackLinks: boolean;
    monitorReply: boolean;
    includeSignature: boolean;
    signatureText: string;
    templateId: string | null;
    scheduledFor: string;
  }) => Promise<void>;
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ComposeModal({
  open,
  userEmail,
  prefill,
  templates,
  documents,
  polls = [],
  videos = [],
  signatures = [],
  settings,
  trackingBaseUrl,
  sending,
  error,
  onClose,
  onSend,
  onSchedule,
}: ComposeModalProps) {
  const defaultAlias = settings.sendAsAliases?.find((a) => a.isDefault);
  const [fromEmail, setFromEmail] = useState(defaultAlias?.email ?? userEmail);
  const [to, setTo] = useState(prefill?.to ?? '');
  const [recipientName, setRecipientName] = useState(prefill?.recipientName ?? '');
  const [subject, setSubject] = useState(prefill?.subject ?? '');
  const [body, setBody] = useState(prefill?.body ?? '');
  const [templateId, setTemplateId] = useState<string | null>(prefill?.templateId ?? null);

  const [trackOpens, setTrackOpens] = useState(settings.trackOpensDefault);
  const [trackLinks, setTrackLinks] = useState(settings.trackLinksDefault);
  const [monitorReply, setMonitorReply] = useState(settings.monitorReplyDefault);
  const [includeSignature, setIncludeSignature] = useState(settings.includeSignature);

  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60_000)),
  );

  const [validationError, setValidationError] = useState<string | null>(null);
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const confirmPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (awaitingConfirm) {
      confirmPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [awaitingConfirm]);

  const parsedRecipients = useMemo(() => parseRecipientList(to), [to]);
  const isGroupSend = parsedRecipients.valid.length > 1;
  const spamAnalysis = useMemo(() => analyzeSpamScore(subject, body), [subject, body]);

  if (!open) return null;

  const base = trackingBaseUrl.replace(/\/+$/, '');

  const applyTemplate = (id: string) => {
    const tpl = templates.find((t) => t.id === id);
    if (!tpl) return;
    setTemplateId(tpl.id);
    setSubject(tpl.subject);
    setBody(tpl.body);
  };

  const insertDocumentLink = (docId: string) => {
    const doc = documents.find((d) => d.id === docId);
    if (!doc) return;
    const url = `${base}/api/t/doc/${doc.id}`;
    setBody((prev) => `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n\n'}${doc.title} : ${url}`);
  };

  const insertPollBlock = (pollId: string) => {
    const poll = polls.find((p) => p.id === pollId);
    if (!poll) return;
    const lines = [
      `Sondage : ${poll.question}`,
      ...poll.options.map(
        (opt) => `- ${opt.label} : ${base}/api/t/poll/${poll.id}/vote/${opt.index}`,
      ),
    ];
    setBody((prev) => `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n\n'}${lines.join('\n')}`);
  };

  const insertVideoBlock = (videoId: string) => {
    const vid = videos.find((v) => v.id === videoId);
    if (!vid) return;
    const url = `${base}/v/video/${vid.id}`;
    setBody(
      (prev) =>
        `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n\n'}Message vidéo — ${vid.title} :\n${url}`,
    );
  };

  const insertSignatureBlock = (sigId: string) => {
    const sig = signatures.find((s) => s.id === sigId);
    if (!sig) return;
    const url = `${base}/v/sign/${sig.id}`;
    setBody(
      (prev) =>
        `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n\n'}Signature électronique — ${sig.title} :\n${url}`,
    );
  };

  const setQuickSchedule = (preset: '1h' | 'tomorrow9' | 'monday9') => {
    const d = new Date();
    if (preset === '1h') {
      d.setTime(d.getTime() + 60 * 60_000);
    } else if (preset === 'tomorrow9') {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    } else {
      const day = d.getDay();
      const diff = day === 0 ? 1 : 8 - day;
      d.setDate(d.getDate() + diff);
      d.setHours(9, 0, 0, 0);
    }
    setScheduledLocal(toLocalDateTimeInputValue(d));
    setScheduleEnabled(true);
    setAwaitingConfirm(false);
  };

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (parsedRecipients.valid.length === 0) {
      setValidationError('Veuillez saisir au moins une adresse e-mail valide.');
      return;
    }
    if (parsedRecipients.invalid.length > 0) {
      setValidationError(
        `Adresse(s) invalide(s) : ${parsedRecipients.invalid.slice(0, 3).join(', ')}`,
      );
      return;
    }
    if (parsedRecipients.valid.length > 50) {
      setValidationError('Maximum 50 destinataires par envoi groupé (utilisez Campagnes au-delà).');
      return;
    }
    if (!subject.trim()) {
      setValidationError("L'objet de l'e-mail est obligatoire.");
      return;
    }
    if (!body.trim()) {
      setValidationError('Le contenu du message ne peut pas être vide.');
      return;
    }
    if (scheduleEnabled) {
      const ts = Date.parse(scheduledLocal);
      if (!Number.isFinite(ts) || ts < Date.now() + 30_000) {
        setValidationError("La date programmée doit être au moins 1 minute dans le futur.");
        return;
      }
    }
    setAwaitingConfirm(true);
  };

  const handleConfirmSubmit = async () => {
    const common = {
      fromEmail,
      to: parsedRecipients.valid.join(', '),
      recipients: parsedRecipients.valid,
      recipientName: isGroupSend ? '' : recipientName.trim(),
      subject: subject.trim(),
      body,
      trackOpens,
      trackLinks,
      monitorReply,
      includeSignature,
      signatureText: settings.signatureText,
      templateId,
    };

    if (scheduleEnabled) {
      await onSchedule({
        ...common,
        scheduledFor: new Date(scheduledLocal).toISOString(),
      });
      return;
    }

    await onSend({
      ...common,
      replyThreadId: isGroupSend ? undefined : prefill?.replyThreadId,
      inReplyToMessageId: isGroupSend ? undefined : prefill?.inReplyToMessageId,
    });
  };

  const hasQuickInserts =
    templates.length > 0 ||
    documents.length > 0 ||
    polls.length > 0 ||
    videos.length > 0 ||
    signatures.length > 0;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compose-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="compose-modal-title" className="text-base font-bold text-slate-900">
              {prefill?.replyThreadId ? 'Relancer dans le fil Gmail' : 'Nouvel e-mail suivi'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Envoi individuel, groupé avec suivi par destinataire ou programmé via Gmail
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Fermer le compositeur"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleRequestConfirm} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Quick Inserts */}
          {hasQuickInserts && (
            <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-100 pb-4">
              {templates.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-template-select" className="sr-only">
                    Charger un modèle
                  </label>
                  <select
                    id="compose-template-select"
                    value={templateId ?? ''}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Modèle...</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {documents.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <Paperclip className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-doc-select" className="sr-only">
                    Insérer un document suivi
                  </label>
                  <select
                    id="compose-doc-select"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        insertDocumentLink(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Document / PDF...</option>
                    {documents.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {polls.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <BarChart2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-poll-select" className="sr-only">
                    Insérer un sondage
                  </label>
                  <select
                    id="compose-poll-select"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        insertPollBlock(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Sondage...</option>
                    {polls.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.question.slice(0, 42)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {videos.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-video-select" className="sr-only">
                    Insérer un message vidéo
                  </label>
                  <select
                    id="compose-video-select"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        insertVideoBlock(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Vidéo...</option>
                    {videos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {signatures.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <FileSignature className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-sign-select" className="sr-only">
                    Insérer une demande de signature
                  </label>
                  <select
                    id="compose-sign-select"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        insertSignatureBlock(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">eSignature...</option>
                    {signatures.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Sender Selector (De) */}
          <div>
            <label htmlFor="compose-from" className="block text-xs font-semibold text-slate-700">
              Expéditeur (De)
            </label>
            <select
              id="compose-from"
              value={fromEmail}
              onChange={(e) => {
                setFromEmail(e.target.value);
                setAwaitingConfirm(false);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              <option value={userEmail}>{userEmail} (Gmail principal)</option>
              {(settings.sendAsAliases ?? []).map((alias) => (
                <option key={alias.email} value={alias.email}>
                  {alias.displayName ? `${alias.displayName} <${alias.email}>` : alias.email} (Alias pro)
                </option>
              ))}
            </select>
          </div>

          {/* Recipient(s) & Name */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="compose-to" className="block text-xs font-semibold text-slate-700">
                  Destinataire(s) (À)
                </label>
                <span className="text-[11px] text-slate-400">Séparez par virgules pour un groupe</span>
              </div>
              <input
                id="compose-to"
                type="text"
                required
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setAwaitingConfirm(false);
                }}
                placeholder="claire@acme.fr, marc@acme.fr"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
              {isGroupSend && (
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Suivi individuel sur groupe : {parsedRecipients.valid.length} destinataires (pixel unique chacun)
                </p>
              )}
            </div>

            <div>
              <label htmlFor="compose-name" className="block text-xs font-semibold text-slate-700">
                Nom du contact (optionnel)
              </label>
              <input
                id="compose-name"
                type="text"
                disabled={isGroupSend}
                value={isGroupSend ? '' : recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder={isGroupSend ? 'Automatique en mode groupe' : 'Ex. Claire Martin'}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
          </div>

          {/* Subject */}
          <div>
            <label htmlFor="compose-subject" className="block text-xs font-semibold text-slate-700">
              Objet
            </label>
            <input
              id="compose-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                setAwaitingConfirm(false);
              }}
              placeholder="Objet de votre message"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {/* Body */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="compose-body" className="block text-xs font-semibold text-slate-700">
                Message
              </label>
              <span className="text-xs text-slate-500">
                Les URLs https:// sont suivies automatiquement si le suivi clics est actif
              </span>
            </div>
            <textarea
              id="compose-body"
              rows={6}
              required
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setAwaitingConfirm(false);
              }}
              placeholder="Rédigez votre e-mail..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {/* Tracking Switches */}
          <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={trackOpens}
                onChange={(e) => setTrackOpens(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Suivi d&apos;ouverture (Pixel 1×1)</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={trackLinks}
                onChange={(e) => setTrackLinks(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Suivi des clics sur les liens</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={monitorReply}
                onChange={(e) => setMonitorReply(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Surveiller la réponse ({settings.monitorReplyHours} h)</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includeSignature}
                onChange={(e) => setIncludeSignature(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Inclure ma signature</span>
            </label>
          </div>

          {/* Schedule Deferred Send */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => {
                    setScheduleEnabled(e.target.checked);
                    setAwaitingConfirm(false);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <CalendarClock className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>Programmer l&apos;envoi différé</span>
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setQuickSchedule('1h')}
                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  Dans 1 h
                </button>
                <button
                  type="button"
                  onClick={() => setQuickSchedule('tomorrow9')}
                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  Demain 9h00
                </button>
                <button
                  type="button"
                  onClick={() => setQuickSchedule('monday9')}
                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  Lundi 9h00
                </button>
              </div>
            </div>

            {scheduleEnabled && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <label htmlFor="compose-schedule-at" className="text-xs text-slate-600">
                    Date et heure :
                  </label>
                  <input
                    id="compose-schedule-at"
                    type="datetime-local"
                    value={scheduledLocal}
                    onChange={(e) => {
                      setScheduledLocal(e.target.value);
                      setAwaitingConfirm(false);
                    }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Envoyé automatiquement à l&apos;heure prévue tant que votre session Gmail est active.
                </p>
              </div>
            )}
          </div>

          {/* Live Deliverability / Spam Checker */}
          {subject.trim().length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                  {spamAnalysis.level === 'safe' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  ) : spamAnalysis.level === 'caution' ? (
                    <AlertCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-red-600" aria-hidden="true" />
                  )}
                  Contrôle anti-spam : {spamAnalysis.label}
                </span>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Indice {spamAnalysis.score}/100
                </span>
              </div>
              {spamAnalysis.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {spamAnalysis.warnings.map((w, i) => (
                    <li key={i}>· {w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {(validationError || error) && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
            >
              {validationError || error}
            </div>
          )}

          {/* Mandatory Explicit Confirmation Panel before sending or scheduling via Gmail */}
          {awaitingConfirm && (
            <div ref={confirmPanelRef} className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4">
              <p className="text-sm font-bold text-slate-900">
                {scheduleEnabled
                  ? 'Confirmer la programmation de cet e-mail ?'
                  : isGroupSend
                    ? `Confirmer l'envoi individuel à ${parsedRecipients.valid.length} destinataires ?`
                    : "Confirmer l'envoi réel via Gmail ?"}
              </p>
              <p className="mt-1 text-xs text-slate-700">
                De : <span className="font-mono font-semibold">{fromEmail}</span> → À :{' '}
                <span className="font-mono font-semibold">
                  {parsedRecipients.valid.slice(0, 3).join(', ')}
                  {parsedRecipients.valid.length > 3
                    ? ` (+${parsedRecipients.valid.length - 3} autres)`
                    : ''}
                </span>{' '}
                · Objet : <span className="font-semibold">{subject}</span>
              </p>
              {scheduleEnabled && (
                <p className="mt-1 text-xs font-semibold text-emerald-800">
                  Envoi programmé le :{' '}
                  {new Date(scheduledLocal).toLocaleString('fr-FR', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              )}
              <p className="mt-1 text-xs text-slate-600">
                Suivi actif : {trackOpens ? 'Pixel ouverture unique' : 'Sans pixel'} ·{' '}
                {trackLinks ? 'Clics liens' : 'Liens directs'} ·{' '}
                {monitorReply ? 'Surveillance réponse' : 'Sans rappel réponse'}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleConfirmSubmit}
                  disabled={sending}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {scheduleEnabled ? (
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {sending
                    ? scheduleEnabled
                      ? 'Programmation...'
                      : 'Envoi via Gmail...'
                    : scheduleEnabled
                      ? 'Confirmer la programmation'
                      : 'Confirmer et envoyer maintenant'}
                </button>
                <button
                  type="button"
                  onClick={() => setAwaitingConfirm(false)}
                  disabled={sending}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Modifier
                </button>
              </div>
            </div>
          )}

          {/* Footer Actions */}
          {!awaitingConfirm && (
            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                Envoi sécurisé via votre session Gmail
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={sending}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  {scheduleEnabled ? (
                    <CalendarClock className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  {scheduleEnabled ? 'Vérifier et programmer' : 'Vérifier et envoyer'}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

export function buildReplyPrefill(email: TrackedEmail): ComposePrefill {
  const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`;
  return {
    to: email.recipientEmail,
    recipientName: email.recipientName,
    subject,
    body: `Bonjour${email.recipientName ? ` ${email.recipientName}` : ''},\n\nJe me permets de revenir vers vous concernant mon précédent message.\n\nBien cordialement,`,
    replyThreadId: email.gmailThreadId || undefined,
    inReplyToMessageId: email.gmailMessageId || undefined,
  };
}
