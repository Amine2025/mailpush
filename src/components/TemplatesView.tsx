import { useState } from 'react';
import { Edit2, Plus, Send, Trash2 } from 'lucide-react';
import type { EmailTemplate } from '../lib/types';

interface TemplatesViewProps {
  templates: EmailTemplate[];
  onSaveTemplate: (payload: {
    id?: string;
    name: string;
    category: string;
    subject: string;
    body: string;
  }) => Promise<void>;
  onDeleteTemplate: (template: EmailTemplate) => void;
  onUseTemplate: (template: EmailTemplate) => void;
}

const CATEGORIES = ['Prospection', 'Relance', 'Proposition', 'Partenariat', 'Support'];

export function TemplatesView({
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onUseTemplate,
}: TemplatesViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setCategory(CATEGORIES[0]);
    setSubject('');
    setBody('');
    setError(null);
  };

  const startEdit = (tpl: EmailTemplate) => {
    setEditingId(tpl.id);
    setName(tpl.name);
    setCategory(tpl.category);
    setSubject(tpl.subject);
    setBody(tpl.body);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !subject.trim() || !body.trim()) {
      setError('Veuillez remplir le nom, lobjet et le contenu du modèle.');
      return;
    }
    setSaving(true);
    try {
      await onSaveTemplate({
        id: editingId ?? undefined,
        name: name.trim(),
        category,
        subject: subject.trim(),
        body,
      });
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de lenregistrement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Editor */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
        <h2 className="text-base font-bold text-slate-900">
          {editingId ? 'Modifier le modèle' : 'Créer un modèle'}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Utilisez des variables comme <span className="font-mono">{'{{prenom}}'}</span> ou{' '}
          <span className="font-mono">{'{{entreprise}}'}</span> pour vos campagnes.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="tpl-name" className="block text-xs font-semibold text-slate-700">
              Nom du modèle
            </label>
            <input
              id="tpl-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex. Relance J+3 après devis"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tpl-cat" className="block text-xs font-semibold text-slate-700">
              Catégorie
            </label>
            <select
              id="tpl-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tpl-subject" className="block text-xs font-semibold text-slate-700">
              Objet par défaut
            </label>
            <input
              id="tpl-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Suite à notre échange"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tpl-body" className="block text-xs font-semibold text-slate-700">
              Corps du message
            </label>
            <textarea
              id="tpl-body"
              rows={6}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Bonjour {{prenom}},..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Enregistrement...' : editingId ? 'Mettre à jour' : 'Enregistrer le modèle'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Annuler
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Saved Templates List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-900">
            Modèles enregistrés ({templates.length})
          </h3>
        </div>

        {templates.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">
            Aucun modèle enregistré. Créez votre premier modèle réutilisable à gauche.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {templates.map((tpl) => (
              <li key={tpl.id} className="px-5 py-4 hover:bg-slate-50/70">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">{tpl.name}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {tpl.category} · Utilisé{' '}
                      <span className="font-mono tabular-nums">{tpl.usageCount}</span> fois
                    </p>
                    <p className="mt-2 text-xs font-semibold text-slate-800">{tpl.subject}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">{tpl.body}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUseTemplate(tpl)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3 w-3" aria-hidden="true" />
                      Utiliser
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(tpl)}
                      aria-label={`Modifier le modèle ${tpl.name}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl)}
                      aria-label={`Supprimer le modèle ${tpl.name}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
