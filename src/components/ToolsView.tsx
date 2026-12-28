import { useEffect, useRef, useState } from 'react';
import {
  Award,
  BarChart2,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileSignature,
  Plus,
  Printer,
  Send,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { formatDurationFr } from '../lib/analytics';
import { formatDateTimeFr, formatRelativeFr } from '../lib/api';
import { isSafeRedirectUrl, isValidEmail } from '../lib/trackingLogic';
import type {
  Poll,
  SignatureRequest,
  TrackedDocument,
  VideoMessage,
} from '../lib/types';

type ToolTab = 'polls' | 'videos' | 'signatures';

interface ToolsViewProps {
  polls: Poll[];
  videos: VideoMessage[];
  signatures: SignatureRequest[];
  documents: TrackedDocument[];
  trackingBaseUrl: string;
  onCreatePoll: (payload: { question: string; options: string[] }) => Promise<void>;
  onDeletePoll: (poll: Poll) => void;
  onInsertPollInEmail: (poll: Poll) => void;
  onCreateVideo: (payload: {
    title: string;
    description?: string;
    mimeType: string;
    durationSec?: number;
    ctaLabel?: string;
    ctaUrl?: string;
    contentBase64: string;
  }) => Promise<void>;
  onDeleteVideo: (video: VideoMessage) => void;
  onShareVideoByEmail: (video: VideoMessage) => void;
  onCreateSignature: (payload: {
    title: string;
    documentId?: string | null;
    documentText?: string;
    signerName: string;
    signerEmail: string;
  }) => Promise<void>;
  onDeleteSignature: (sig: SignatureRequest) => void;
  onSendSignatureByEmail: (sig: SignatureRequest) => void;
}

export function ToolsView({
  polls,
  videos,
  signatures,
  documents,
  trackingBaseUrl,
  onCreatePoll,
  onDeletePoll,
  onInsertPollInEmail,
  onCreateVideo,
  onDeleteVideo,
  onShareVideoByEmail,
  onCreateSignature,
  onDeleteSignature,
  onSendSignatureByEmail,
}: ToolsViewProps) {
  const [tab, setTab] = useState<ToolTab>('polls');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const base = trackingBaseUrl.replace(/\/+$/, '');

  // ---- POLLS STATE ----
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['Oui, parfait pour moi', 'Proposer un autre créneau']);
  const [savingPoll, setSavingPoll] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);

  // ---- VIDEO STATE ----
  const [videoMode, setVideoMode] = useState<'record' | 'upload'>('record');
  const [videoTitle, setVideoTitle] = useState('');
  const [videoDesc, setVideoDesc] = useState('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState<string | null>(null);
  const [savingVideo, setSavingVideo] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  // ---- ESIGNATURE STATE ----
  const [sigTitle, setSigTitle] = useState('');
  const [sigDocId, setSigDocId] = useState('');
  const [sigText, setSigText] = useState('');
  const [sigName, setSigName] = useState('');
  const [sigEmail, setSigEmail] = useState('');
  const [savingSig, setSavingSig] = useState(false);
  const [sigError, setSigError] = useState<string | null>(null);
  const [certPreview, setCertPreview] = useState<SignatureRequest | null>(null);

  // Cleanup camera stream and object URLs on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (recordedPreviewUrl) URL.revokeObjectURL(recordedPreviewUrl);
    };
  }, [recordedPreviewUrl]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Impossible de lire la vidéo.'));
      reader.readAsDataURL(blob);
    });

  // ---- POLL HANDLERS ----
  const handlePollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPollError(null);
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim()) {
      setPollError('Veuillez saisir une question.');
      return;
    }
    if (cleanOpts.length < 2) {
      setPollError('Ajoutez au moins 2 choix de réponse.');
      return;
    }
    setSavingPoll(true);
    try {
      await onCreatePoll({ question: pollQuestion.trim(), options: cleanOpts });
      setPollQuestion('');
      setPollOptions(['Oui, parfait pour moi', 'Proposer un autre créneau']);
    } catch (err) {
      setPollError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    } finally {
      setSavingPoll(false);
    }
  };

  // ---- VIDEO RECORDING HANDLERS ----
  const startRecording = async () => {
    setVideoError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVideoError(
        "L'enregistrement webcam n'est pas disponible dans ce navigateur. Utilisez l'import MP4/WebM.",
      );
      return;
    }
    try {
      if (recordedPreviewUrl) {
        URL.revokeObjectURL(recordedPreviewUrl);
        setRecordedPreviewUrl(null);
      }
      setRecordedBlob(null);
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      mediaStreamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        await liveVideoRef.current.play().catch(() => {});
      }

      const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported(preferredMime) ? preferredMime : undefined,
        videoBitsPerSecond: 700_000,
      });

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'video/webm' });
        setRecordedBlob(blob);
        setRecordedPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
      };

      recorder.start(500);
      recorderRef.current = recorder;
      setRecordSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 119) {
            stopRecording();
            return 120;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      setVideoError("Accès caméra/micro refusé. Autorisez l'accès ou importez un fichier vidéo.");
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleVideoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVideoError(null);
    if (!videoTitle.trim()) {
      setVideoError('Veuillez donner un titre à votre message vidéo.');
      return;
    }
    if (ctaUrl.trim() && !isSafeRedirectUrl(ctaUrl.trim())) {
      setVideoError("L'URL du bouton d'action doit commencer par http:// ou https://.");
      return;
    }

    const sourceBlob = videoMode === 'record' ? recordedBlob : uploadFile;
    if (!sourceBlob) {
      setVideoError(
        videoMode === 'record'
          ? "Enregistrez d'abord une courte vidéo avant de sauvegarder."
          : 'Sélectionnez un fichier MP4 ou WebM (max 12 Mo).',
      );
      return;
    }
    if (sourceBlob.size > 12 * 1024 * 1024) {
      setVideoError('La vidéo dépasse la limite maximale de 12 Mo.');
      return;
    }

    setSavingVideo(true);
    try {
      const contentBase64 = await blobToBase64(sourceBlob);
      const mimeType =
        sourceBlob.type && sourceBlob.type.startsWith('video/')
          ? sourceBlob.type.split(';')[0]
          : 'video/webm';
      await onCreateVideo({
        title: videoTitle.trim(),
        description: videoDesc.trim(),
        mimeType,
        durationSec: videoMode === 'record' ? recordSeconds : 0,
        ctaLabel: ctaLabel.trim(),
        ctaUrl: ctaUrl.trim(),
        contentBase64,
      });
      setVideoTitle('');
      setVideoDesc('');
      setCtaLabel('');
      setCtaUrl('');
      setUploadFile(null);
      setRecordedBlob(null);
      if (recordedPreviewUrl) {
        URL.revokeObjectURL(recordedPreviewUrl);
        setRecordedPreviewUrl(null);
      }
      setRecordSeconds(0);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : "Erreur lors de l'enregistrement.");
    } finally {
      setSavingVideo(false);
    }
  };

  // ---- ESIGNATURE HANDLERS ----
  const handleSigSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigError(null);
    if (!sigTitle.trim()) {
      setSigError('Le titre du document à signer est obligatoire.');
      return;
    }
    if (!isValidEmail(sigEmail)) {
      setSigError("Veuillez saisir une adresse e-mail valide pour le signataire.");
      return;
    }
    if (!sigDocId && !sigText.trim()) {
      setSigError('Ajoutez un texte contractuel ou attachez un document PDF.');
      return;
    }

    setSavingSig(true);
    try {
      await onCreateSignature({
        title: sigTitle.trim(),
        documentId: sigDocId || null,
        documentText: sigText.trim(),
        signerName: sigName.trim(),
        signerEmail: sigEmail.trim(),
      });
      setSigTitle('');
      setSigDocId('');
      setSigText('');
      setSigName('');
      setSigEmail('');
    } catch (err) {
      setSigError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    } finally {
      setSavingSig(false);
    }
  };

  const pdfDocuments = documents.filter(
    (d) =>
      !d.externalUrl &&
      ((d.mimeType && d.mimeType.toLowerCase().includes('pdf')) ||
        (d.fileName && d.fileName.toLowerCase().endsWith('.pdf'))),
  );

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Outils interactifs suivis</h2>
          <p className="mt-1 text-xs text-slate-500">
            Sondages cliquables en 1 clic, messages vidéo suivis et demandes de signature
            électronique avec certificat
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          <button
            type="button"
            onClick={() => setTab('polls')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'polls' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
            Sondages ({polls.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('videos')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'videos' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
            Messages vidéo ({videos.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('signatures')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'signatures' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
            eSignature ({signatures.length})
          </button>
        </div>
      </div>

      {/* ================= TAB 1: POLLS ================= */}
      {tab === 'polls' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handlePollSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">Créer un sondage cliquable</h3>
              <p className="mt-1 text-xs text-slate-500">
                Chaque option génère un lien de vote instantané en 1 clic à insérer dans vos e-mails.
              </p>
            </div>

            <div>
              <label htmlFor="poll-question" className="block text-xs font-semibold text-slate-700">
                Question du sondage
              </label>
              <input
                id="poll-question"
                type="text"
                required
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Ex. Quel créneau préférez-vous pour notre démo ?"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Options (2 à 6)</span>
                {pollOptions.length < 6 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Ajouter une option
                  </button>
                )}
              </div>
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={opt}
                    aria-label={`Option ${idx + 1}`}
                    onChange={(e) =>
                      setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    placeholder={`Choix ${idx + 1}`}
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Retirer l'option ${idx + 1}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {pollError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {pollError}
              </div>
            )}

            <button
              type="submit"
              disabled={savingPoll}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
              {savingPoll ? 'Création...' : 'Créer le sondage'}
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-bold text-slate-900">Sondages actifs ({polls.length})</h3>
            </div>
            {polls.length === 0 ? (
              <div className="px-6 py-16 text-center text-sm text-slate-500">
                Aucun sondage créé pour l&apos;instant.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {polls.map((poll) => {
                  const publicUrl = `${base}/v/poll/${poll.id}`;
                  return (
                    <li key={poll.id} className="space-y-3 px-5 py-4">
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{poll.question}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {poll.totalVotes} vote{poll.totalVotes > 1 ? 's' : ''} · Créé{' '}
                            {formatRelativeFr(poll.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyText(`poll_${poll.id}`, publicUrl)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            {copiedKey === `poll_${poll.id}` ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            Lien
                          </button>
                          <button
                            type="button"
                            onClick={() => onInsertPollInEmail(poll)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            <Send className="h-3 w-3" aria-hidden="true" />
                            Insérer par e-mail
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePoll(poll)}
                            aria-label={`Supprimer le sondage ${poll.question}`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {poll.options.map((opt) => (
                          <div key={opt.index} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-700">{opt.label}</span>
                              <span className="font-mono text-slate-500 tabular-nums">
                                {opt.votes} ({opt.percent}%)
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-emerald-600 transition-all"
                                style={{ width: `${opt.percent}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 2: VIDEO MESSAGES ================= */}
      {tab === 'videos' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleVideoSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">Créer un message vidéo suivi</h3>
              <p className="mt-1 text-xs text-slate-500">
                Enregistrez directement depuis votre webcam ou importez un MP4/WebM (max 12 Mo).
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
              <button
                type="button"
                onClick={() => setVideoMode('record')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                  videoMode === 'record' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                Webcam
              </button>
              <button
                type="button"
                onClick={() => setVideoMode('upload')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
                  videoMode === 'upload' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Importer fichier
              </button>
            </div>

            {videoMode === 'record' ? (
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-950 p-3">
                {recordedPreviewUrl && !recording ? (
                  <video
                    src={recordedPreviewUrl}
                    controls
                    className="aspect-video w-full rounded-md bg-black"
                  />
                ) : (
                  <video
                    ref={liveVideoRef}
                    muted
                    playsInline
                    className="aspect-video w-full rounded-md bg-slate-900 object-cover"
                  />
                )}
                <div className="flex items-center justify-between text-xs text-slate-200">
                  <span className="font-mono tabular-nums">
                    {recording
                      ? `Enregistrement · ${formatDurationFr(recordSeconds)}`
                      : recordedBlob
                        ? `Prêt (${formatDurationFr(recordSeconds)})`
                        : 'Prêt à enregistrer (max 2 min)'}
                  </span>
                  {!recording ? (
                    <button
                      type="button"
                      onClick={() => void startRecording()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      {recordedBlob ? 'Réenregistrer' : 'Démarrer'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                    >
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      Arrêter
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="video-file" className="block text-xs font-semibold text-slate-700">
                  Fichier vidéo (MP4, WebM, MOV — max 12 Mo)
                </label>
                <input
                  id="video-file"
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setUploadFile(f);
                    if (f && !videoTitle.trim()) setVideoTitle(f.name.replace(/\.[^.]+$/, ''));
                  }}
                  className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                />
              </div>
            )}

            <div>
              <label htmlFor="video-title" className="block text-xs font-semibold text-slate-700">
                Titre de la vidéo
              </label>
              <input
                id="video-title"
                type="text"
                required
                value={videoTitle}
                onChange={(e) => setVideoTitle(e.target.value)}
                placeholder="Ex. Présentation rapide de votre devis"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="video-desc" className="block text-xs font-semibold text-slate-700">
                Message d&apos;accompagnement (optionnel)
              </label>
              <textarea
                id="video-desc"
                rows={2}
                value={videoDesc}
                onChange={(e) => setVideoDesc(e.target.value)}
                placeholder="Bonjour, voici un rapide tour d'horizon..."
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="video-cta-label" className="block text-xs font-semibold text-slate-700">
                  Bouton CTA (optionnel)
                </label>
                <input
                  id="video-cta-label"
                  type="text"
                  value={ctaLabel}
                  onChange={(e) => setCtaLabel(e.target.value)}
                  placeholder="Ex. Réserver un créneau"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="video-cta-url" className="block text-xs font-semibold text-slate-700">
                  Lien du bouton CTA
                </label>
                <input
                  id="video-cta-url"
                  type="url"
                  value={ctaUrl}
                  onChange={(e) => setCtaUrl(e.target.value)}
                  placeholder="https://..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            {videoError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {videoError}
              </div>
            )}

            <button
              type="submit"
              disabled={savingVideo || recording}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
              {savingVideo ? 'Hébergement...' : 'Enregistrer le message vidéo'}
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-bold text-slate-900">
                Messages vidéo suivis ({videos.length})
              </h3>
            </div>
            {videos.length === 0 ? (
              <div className="px-6 py-16 text-center text-sm text-slate-500">
                Aucun message vidéo créé. Enregistrez ou importez une vidéo à gauche.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {videos.map((vid) => {
                  const watchUrl = `${base}/v/video/${vid.id}`;
                  return (
                    <li key={vid.id} className="px-5 py-4">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900">{vid.title}</p>
                          {vid.description && (
                            <p className="mt-0.5 text-xs text-slate-600">{vid.description}</p>
                          )}
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-slate-500 tabular-nums">
                            <span className="font-semibold text-emerald-700">
                              {vid.viewCount} vue{vid.viewCount > 1 ? 's' : ''}
                            </span>
                            <span>·</span>
                            <span>{formatDurationFr(vid.totalWatchSec)} visionné</span>
                            <span>·</span>
                            <span>Max {vid.maxPercentWatched}%</span>
                            {vid.ctaLabel && (
                              <>
                                <span>·</span>
                                <span>{vid.ctaClicks} clic(s) CTA</span>
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <a
                            href={`/v/video/${vid.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            Voir
                          </a>
                          <button
                            type="button"
                            onClick={() => copyText(`vid_${vid.id}`, watchUrl)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            {copiedKey === `vid_${vid.id}` ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            Lien
                          </button>
                          <button
                            type="button"
                            onClick={() => onShareVideoByEmail(vid)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            <Send className="h-3 w-3" aria-hidden="true" />
                            Partager
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteVideo(vid)}
                            aria-label={`Supprimer la vidéo ${vid.title}`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: ESIGNATURE ================= */}
      {tab === 'signatures' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSigSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Demande de signature électronique
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Générez un lien de signature manuscrite avec empreinte SHA-256, horodatage UTC et
                certificat imprimable.
              </p>
            </div>

            <div>
              <label htmlFor="sig-title" className="block text-xs font-semibold text-slate-700">
                Titre du document / contrat
              </label>
              <input
                id="sig-title"
                type="text"
                required
                value={sigTitle}
                onChange={(e) => setSigTitle(e.target.value)}
                placeholder="Ex. Devis prestation IA — Bon pour accord"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="sig-name" className="block text-xs font-semibold text-slate-700">
                  Nom du signataire
                </label>
                <input
                  id="sig-name"
                  type="text"
                  value={sigName}
                  onChange={(e) => setSigName(e.target.value)}
                  placeholder="Claire Martin"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="sig-email" className="block text-xs font-semibold text-slate-700">
                  E-mail du signataire
                </label>
                <input
                  id="sig-email"
                  type="email"
                  required
                  value={sigEmail}
                  onChange={(e) => setSigEmail(e.target.value)}
                  placeholder="claire@client.fr"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            {pdfDocuments.length > 0 && (
              <div>
                <label htmlFor="sig-doc" className="block text-xs font-semibold text-slate-700">
                  Joindre un PDF suivi (optionnel)
                </label>
                <select
                  id="sig-doc"
                  value={sigDocId}
                  onChange={(e) => setSigDocId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="">Aucun PDF attaché</option>
                  {pdfDocuments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.fileName})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="sig-text" className="block text-xs font-semibold text-slate-700">
                Clauses / Texte d&apos;engagement à approuver
              </label>
              <textarea
                id="sig-text"
                rows={4}
                value={sigText}
                onChange={(e) => setSigText(e.target.value)}
                placeholder="Je soussigné(e) déclare accepter les termes du devis..."
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            {sigError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {sigError}
              </div>
            )}

            <button
              type="submit"
              disabled={savingSig}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <FileSignature className="h-3.5 w-3.5" aria-hidden="true" />
              {savingSig ? 'Préparation...' : 'Créer la demande de signature'}
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-bold text-slate-900">
                Demandes de signature ({signatures.length})
              </h3>
            </div>
            {signatures.length === 0 ? (
              <div className="px-6 py-16 text-center text-sm text-slate-500">
                Aucune demande de signature créée pour le moment.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {signatures.map((sig) => {
                  const signUrl = `${base}/v/sign/${sig.id}`;
                  return (
                    <li key={sig.id} className="px-5 py-4">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-slate-900">{sig.title}</p>
                            {sig.status === 'signed' ? (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                Signé
                              </span>
                            ) : (
                              <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                                En attente
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-600">
                            Signataire : {sig.signerName ? `${sig.signerName} · ` : ''}
                            <span className="font-mono">{sig.signerEmail}</span>
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                            SHA-256 : {sig.documentHash.slice(0, 16)}…
                            {sig.signedAt ? ` · Signé le ${formatDateTimeFr(sig.signedAt)}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {sig.status === 'signed' ? (
                            <button
                              type="button"
                              onClick={() => setCertPreview(sig)}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                            >
                              <Award className="h-3.5 w-3.5" aria-hidden="true" />
                              Certificat
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => copyText(`sig_${sig.id}`, signUrl)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                {copiedKey === `sig_${sig.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                Lien
                              </button>
                              <button
                                type="button"
                                onClick={() => onSendSignatureByEmail(sig)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                              >
                                <Send className="h-3 w-3" aria-hidden="true" />
                                Envoyer
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteSignature(sig)}
                            aria-label={`Supprimer la demande de signature ${sig.title}`}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Signed Certificate Modal */}
      {certPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cert-modal-title"
        >
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  Certificat de signature électronique
                </p>
                <h3 id="cert-modal-title" className="mt-1 text-base font-bold text-slate-900">
                  {certPreview.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCertPreview(null)}
                aria-label="Fermer le certificat"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-700">
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3.5">
                <div>
                  <span className="text-slate-400">Signataire</span>
                  <p className="font-semibold text-slate-900">
                    {certPreview.signedName || certPreview.signerName}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">{certPreview.signerEmail}</p>
                </div>
                <div>
                  <span className="text-slate-400">Horodatage UTC</span>
                  <p className="font-mono font-semibold text-slate-900">
                    {formatDateTimeFr(certPreview.signedAt)}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    IP : {certPreview.signerIpMasked || '—'}
                  </p>
                </div>
              </div>

              <div>
                <span className="text-slate-400">Empreinte d&apos;intégrité SHA-256</span>
                <p className="mt-1 break-all rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                  {certPreview.documentHash}
                </p>
              </div>

              {certPreview.signatureDataUrl && (
                <div>
                  <span className="text-slate-400">Signature manuscrite apposée</span>
                  <div className="mt-1.5 flex items-center justify-center rounded-lg border border-slate-200 bg-white p-3">
                    <img
                      src={certPreview.signatureDataUrl}
                      alt={`Signature de ${certPreview.signedName || certPreview.signerName}`}
                      className="max-h-28 object-contain"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Imprimer / PDF
              </button>
              <button
                type="button"
                onClick={() => setCertPreview(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
