import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSignature,
  Printer,
  RotateCcw,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatDateTimeFr } from '../lib/api';
import { BrandLogo } from './BrandMark';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PublicRoute =
  | { kind: 'doc'; id: string }
  | { kind: 'poll'; id: string }
  | { kind: 'video'; id: string }
  | { kind: 'sign'; id: string };

export function parsePublicRoute(pathname: string): PublicRoute | null {
  const m = pathname.match(/^\/v\/(doc|poll|video|sign)\/([A-Za-z0-9_-]{4,64})\/?$/);
  if (!m) return null;
  return { kind: m[1] as PublicRoute['kind'], id: m[2] };
}

function PublicShell({
  subtitle,
  children,
}: {
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white print:hidden">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <BrandLogo />
          <span className="text-xs font-medium text-slate-500">{subtitle}</span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}

// ============================================================================
// 1. PUBLIC TRACKED PDF VIEWER (/v/doc/:id)
// ============================================================================
interface PublicDocMeta {
  id: string;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number;
  hasFile: boolean;
}

function PublicPdfViewer({ docId }: { docId: string }) {
  const [meta, setMeta] = useState<PublicDocMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [rendering, setRendering] = useState(false);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageStartMsRef = useRef<number>(Date.now());
  const currentPageRef = useRef<number>(1);
  const seenPagesRef = useRef<Set<number>>(new Set());

  const sendHeartbeat = useCallback(
    (page: number, secondsDelta: number, isNewPageView: boolean, useBeacon = false) => {
      if (secondsDelta <= 0 && !isNewPageView) return;
      const body = JSON.stringify({
        pageNumber: page,
        secondsDelta: Math.min(300, Math.max(0, Math.round(secondsDelta))),
        isNewPageView,
      });
      const url = `/api/public/doc/${encodeURIComponent(docId)}/heartbeat`;
      if (useBeacon && typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob([body], { type: 'application/json' });
          navigator.sendBeacon(url, blob);
          return;
        } catch {
          // Fall back to fetch keepalive
        }
      }
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: useBeacon,
      }).catch(() => {});
    },
    [docId],
  );

  useEffect(() => {
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const init = async () => {
      try {
        const resp = await fetch(`/api/public/doc/${encodeURIComponent(docId)}`);
        if (!resp.ok) {
          setError('Ce document est introuvable ou a été supprimé.');
          setLoading(false);
          return;
        }
        const data = (await resp.json()) as { document: PublicDocMeta };
        if (cancelled) return;
        setMeta(data.document);

        if (!data.document.hasFile) {
          setError('Aucun fichier PDF associé à ce lien.');
          setLoading(false);
          return;
        }

        const loadingTask = pdfjsLib.getDocument({
          url: `/api/public/doc/${encodeURIComponent(docId)}/file`,
        });
        activeTask = loadingTask;
        const pdf = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages);
        setPageNum(1);
        currentPageRef.current = 1;
        pageStartMsRef.current = Date.now();
        seenPagesRef.current.add(1);
        sendHeartbeat(1, 0, true);
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError("Impossible de charger l'aperçu PDF. Vous pouvez toutefois le télécharger.");
          setLoading(false);
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      void activeTask?.destroy();
    };
  }, [docId, sendHeartbeat]);

  // Render active page on canvas
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas || numPages === 0) return;

    let cancelled = false;
    setRendering(true);

    const renderPage = async () => {
      try {
        const page = await pdf.getPage(pageNum);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch {
        // Ignore cancelled render task
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [pageNum, scale, numPages]);

  // Periodic 5-second dwell-time heartbeat + flush on pagehide/visibilitychange
  useEffect(() => {
    if (numPages === 0) return;

    const flush = (useBeacon: boolean) => {
      const elapsedSec = Math.floor((Date.now() - pageStartMsRef.current) / 1000);
      if (elapsedSec > 0) {
        pageStartMsRef.current = Date.now();
        sendHeartbeat(currentPageRef.current, elapsedSec, false, useBeacon);
      }
    };

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        flush(false);
      }
    }, 5000);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flush(true);
      } else {
        pageStartMsRef.current = Date.now();
      }
    };
    const onPageHide = () => flush(true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      flush(true);
    };
  }, [numPages, sendHeartbeat]);

  const goToPage = (next: number) => {
    const clamped = Math.max(1, Math.min(numPages, next));
    if (clamped === pageNum) return;
    const elapsedSec = Math.floor((Date.now() - pageStartMsRef.current) / 1000);
    if (elapsedSec > 0) {
      sendHeartbeat(currentPageRef.current, elapsedSec, false);
    }
    const isNew = !seenPagesRef.current.has(clamped);
    seenPagesRef.current.add(clamped);
    currentPageRef.current = clamped;
    pageStartMsRef.current = Date.now();
    if (isNew) {
      sendHeartbeat(clamped, 0, true);
    }
    setPageNum(clamped);
  };

  return (
    <PublicShell subtitle="Lecteur de document sécurisé">
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Chargement du document PDF...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
          <h1 className="mt-3 text-base font-bold text-slate-900">Document indisponible</h1>
          <p className="mt-1 text-sm text-slate-600">{error}</p>
          {meta?.hasFile && (
            <a
              href={`/api/public/doc/${encodeURIComponent(docId)}/file`}
              download={meta.fileName || 'document.pdf'}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Télécharger le PDF
            </a>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-slate-900">{meta?.title}</h1>
              <p className="text-xs text-slate-500">{meta?.fileName}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => goToPage(pageNum - 1)}
                  disabled={pageNum <= 1}
                  aria-label="Page précédente"
                  className="p-1.5 text-slate-700 hover:bg-white disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-2.5 font-mono text-xs font-semibold text-slate-800 tabular-nums">
                  {pageNum} / {numPages}
                </span>
                <button
                  type="button"
                  onClick={() => goToPage(pageNum + 1)}
                  disabled={pageNum >= numPages}
                  aria-label="Page suivante"
                  className="p-1.5 text-slate-700 hover:bg-white disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
                  aria-label="Zoom arrière"
                  className="p-1.5 text-slate-700 hover:bg-white"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="px-2 font-mono text-xs text-slate-700 tabular-nums">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.2).toFixed(2))))}
                  aria-label="Zoom avant"
                  className="p-1.5 text-slate-700 hover:bg-white"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>

              <a
                href={`/api/public/doc/${encodeURIComponent(docId)}/file`}
                download={meta?.fileName || 'document.pdf'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Télécharger
              </a>
            </div>
          </div>

          <div className="flex justify-center overflow-auto rounded-xl border border-slate-200 bg-slate-200/70 p-4 sm:p-6">
            <div className="relative rounded bg-white shadow-md">
              <canvas ref={canvasRef} className="block max-w-full" />
              {rendering && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/60 text-xs font-medium text-slate-600">
                  Affichage de la page {pageNum}...
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </PublicShell>
  );
}

