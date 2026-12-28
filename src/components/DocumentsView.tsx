import { useState } from 'react';
import {
  BookOpen,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileUp,
  Link2,
  Send,
  Trash2,
} from 'lucide-react';
import { formatDurationFr } from '../lib/analytics';
import { formatBytes, formatRelativeFr } from '../lib/api';
import { isSafeRedirectUrl } from '../lib/trackingLogic';
import type { TrackedDocument } from '../lib/types';

interface DocumentsViewProps {
  documents: TrackedDocument[];
  trackingBaseUrl: string;
  onCreateDocument: (payload: {
    title: string;
    externalUrl?: string;
    fileName?: string;
    mimeType?: string;
    contentBase64?: string;
  }) => Promise<void>;
  onDeleteDocument: (doc: TrackedDocument) => void;
  onShareByEmail: (doc: TrackedDocument) => void;
}

export function DocumentsView({
  documents,
  trackingBaseUrl,
  onCreateDocument,
  onDeleteDocument,
  onShareByEmail,
}: DocumentsViewProps) {
  const [mode, setMode] = useState<'file' | 'url'>('file');
  const [title, setTitle] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const base = trackingBaseUrl.replace(/\/+$/, '');

  const readFileBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
      reader.readAsDataURL(file);
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Veuillez indiquer un titre pour votre document.');
      return;
    }

    if (mode === 'url') {
      if (!isSafeRedirectUrl(externalUrl)) {
        setError('Veuillez saisir une URL valide commençant par http:// ou https://.');
        return;
      }
      setSaving(true);
      try {
        await onCreateDocument({ title: title.trim(), externalUrl: externalUrl.trim() });
        setTitle('');
        setExternalUrl('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur lors de la création.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!selectedFile) {
      setError('Veuillez sélectionner un fichier à héberger (max 4 Mo).');
      return;
    }
    if (selectedFile.size > 4 * 1024 * 1024) {
      setError('Le fichier dépasse la limite de 4 Mo.');
      return;
    }

    setSaving(true);
    try {
      const contentBase64 = await readFileBase64(selectedFile);
      await onCreateDocument({
        title: title.trim(),
        fileName: selectedFile.name,
        mimeType: selectedFile.type || 'application/octet-stream',
        contentBase64,
      });
      setTitle('');
      setSelectedFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'import.");
    } finally {
      setSaving(false);
    }
  };

  const copyLink = async (doc: TrackedDocument) => {
    try {
      await navigator.clipboard.writeText(`${base}/api/t/doc/${doc.id}`);
      setCopiedId(doc.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Create Tracked Document */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
        <h2 className="text-base font-bold text-slate-900">Créer un lien de document suivi</h2>
        <p className="mt-1 text-xs text-slate-500">
          Importez un PDF pour activer le lecteur interactif avec temps passé page par page, ou
          créez un lien externe suivi.
        </p>

        <div className="mt-4 flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          <button
            type="button"
            onClick={() => setMode('file')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'file' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Importer un PDF / fichier
          </button>
          <button
            type="button"
            onClick={() => setMode('url')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'url' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Lien externe
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="doc-title" className="block text-xs font-semibold text-slate-700">
              Titre du document
            </label>
            <input
              id="doc-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Proposition commerciale 2026"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {mode === 'file' ? (
            <div>
              <label htmlFor="doc-file" className="block text-xs font-semibold text-slate-700">
                Fichier (PDF recommandé pour suivi page par page — max 4 Mo)
              </label>
              <input
                id="doc-file"
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedFile(file);
                  if (file && !title.trim()) {
                    setTitle(file.name.replace(/\.[^.]+$/, ''));
                  }
                }}
                className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="doc-url" className="block text-xs font-semibold text-slate-700">
                URL du document (Google Drive, Notion, PDF en ligne...)
              </label>
              <input
                id="doc-url"
                type="url"
                required
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://docs.google.com/..."
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          )}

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
            {mode === 'file' ? (
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {saving ? 'Génération...' : 'Générer le lien suivi'}
          </button>
        </form>
      </div>

      {/* Tracked Documents List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-900">
            Documents suivis ({documents.length})
          </h3>
        </div>

        {documents.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-slate-500">
            Aucun document suivi créé. Importez un PDF ou ajoutez une URL à gauche.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {documents.map((doc) => {
              const link = `${base}/api/t/doc/${doc.id}`;
              const isPdf = Boolean(
                !doc.externalUrl &&
                  ((doc.mimeType && doc.mimeType.toLowerCase().includes('pdf')) ||
                    (doc.fileName && doc.fileName.toLowerCase().endsWith('.pdf'))),
              );
              const pageMetrics = doc.pageMetrics ?? [];
              const maxPageSec = Math.max(1, ...pageMetrics.map((m) => m.totalSeconds));

              return (
                <li key={doc.id} className="px-5 py-4 hover:bg-slate-50/50">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">{doc.title}</p>
                        {isPdf && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            Lecteur PDF suivi
                          </span>
                        )}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                        <span>{doc.fileName || 'Redirection suivie'}</span>
                        <span>·</span>
                        <span>{formatBytes(doc.fileSize)}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 tabular-nums">
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          {doc.viewCount} vue{doc.viewCount > 1 ? 's' : ''}
                        </span>
                        {isPdf && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 tabular-nums">
                              <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                              {formatDurationFr(doc.totalReadSeconds)} lu
                            </span>
                          </>
                        )}
                        {doc.lastViewedAt && <span>· Dernière vue {formatRelativeFr(doc.lastViewedAt)}</span>}
                      </p>
                      <p className="mt-1.5 truncate font-mono text-xs text-slate-400">{link}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isPdf && (
                        <a
                          href={`/v/doc/${doc.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          Lecteur
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => copyLink(doc)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        {copiedId === doc.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedId === doc.id ? 'Copié' : 'Copier'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onShareByEmail(doc)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3 w-3" aria-hidden="true" />
                        Envoyer
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteDocument(doc)}
                        aria-label={`Supprimer le document ${doc.title}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Per-Page PDF Reading Time Breakdown */}
                  {isPdf && (
                    <div className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Temps passé par page
                      </p>
                      {pageMetrics.length === 0 ? (
                        <p className="mt-1 text-xs text-slate-500">
                          Aucune lecture enregistrée pour l&apos;instant. Partagez le lien ou testez
                          le lecteur ci-dessus.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5">
                          {pageMetrics.map((pm) => {
                            const widthPct = Math.max(6, Math.round((pm.totalSeconds / maxPageSec) * 100));
                            return (
                              <div key={pm.pageNumber} className="flex items-center gap-3 text-xs">
                                <span className="w-16 font-mono text-slate-600 shrink-0 tabular-nums">
                                  Page {pm.pageNumber}
                                </span>
                                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                                  <div
                                    className="h-full rounded-full bg-emerald-600 transition-all"
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                                <span className="w-24 text-right font-mono font-semibold text-slate-800 shrink-0 tabular-nums">
                                  {formatDurationFr(pm.totalSeconds)}
                                </span>
                                <span className="w-14 text-right text-[11px] text-slate-400 shrink-0 tabular-nums">
                                  {pm.viewCount} vue{pm.viewCount > 1 ? 's' : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
