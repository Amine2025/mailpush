import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Link2,
  Paperclip,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { analyzeSpamScore, isValidEmail } from '../lib/trackingLogic';
import type { EmailTemplate, TrackedDocument, TrackedEmail, UserSettings } from '../lib/types';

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
  settings: UserSettings;
  trackingBaseUrl: string;
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (payload: {
    fromEmail: string;
    to: string;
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
}

export function ComposeModal({
  open,
  userEmail,
  prefill,
  templates,
  documents,
  settings,
  trackingBaseUrl,
  sending,
  error,
  onClose,
  onSend,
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

  const [validationError, setValidationError] = useState<string | null>(null);
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const confirmPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (awaitingConfirm) {
      confirmPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [awaitingConfirm]);

  const spamAnalysis = useMemo(() => analyzeSpamScore(subject, body), [subject, body]);

  if (!open) return null;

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
    const base = trackingBaseUrl.replace(/\/+$/, '');
    const url = `${base}/api/t/doc/${doc.id}`;
    setBody((prev) => `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n\n'}${doc.title} : ${url}`);
  };

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!isValidEmail(to)) {
      setValidationError("Veuillez saisir une adresse e-mail valide pour le destinataire.");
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
    setAwaitingConfirm(true);
  };

  const handleConfirmSend = async () => {
    await onSend({
      fromEmail,
      to: to.trim(),
      recipientName: recipientName.trim(),
      subject: subject.trim(),
      body,
      trackOpens,
      trackLinks,
      monitorReply,
      includeSignature,
      signatureText: settings.signatureText,
      templateId,
      replyThreadId: prefill?.replyThreadId,
      inReplyToMessageId: prefill?.inReplyToMessageId,
    });
  };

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
              Envoi réel via votre compte Gmail connecté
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
          {(templates.length > 0 || documents.length > 0) && (
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-4">
              {templates.length > 0 && (
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <label htmlFor="compose-template-select" className="sr-only">
                    Charger un modèle
                  </label>
                  <select
                    id="compose-template-select"
                    value={templateId ?? ''}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Appliquer un modèle...</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.category})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {documents.length > 0 && (
                <div className="flex items-center gap-2">
                  <Paperclip className="h-4 w-4 text-slate-400" aria-hidden="true" />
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
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Insérer un lien document suivi...</option>
                    {documents.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.title}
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

          {/* Recipient & Name */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="compose-to" className="block text-xs font-semibold text-slate-700">
                Destinataire (À)
              </label>
              <input
                id="compose-to"
                type="email"
                required
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setAwaitingConfirm(false);
                }}
                placeholder="prenom.nom@entreprise.fr"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="compose-name" className="block text-xs font-semibold text-slate-700">
                Nom du contact (optionnel)
              </label>
              <input
                id="compose-name"
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Ex. Claire Martin"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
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
                Les URLs https:// sont automatiquement suivies si le suivi des clics est actif
              </span>
            </div>
            <textarea
              id="compose-body"
              rows={7}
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

          {/* Mandatory Explicit Confirmation Panel before sending via Gmail */}
          {awaitingConfirm && (
            <div ref={confirmPanelRef} className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4">
              <p className="text-sm font-bold text-slate-900">
                Confirmer l&apos;envoi réel via Gmail ?
              </p>
              <p className="mt-1 text-xs text-slate-700">
                De : <span className="font-mono font-semibold">{fromEmail}</span> → À :{' '}
                <span className="font-mono font-semibold">{to}</span> · Objet :{' '}
                <span className="font-semibold">{subject}</span>
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Suivi actif : {trackOpens ? 'Pixel ouverture' : 'Sans pixel'} ·{' '}
                {trackLinks ? 'Clics liens' : 'Liens directs'} ·{' '}
                {monitorReply ? 'Surveillance réponse' : 'Sans rappel réponse'}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleConfirmSend}
                  disabled={sending}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  {sending ? 'Envoi via Gmail...' : 'Confirmer et envoyer maintenant'}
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
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Vérifier et envoyer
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
