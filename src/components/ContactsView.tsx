import { useMemo, useState } from 'react';
import { Mail, Plus, Search, Trash2 } from 'lucide-react';
import { formatRelativeFr } from '../lib/api';
import { isValidEmail } from '../lib/trackingLogic';
import type { CrmContact } from '../lib/types';

interface ContactsViewProps {
  contacts: CrmContact[];
  onSaveContact: (payload: {
    email: string;
    fullName: string;
    company: string;
    notes: string;
    tags: string[];
  }) => Promise<void>;
  onDeleteContact: (contact: CrmContact) => void;
  onWriteToContact: (contact: CrmContact) => void;
}

export function ContactsView({
  contacts,
  onSaveContact,
  onDeleteContact,
  onWriteToContact,
}: ContactsViewProps) {
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [company, setCompany] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.email.toLowerCase().includes(q) ||
        c.fullName.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q),
    );
  }, [contacts, search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isValidEmail(email)) {
      setError('Adresse e-mail invalide.');
      return;
    }
    setSaving(true);
    try {
      await onSaveContact({
        email: email.trim(),
        fullName: fullName.trim(),
        company: company.trim(),
        notes: notes.trim(),
        tags: [],
      });
      setEmail('');
      setFullName('');
      setCompany('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de lenregistrement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Add/Update Contact */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
        <h2 className="text-base font-bold text-slate-900">Ajouter un contact CRM</h2>
        <p className="mt-1 text-xs text-slate-500">
          Les destinataires de vos e-mails suivis sont aussi ajoutés automatiquement ici.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="ct-email" className="block text-xs font-semibold text-slate-700">
              Adresse e-mail
            </label>
            <input
              id="ct-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="contact@entreprise.fr"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="ct-name" className="block text-xs font-semibold text-slate-700">
              Nom complet
            </label>
            <input
              id="ct-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ex. Julien Bernard"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="ct-company" className="block text-xs font-semibold text-slate-700">
              Entreprise
            </label>
            <input
              id="ct-company"
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Ex. Studio Horizon"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="ct-notes" className="block text-xs font-semibold text-slate-700">
              Notes
            </label>
            <textarea
              id="ct-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contexte, prochaine étape..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {saving ? 'Enregistrement...' : 'Enregistrer le contact'}
          </button>
        </form>
      </div>

      {/* Contacts Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-8">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Contacts ({filtered.length})
          </h3>
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <label htmlFor="crm-search" className="sr-only">
              Rechercher un contact
            </label>
            <input
              id="crm-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nom, e-mail, entreprise..."
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">
            Aucun contact enregistré pour le moment.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="px-5 py-3">Contact</th>
                  <th className="px-3 py-3 text-right">Envoyés</th>
                  <th className="px-3 py-3 text-right">Ouvertures</th>
                  <th className="px-3 py-3 text-right">Clics</th>
                  <th className="px-3 py-3 text-right">Dernière activité</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((ct) => (
                  <tr key={ct.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-900">{ct.fullName || ct.email}</p>
                      <p className="text-xs text-slate-500">
                        {ct.email}
                        {ct.company ? ` · ${ct.company}` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                      {ct.emailsSent}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs font-semibold tabular-nums text-emerald-700">
                      {ct.totalOpens}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                      {ct.totalClicks}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatRelativeFr(ct.lastActivityAt)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onWriteToContact(ct)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                          Écrire
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteContact(ct)}
                          aria-label={`Supprimer le contact ${ct.email}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
