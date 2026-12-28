import { useMemo, useState } from 'react';
import { Send, Upload, Users } from 'lucide-react';
import { formatDateTimeFr } from '../lib/api';
import { interpolateTemplate, parseCsvContacts } from '../lib/trackingLogic';
import type { Campaign, CsvRecipientRow, EmailTemplate, UserSettings } from '../lib/types';
import { ConfirmDialog } from './ConfirmDialog';

interface CampaignsViewProps {
  userEmail: string;
  campaigns: Campaign[];
  templates: EmailTemplate[];
  settings: UserSettings;
  onSendCampaign: (payload: {
    fromEmail: string;
    name: string;
    subjectTemplate: string;
    bodyTemplate: string;
    recipients: CsvRecipientRow[];
    trackOpens: boolean;
    trackLinks: boolean;
    includeSignature: boolean;
    signatureText: string;
  }) => Promise<{ sentCount: number; failedCount: number }>;
}

export function CampaignsView({
  userEmail,
  campaigns,
  templates,
  settings,
  onSendCampaign,
}: CampaignsViewProps) {
  const defaultAlias = settings.sendAsAliases?.find((a) => a.isDefault);
  const [fromEmail, setFromEmail] = useState(defaultAlias?.email ?? userEmail);
  const [name, setName] = useState('');
  const [subjectTemplate, setSubjectTemplate] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [csvText, setCsvText] = useState('email,prenom,entreprise\n');
  const [trackOpens, setTrackOpens] = useState(settings.trackOpensDefault);
  const [trackLinks, setTrackLinks] = useState(settings.trackLinksDefault);
  const [previewIdx, setPreviewIdx] = useState(0);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null,
  );

  const parsed = useMemo(() => parseCsvContacts(csvText), [csvText]);
  const activeRecipient = parsed.rows[previewIdx] ?? parsed.rows[0] ?? null;

  const handleFileUpload = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setPreviewIdx(0);
      }
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!name.trim() || !subjectTemplate.trim() || !bodyTemplate.trim()) {
      setFeedback({ type: 'error', text: 'Veuillez renseigner le nom, lobjet et le message.' });
      return;
    }
    if (parsed.rows.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Ajoutez au moins un destinataire valide au format CSV (colonne email requise).',
      });
      return;
    }
    if (parsed.rows.length > 50) {
      setFeedback({
        type: 'error',
        text: 'Limite de sécurité : 50 destinataires maximum par campagne.',
      });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    setSending(true);
    setFeedback(null);
    try {
      const res = await onSendCampaign({
        fromEmail,
        name: name.trim(),
        subjectTemplate,
        bodyTemplate,
        recipients: parsed.rows,
        trackOpens,
        trackLinks,
        includeSignature: settings.includeSignature,
        signatureText: settings.signatureText,
      });
      setConfirmOpen(false);
      setName('');
      setSubjectTemplate('');
      setBodyTemplate('');
      setCsvText('email,prenom,entreprise\n');
      setFeedback({
        type: 'success',
        text: `Campagne envoyée : ${res.sentCount} e-mail(s) individuel(s) suivi(s) envoyé(s) via Gmail${
          res.failedCount > 0 ? `, ${res.failedCount} échec(s)` : ''
        }.`,
      });
    } catch (err) {
      setConfirmOpen(false);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : "Erreur lors de l'envoi de la campagne.",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Builder Section */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Nouvelle campagne Mail Merge via Gmail
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Chaque destinataire reçoit un e-mail individuel personnalisé avec son propre pixel
              d&apos;ouverture et ses propres liens suivis.
            </p>
          </div>
          {templates.length > 0 && (
            <select
              aria-label="Charger un modèle dans la campagne"
              defaultValue=""
              onChange={(e) => {
                const tpl = templates.find((t) => t.id === e.target.value);
                if (tpl) {
                  setSubjectTemplate(tpl.subject);
                  setBodyTemplate(tpl.body);
                }
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
            >
              <option value="">Importer un modèle...</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cmp-name" className="block text-xs font-semibold text-slate-700">
                  Nom de la campagne
                </label>
                <input
                  id="cmp-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex. Prospection clients Q1"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cmp-from" className="block text-xs font-semibold text-slate-700">
                  Expéditeur (De)
                </label>
                <select
                  id="cmp-from"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                >
                  <option value={userEmail}>{userEmail} (Gmail)</option>
                  {(settings.sendAsAliases ?? []).map((alias) => (
                    <option key={alias.email} value={alias.email}>
                      {alias.email} (Alias pro)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="cmp-subject" className="block text-xs font-semibold text-slate-700">
                Modèle d&apos;objet (variables : {'{{prenom}}'}, {'{{entreprise}}'})
              </label>
              <input
                id="cmp-subject"
                type="text"
                required
                value={subjectTemplate}
                onChange={(e) => setSubjectTemplate(e.target.value)}
                placeholder="Bonjour {{prenom}}, une idée pour {{entreprise}}"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cmp-body" className="block text-xs font-semibold text-slate-700">
                Modèle de message
              </label>
              <textarea
                id="cmp-body"
                rows={6}
                required
                value={bodyTemplate}
                onChange={(e) => setBodyTemplate(e.target.value)}
                placeholder={'Bonjour {{prenom}},\n\nJe souhaite vous partager notre proposition pour {{entreprise}}...'}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1 text-xs font-medium text-slate-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={trackOpens}
                  onChange={(e) => setTrackOpens(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                Suivi d&apos;ouverture individuel
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={trackLinks}
                  onChange={(e) => setTrackLinks(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                Suivi des clics individuel
              </label>
            </div>
          </div>

          {/* Right: CSV Recipients & Live Preview */}
          <div className="space-y-4 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="cmp-csv" className="text-xs font-semibold text-slate-700">
                  Destinataires CSV (max 50)
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Importer .csv
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="sr-only"
                    onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              <textarea
                id="cmp-csv"
                rows={5}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setPreviewIdx(0);
                }}
                placeholder={'email,prenom,entreprise\nclaire@exemple.fr,Claire,Atelier Nord'}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
              />
              <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
                <span className="font-semibold text-slate-800">{parsed.rows.length}</span>{' '}
                destinataire(s) valide(s)
                {parsed.invalidCount > 0 ? ` · ${parsed.invalidCount} ignoré(s)` : ''}
              </p>
            </div>

            {/* Live Merged Preview */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Aperçu personnalisé
                </span>
                {parsed.rows.length > 1 && (
                  <select
                    aria-label="Choisir le destinataire à prévisualiser"
                    value={previewIdx}
                    onChange={(e) => setPreviewIdx(Number(e.target.value))}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    {parsed.rows.map((r, i) => (
                      <option key={r.email} value={i}>
                        {r.email}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activeRecipient ? (
                <div className="mt-3 space-y-1.5 text-xs">
                  <p className="font-mono text-slate-500">À : {activeRecipient.email}</p>
                  <p className="font-semibold text-slate-900">
                    {interpolateTemplate(subjectTemplate || '(Objet vide)', activeRecipient.variables)}
                  </p>
                  <p className="whitespace-pre-wrap text-slate-600">
                    {interpolateTemplate(bodyTemplate || '(Message vide)', activeRecipient.variables)}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-500">
                  Saisissez ou importez un CSV contenant une colonne <span className="font-mono">email</span>.
                </p>
              )}
            </div>

            {feedback && (
              <div
                role="alert"
                className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  feedback.type === 'error'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Préparer l&apos;envoi ({parsed.rows.length})
            </button>
          </div>
        </form>
      </div>

      {/* Campaign History */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-900">Historique des campagnes</h3>
        </div>
        {campaigns.length === 0 ? (
          <p className="px-5 py-10 text-center text-xs text-slate-500">
            Aucune campagne envoyée pour le moment.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="px-5 py-3">Campagne</th>
                  <th className="px-3 py-3 text-right">Envoyés</th>
                  <th className="px-3 py-3 text-right">Ouverts</th>
                  <th className="px-3 py-3 text-right">Cliqués</th>
                  <th className="px-3 py-3 text-right">Répondus</th>
                  <th className="px-5 py-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {campaigns.map((c) => {
                  const openPct = c.sentCount > 0 ? Math.round((c.openCount / c.sentCount) * 100) : 0;
                  return (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-900">{c.name}</p>
                        <p className="truncate text-xs text-slate-500">{c.subjectTemplate}</p>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {c.sentCount}/{c.totalRecipients}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs font-semibold tabular-nums text-emerald-700">
                        {c.openCount} ({openPct}%)
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {c.clickCount}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {c.replyCount}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTimeFr(c.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={`Envoyer ${parsed.rows.length} e-mail(s) via Gmail ?`}
        description={`Expéditeur : ${fromEmail}. Chaque destinataire ci-dessous recevra un e-mail individuel envoyé via votre compte Gmail connecté.`}
        details={parsed.rows.slice(0, 6).map((r) => r.email).concat(
          parsed.rows.length > 6 ? [`... et ${parsed.rows.length - 6} autre(s) destinataire(s)`] : [],
        )}
        confirmLabel={`Envoyer ${parsed.rows.length} e-mail(s)`}
        loading={sending}
        onConfirm={handleConfirmSend}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