// ============================================================================
// 2. PUBLIC POLL VIEWER (/v/poll/:id)
// ============================================================================
interface PublicPollData {
  id: string;
  question: string;
  options: Array<{ index: number; label: string; votes: number; percent: number }>;
  totalVotes: number;
}

function PublicPollViewer({ pollId }: { pollId: string }) {
  const [poll, setPoll] = useState<PublicPollData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [voterLabel, setVoterLabel] = useState('');
  const [votedIndex, setVotedIndex] = useState<number | null>(() => {
    const param = new URLSearchParams(window.location.search).get('voted');
    if (param === null) return null;
    const n = Number(param);
    return Number.isInteger(n) ? n : null;
  });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/poll/${encodeURIComponent(pollId)}`)
      .then(async (resp) => {
        if (!resp.ok) throw new Error('Ce sondage est introuvable ou a été supprimé.');
        const data = (await resp.json()) as { poll: PublicPollData };
        if (!cancelled) setPoll(data.poll);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erreur de chargement.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pollId]);

  const handleVote = async (optionIndex: number) => {
    setSubmitting(true);
    setError(null);
    try {
      const resp = await fetch(`/api/public/poll/${encodeURIComponent(pollId)}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optionIndex, voterLabel: voterLabel.trim() }),
      });
      if (!resp.ok) throw new Error('Impossible de comptabiliser votre vote.');
      const data = (await resp.json()) as { poll: PublicPollData };
      setPoll(data.poll);
      setVotedIndex(optionIndex);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du vote.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicShell subtitle="Sondage interactif">
      <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">Chargement du sondage...</p>
        ) : !poll ? (
          <div className="py-8 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
            <h1 className="mt-3 text-base font-bold text-slate-900">Sondage introuvable</h1>
            <p className="mt-1 text-sm text-slate-600">
              {error || 'Ce lien de sondage a expiré ou a été supprimé.'}
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                Votre avis en un clic
              </p>
              <h1 className="mt-1.5 text-xl font-bold text-slate-900">{poll.question}</h1>
            </div>

            {votedIndex !== null && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  Merci ! Votre réponse « {poll.options[votedIndex]?.label || 'enregistrée'} » a bien
                  été prise en compte.
                </span>
              </div>
            )}

            {votedIndex === null && (
              <div>
                <label htmlFor="public-poll-voter" className="block text-xs font-semibold text-slate-700">
                  Votre nom ou e-mail (optionnel)
                </label>
                <input
                  id="public-poll-voter"
                  type="text"
                  value={voterLabel}
                  onChange={(e) => setVoterLabel(e.target.value)}
                  placeholder="Ex. Claire Martin"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            )}

            <div className="space-y-3">
              {poll.options.map((opt) => {
                const isSelected = votedIndex === opt.index;
                if (votedIndex === null) {
                  return (
                    <button
                      key={opt.index}
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleVote(opt.index)}
                      className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-left text-sm font-semibold text-slate-900 transition-colors hover:border-emerald-600 hover:bg-emerald-50/40 disabled:opacity-60"
                    >
                      <span>{opt.label}</span>
                      <span className="text-xs font-medium text-emerald-700">Voter</span>
                    </button>
                  );
                }

                return (
                  <div
                    key={opt.index}
                    className={`rounded-lg border p-3.5 ${
                      isSelected ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold text-slate-900">{opt.label}</span>
                      <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                        {opt.percent}% ({opt.votes})
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-emerald-600 transition-all"
                        style={{ width: `${opt.percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="text-right font-mono text-xs text-slate-400 tabular-nums">
              Total : {poll.totalVotes} réponse{poll.totalVotes > 1 ? 's' : ''}
            </p>
          </div>
        )}
      </div>
    </PublicShell>
  );
}

// ============================================================================
// 3. PUBLIC VIDEO MESSAGE VIEWER (/v/video/:id)
// ============================================================================
interface PublicVideoMeta {
  id: string;
  title: string;
  description: string;
  mimeType: string;
  durationSec: number;
  ctaLabel: string;
  ctaUrl: string;
}

function PublicVideoViewer({ videoId }: { videoId: string }) {
  const [video, setVideo] = useState<PublicVideoMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const initialPlayedRef = useRef(false);
  const lastReportedTimeRef = useRef(0);
  const pendingSecRef = useRef(0);

  const sendProgress = useCallback(
    (payload: {
      isInitialPlay?: boolean;
      watchSecondsDelta?: number;
      percentWatched?: number;
      ctaClicked?: boolean;
    }) => {
      void fetch(`/api/public/video/${encodeURIComponent(videoId)}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
    },
    [videoId],
  );

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/video/${encodeURIComponent(videoId)}`)
      .then(async (resp) => {
        if (!resp.ok) throw new Error('Ce message vidéo est introuvable ou a été supprimé.');
        const data = (await resp.json()) as { video: PublicVideoMeta };
        if (!cancelled) setVideo(data.video);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erreur de chargement.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  const flushWatchProgress = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : video?.durationSec || 0;
    const pct = duration > 0 ? Math.min(100, Math.round((el.currentTime / duration) * 100)) : 0;
    const delta = Math.round(pendingSecRef.current);
    if (delta > 0 || pct > 0) {
      pendingSecRef.current = 0;
      sendProgress({ watchSecondsDelta: delta, percentWatched: pct });
    }
  }, [sendProgress, video?.durationSec]);

  useEffect(() => {
    const onPageHide = () => flushWatchProgress();
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [flushWatchProgress]);

  const handlePlay = () => {
    const el = videoRef.current;
    lastReportedTimeRef.current = el?.currentTime ?? 0;
    if (!initialPlayedRef.current) {
      initialPlayedRef.current = true;
      sendProgress({ isInitialPlay: true });
    }
  };

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    const diff = el.currentTime - lastReportedTimeRef.current;
    if (diff > 0 && diff < 3) {
      pendingSecRef.current += diff;
    }
    lastReportedTimeRef.current = el.currentTime;
    if (pendingSecRef.current >= 5) {
      flushWatchProgress();
    }
  };

  return (
    <PublicShell subtitle="Message vidéo personnalisé">
      <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <p className="p-12 text-center text-sm text-slate-500">Chargement de la vidéo...</p>
        ) : !video ? (
          <div className="p-10 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
            <h1 className="mt-3 text-base font-bold text-slate-900">Vidéo introuvable</h1>
            <p className="mt-1 text-sm text-slate-600">{error}</p>
          </div>
        ) : (
          <>
            <div className="bg-slate-950">
              <video
                ref={videoRef}
                controls
                playsInline
                onPlay={handlePlay}
                onTimeUpdate={handleTimeUpdate}
                onPause={flushWatchProgress}
                onEnded={() => {
                  sendProgress({ watchSecondsDelta: Math.round(pendingSecRef.current), percentWatched: 100 });
                  pendingSecRef.current = 0;
                }}
                src={`/api/public/video/${encodeURIComponent(video.id)}/stream`}
                className="aspect-video w-full"
              />
            </div>

            <div className="space-y-4 p-6">
              <div>
                <h1 className="text-xl font-bold text-slate-900">{video.title}</h1>
                {video.description && (
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                    {video.description}
                  </p>
                )}
              </div>

              {video.ctaLabel && video.ctaUrl && (
                <div className="pt-2">
                  <a
                    href={video.ctaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sendProgress({ ctaClicked: true })}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                  >
                    {video.ctaLabel}
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </PublicShell>
  );
}

// ============================================================================
// 4. PUBLIC ESIGNATURE VIEWER (/v/sign/:id)
// ============================================================================
interface PublicSignatureData {
  id: string;
  title: string;
  documentId: string | null;
  documentText: string;
  signerName: string;
  signerEmail: string;
  status: 'pending' | 'signed';
  signedName: string | null;
  signatureDataUrl: string | null;
  signedAt: string | null;
  signerIpMasked: string | null;
  documentHash: string;
}

function PublicSignatureViewer({ reqId }: { reqId: string }) {
  const [sig, setSig] = useState<PublicSignatureData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signedName, setSignedName] = useState('');
  const [consent, setConsent] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/sign/${encodeURIComponent(reqId)}`)
      .then(async (resp) => {
        if (!resp.ok) throw new Error('Cette demande de signature est introuvable.');
        const data = (await resp.json()) as { signature: PublicSignatureData };
        if (!cancelled) {
          setSig(data.signature);
          setSignedName(data.signature.signerName || '');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erreur de chargement.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reqId]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    drawingRef.current = true;
    setHasStroke(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const clearPad = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const handleSignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!signedName.trim()) {
      setFormError('Veuillez saisir votre nom complet.');
      return;
    }
    if (!hasStroke || !canvasRef.current) {
      setFormError('Veuillez tracer votre signature manuscrite dans le cadre prévu.');
      return;
    }
    if (!consent) {
      setFormError('Veuillez cocher la case de consentement avant de signer.');
      return;
    }

    setSubmitting(true);
    try {
      const signatureDataUrl = canvasRef.current.toDataURL('image/png');
      const resp = await fetch(`/api/public/sign/${encodeURIComponent(reqId)}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signedName: signedName.trim(),
          signatureDataUrl,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || 'Impossible de valider la signature.');
      }
      const data = (await resp.json()) as { signature: PublicSignatureData };
      setSig(data.signature);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la signature.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicShell subtitle="Signature électronique sécurisée">
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        {loading ? (
          <p className="py-10 text-center text-sm text-slate-500">Chargement du document...</p>
        ) : !sig ? (
          <div className="py-10 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
            <h1 className="mt-3 text-base font-bold text-slate-900">Document introuvable</h1>
            <p className="mt-1 text-sm text-slate-600">{error}</p>
          </div>
        ) : sig.status === 'signed' ? (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Document signé électroniquement
                </p>
                <h1 className="mt-1 text-xl font-bold text-slate-900">{sig.title}</h1>
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 print:hidden whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Imprimer le certificat
              </button>
            </div>

            {sig.documentText && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed whitespace-pre-line text-slate-700">
                {sig.documentText}
              </div>
            )}

            <div className="grid gap-4 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 text-xs sm:grid-cols-2">
              <div>
                <span className="text-slate-500">Signé par</span>
                <p className="mt-0.5 text-sm font-bold text-slate-900">
                  {sig.signedName || sig.signerName}
                </p>
                <p className="font-mono text-slate-600">{sig.signerEmail}</p>
              </div>
              <div>
                <span className="text-slate-500">Date &amp; preuve technique</span>
                <p className="mt-0.5 font-mono font-semibold text-slate-900">
                  {formatDateTimeFr(sig.signedAt)}
                </p>
                <p className="font-mono text-slate-600">IP : {sig.signerIpMasked || '—'}</p>
              </div>
              <div className="sm:col-span-2">
                <span className="text-slate-500">Empreinte SHA-256 du document</span>
                <p className="mt-0.5 break-all font-mono text-[11px] text-slate-700">
                  {sig.documentHash}
                </p>
              </div>
            </div>

            {sig.signatureDataUrl && (
              <div>
                <p className="text-xs font-semibold text-slate-500">Signature manuscrite</p>
                <div className="mt-2 flex justify-center rounded-lg border border-slate-200 bg-white p-4">
                  <img
                    src={sig.signatureDataUrl}
                    alt={`Signature de ${sig.signedName || sig.signerName}`}
                    className="max-h-32 object-contain"
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSignSubmit} className="space-y-5">
            <div className="border-b border-slate-200 pb-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                Signature électronique demandée
              </p>
              <h1 className="mt-1 text-xl font-bold text-slate-900">{sig.title}</h1>
              <p className="mt-1 text-xs text-slate-500">
                Destinataire : {sig.signerName ? `${sig.signerName} · ` : ''}
                <span className="font-mono">{sig.signerEmail}</span>
              </p>
            </div>

            {sig.documentId && (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                <span className="font-medium text-slate-700">
                  Document PDF joint à consulter avant signature
                </span>
                <a
                  href={`/v/doc/${sig.documentId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                >
                  Ouvrir le PDF
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            )}

            {sig.documentText && (
              <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed whitespace-pre-line text-slate-800">
                {sig.documentText}
              </div>
            )}

            <div>
              <label htmlFor="public-sign-name" className="block text-xs font-semibold text-slate-700">
                Nom et prénom du signataire
              </label>
              <input
                id="public-sign-name"
                type="text"
                required
                value={signedName}
                onChange={(e) => setSignedName(e.target.value)}
                placeholder="Votre nom complet"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Tracez votre signature ci-dessous (souris ou doigt)
                </span>
                <button
                  type="button"
                  onClick={clearPad}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Effacer
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={600}
                height={180}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                data-testid="signature-pad-canvas"
                className="mt-1.5 w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-slate-50/60 cursor-crosshair"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>
                Je confirme avoir pris connaissance de ce document et j&apos;accepte d&apos;apposer
                ma signature électronique (empreinte SHA-256 :{' '}
                <span className="font-mono">{sig.documentHash.slice(0, 12)}…</span>).
              </span>
            </label>

            {formError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              <FileSignature className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Validation de la signature...' : 'Valider et signer électroniquement'}
            </button>
          </form>
        )}
      </div>
    </PublicShell>
  );
}

export function PublicViewerRoutes({ route }: { route: PublicRoute }) {
  if (route.kind === 'doc') return <PublicPdfViewer docId={route.id} />;
  if (route.kind === 'poll') return <PublicPollViewer pollId={route.id} />;
  if (route.kind === 'video') return <PublicVideoViewer videoId={route.id} />;
  return <PublicSignatureViewer reqId={route.id} />;
}
