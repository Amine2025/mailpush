import { useState } from 'react';
import { Bell, Check, Plus, Save, Star, Trash2 } from 'lucide-react';
import { isValidEmail } from '../lib/trackingLogic';
import type { SendAsAlias, UserSettings } from '../lib/types';

interface SettingsViewProps {
  userEmail: string;
  settings: UserSettings;
  trackingBaseUrl: string;
  onSaveSettings: (next: UserSettings) => Promise<void>;
}

export function SettingsView({
  userEmail,
  settings,
  trackingBaseUrl,
  onSaveSettings,
}: SettingsViewProps) {
  const [form, setForm] = useState<UserSettings>({
    ...settings,
    sendAsAliases: settings.sendAsAliases ?? [],
  });
  const [newAliasEmail, setNewAliasEmail] = useState('');
  const [newAliasName, setNewAliasName] = useState('');
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
  };

  const handleAddAlias = () => {
    setAliasError(null);
    const cleanEmail = newAliasEmail.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      setAliasError('Veuillez saisir une adresse e-mail professionnelle valide.');
      return;
    }
    if (cleanEmail === userEmail.toLowerCase()) {
      setAliasError('Votre adresse Gmail principale est déjà disponible par défaut.');
      return;
    }
    if (form.sendAsAliases.some((a) => a.email === cleanEmail)) {
      setAliasError('Cette adresse professionnelle est déjà enregistrée.');
      return;
    }
    const nextAlias: SendAsAlias = {
      email: cleanEmail,
      displayName: newAliasName.trim(),
      isDefault: form.sendAsAliases.length === 0,
    };
    setForm((prev) => ({
      ...prev,
      sendAsAliases: [...prev.sendAsAliases, nextAlias],
    }));
    setNewAliasEmail('');
    setNewAliasName('');
  };

  const handleSetDefaultAlias = (targetEmail: string | null) => {
    setForm((prev) => ({
      ...prev,
      sendAsAliases: prev.sendAsAliases.map((a) => ({
        ...a,
        isDefault: targetEmail !== null && a.email === targetEmail,
      })),
    }));
  };

  const handleRemoveAlias = (targetEmail: string) => {
    setForm((prev) => ({
      ...prev,
      sendAsAliases: prev.sendAsAliases.filter((a) => a.email !== targetEmail),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      await onSaveSettings(form);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const hasDefaultAlias = form.sendAsAliases.some((a) => a.isDefault);

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
      {/* Professional Send-As Aliases linked to Gmail */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-slate-900">
          Adresses d&apos;expédition (E&#8209;mail professionnel lié à Gmail)
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Ajoutez votre adresse professionnelle reliée à{' '}
          <span className="font-mono font-medium text-slate-700">{userEmail}</span> dans{' '}
          <span className="font-medium text-slate-700">
            Gmail → Paramètres → Comptes et importation → Envoyer des e&#8209;mails en tant que
          </span>
          . Gmail enverra directement vos e&#8209;mails suivis depuis cette adresse professionnelle.
        </p>

        <ul className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          <li className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
            <div className="min-w-0">
              <p className="truncate font-mono font-semibold text-slate-900">{userEmail}</p>
              <p className="text-slate-500">Compte Gmail connecté</p>
            </div>
            {!hasDefaultAlias ? (
              <span className="font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                Expéditeur par défaut
              </span>
            ) : (
              <button
                type="button"
                onClick={() => handleSetDefaultAlias(null)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Définir par défaut
              </button>
            )}
          </li>

          {form.sendAsAliases.map((alias) => (
            <li
              key={alias.email}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="min-w-0">
                <p className="truncate font-mono font-semibold text-slate-900">{alias.email}</p>
                <p className="truncate text-slate-500">
                  {alias.displayName || 'Alias professionnel vérifié dans Gmail'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {alias.isDefault ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap">
                    <Star className="h-3.5 w-3.5 fill-emerald-600 text-emerald-600" aria-hidden="true" />
                    Par défaut
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSetDefaultAlias(alias.email)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Définir par défaut
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveAlias(alias.email)}
                  aria-label={`Retirer l'adresse ${alias.email}`}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-4 grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label htmlFor="alias-email" className="block text-xs font-semibold text-slate-700">
              Adresse professionnelle
            </label>
            <input
              id="alias-email"
              type="email"
              value={newAliasEmail}
              onChange={(e) => setNewAliasEmail(e.target.value)}
              placeholder="contact@monentreprise.com"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="alias-name" className="block text-xs font-semibold text-slate-700">
              Nom affiché (optionnel)
            </label>
            <input
              id="alias-name"
              type="text"
              value={newAliasName}
              onChange={(e) => setNewAliasName(e.target.value)}
              placeholder="Ex. Prénom — Société"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
          <div className="flex items-end sm:col-span-3">
            <button
              type="button"
              onClick={handleAddAlias}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Ajouter
            </button>
          </div>
        </div>

        {aliasError && (
          <p role="alert" className="mt-2 text-xs font-medium text-red-600">
            {aliasError}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-bold text-slate-900">Paramètres de suivi par défaut</h2>
        <p className="mt-1 text-xs text-slate-500">
          Serveur de suivi actif : <span className="font-mono text-slate-700">{trackingBaseUrl}</span>
        </p>

        <div className="mt-5 space-y-3.5 text-sm">
          <label className="flex cursor-pointer items-center justify-between gap-4 border-b border-slate-100 pb-3.5">
            <div>
              <p className="font-medium text-slate-900">Suivi d&apos;ouverture (Pixel 1×1)</p>
              <p className="text-xs text-slate-500">
                Activer automatiquement la double-coche verte sur chaque nouvel e-mail.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.trackOpensDefault}
              onChange={(e) => setForm({ ...form, trackOpensDefault: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-4 border-b border-slate-100 pb-3.5">
            <div>
              <p className="font-medium text-slate-900">Suivi des clics sur les liens</p>
              <p className="text-xs text-slate-500">
                Convertir automatiquement les URLs https:// en liens mesurés avec redirection.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.trackLinksDefault}
              onChange={(e) => setForm({ ...form, trackLinksDefault: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <p className="font-medium text-slate-900">Surveillance automatique des réponses</p>
              <p className="text-xs text-slate-500">
                Vérifier les fils Gmail et déclencher un rappel en l&apos;absence de réponse.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.monitorReplyDefault}
              onChange={(e) => setForm({ ...form, monitorReplyDefault: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h3 className="text-base font-bold text-slate-900">Seuils de rappels et notifications</h3>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="set-not-opened" className="block text-xs font-semibold text-slate-700">
              Rappel si non ouvert après (heures)
            </label>
            <input
              id="set-not-opened"
              type="number"
              min={1}
              max={720}
              value={form.notOpenedHours}
              onChange={(e) => setForm({ ...form, notOpenedHours: Number(e.target.value) })}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="set-no-reply" className="block text-xs font-semibold text-slate-700">
              Rappel si sans réponse après (heures)
            </label>
            <input
              id="set-no-reply"
              type="number"
              min={1}
              max={720}
              value={form.monitorReplyHours}
              onChange={(e) => setForm({ ...form, monitorReplyHours: Number(e.target.value) })}
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-5 space-y-3 border-t border-slate-100 pt-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.desktopNotifications}
                onChange={(e) => setForm({ ...form, desktopNotifications: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              Notifications bureau temps réel (ouvertures &amp; clics)
            </label>
            {notifPerm === 'default' && (
              <button
                type="button"
                onClick={requestBrowserNotifications}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                Autoriser les notifications navigateur
              </button>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={form.soundNotifications}
              onChange={(e) => setForm({ ...form, soundNotifications: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
            Signal sonore discret lors d&apos;une nouvelle ouverture
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h3 className="text-base font-bold text-slate-900">Signature d&apos;e-mail</h3>

        <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={form.includeSignature}
            onChange={(e) => setForm({ ...form, includeSignature: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600"
          />
          Ajouter ma signature par défaut en pied de message
        </label>

        <div className="mt-3">
          <label htmlFor="set-signature" className="sr-only">
            Texte de la signature
          </label>
          <textarea
            id="set-signature"
            rows={3}
            value={form.signatureText}
            onChange={(e) => setForm({ ...form, signatureText: e.target.value })}
            placeholder="Cordialement,\nVotre Nom — Poste"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {saving ? 'Sauvegarde...' : 'Enregistrer les paramètres'}
        </button>

        {savedNotice && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <Check className="h-4 w-4" aria-hidden="true" />
            Paramètres sauvegardés
          </span>
        )}
      </div>
    </form>
  );
}
