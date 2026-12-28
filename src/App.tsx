/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BellRing,
  FileText,
  FolderOpen,
  LogOut,
  Megaphone,
  Menu,
  PenSquare,
  Settings,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { ActivityView } from './components/ActivityView';
import { BrandLogo } from './components/BrandMark';
import { CampaignsView } from './components/CampaignsView';
import { buildReplyPrefill, ComposeModal, type ComposePrefill } from './components/ComposeModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ContactsView } from './components/ContactsView';
import { DocumentsView } from './components/DocumentsView';
import { FollowUpsView } from './components/FollowUpsView';
import { parsePublicRoute, PublicViewerRoutes } from './components/PublicViewerRoutes';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { SignedOutScreen } from './components/SignedOutScreen';
import { TemplatesView } from './components/TemplatesView';
import { ToolsView } from './components/ToolsView';
import { api, AuthExpiredError, playSoftNotificationChime } from './lib/api';
import { googleSignIn, initAuth, logout } from './lib/auth';
import { evaluateFollowUpStatus } from './lib/trackingLogic';
import type {
  Campaign,
  CrmContact,
  CsvRecipientRow,
  EmailTemplate,
  GmailConnectionStatus,
  Poll,
  ScheduledEmail,
  SignatureRequest,
  TrackedDocument,
  TrackedEmail,
  TrackingEvent,
  UserProfile,
  UserSettings,
  VideoMessage,
} from './lib/types';

type SectionId =
  | 'activity'
  | 'followups'
  | 'reports'
  | 'campaigns'
  | 'templates'
  | 'documents'
  | 'tools'
  | 'contacts'
  | 'settings';

const NAV_ITEMS: Array<{ id: SectionId; label: string; icon: typeof Activity }> = [
  { id: 'activity', label: 'Activité en direct', icon: Activity },
  { id: 'followups', label: 'Rappels & Programmés', icon: BellRing },
  { id: 'reports', label: 'Rapports', icon: BarChart3 },
  { id: 'campaigns', label: 'Campagnes', icon: Megaphone },
  { id: 'templates', label: 'Modèles', icon: FileText },
  { id: 'documents', label: 'Documents & PDF', icon: FolderOpen },
  { id: 'tools', label: 'Outils interactifs', icon: Wrench },
  { id: 'contacts', label: 'Contacts CRM', icon: Users },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

const DEFAULT_SETTINGS: UserSettings = {
  trackOpensDefault: true,
  trackLinksDefault: true,
  monitorReplyDefault: true,
  notOpenedHours: 24,
  monitorReplyHours: 72,
  desktopNotifications: true,
  soundNotifications: true,
  includeSignature: false,
  signatureText: 'Envoyé avec suivi MailPulse',
  sendAsAliases: [],
};

export default function App() {
  const publicRoute = parsePublicRoute(window.location.pathname);
  if (publicRoute) {
    return <PublicViewerRoutes route={publicRoute} />;
  }
  return <AuthenticatedWorkspace />;
}

function AuthenticatedWorkspace() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [gmailStatus, setGmailStatus] = useState<GmailConnectionStatus | null>(null);
  const [trackingBaseUrl, setTrackingBaseUrl] = useState<string>(window.location.origin);

  const [emails, setEmails] = useState<TrackedEmail[]>([]);
  const [scheduledEmails, setScheduledEmails] = useState<ScheduledEmail[]>([]);
  const [events, setEvents] = useState<TrackingEvent[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [documents, setDocuments] = useState<TrackedDocument[]>([]);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [videos, setVideos] = useState<VideoMessage[]>([]);
  const [signatures, setSignatures] = useState<SignatureRequest[]>([]);
  const [contacts, setContacts] = useState<CrmContact[]>([]);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);

  const [section, setSection] = useState<SectionId>('activity');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeKey, setComposeKey] = useState(0);
  const [composePrefill, setComposePrefill] = useState<ComposePrefill | null>(null);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [syncingReplies, setSyncingReplies] = useState(false);
  const [sendingScheduledId, setSendingScheduledId] = useState<string | null>(null);

  const [liveBanner, setLiveBanner] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind:
      | 'email'
      | 'scheduled'
      | 'template'
      | 'document'
      | 'poll'
      | 'video'
      | 'signature'
      | 'contact';
    id: string;
    label: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const showBanner = useCallback((text: string, durationMs = 5500) => {
    setLiveBanner(text);
    setTimeout(() => setLiveBanner((cur) => (cur === text ? null : cur)), durationMs);
  }, []);

  const handleAuthExpired = useCallback((message?: string) => {
    setToken(null);
    setUser(null);
    setNeedsAuth(true);
    setAuthNotice(message || 'Votre session Google a expiré. Veuillez vous reconnecter.');
  }, []);

  const loadWorkspace = useCallback(
    async (accessToken: string) => {
      setLoadingWorkspace(true);
      setWorkspaceError(null);
      try {
        const data = await api.bootstrap(accessToken);
        setUser(data.user);
        setTrackingBaseUrl(data.trackingBaseUrl);
        setGmailStatus(data.gmailStatus ?? { ready: true });
        setEmails(data.emails);
        setScheduledEmails(data.scheduledEmails ?? []);
        setEvents(data.events);
        setTemplates(data.templates);
        setCampaigns(data.campaigns);
        setDocuments(data.documents);
        setPolls(data.polls ?? []);
        setVideos(data.videos ?? []);
        setSignatures(data.signatures ?? []);
        setContacts(data.contacts);
        setSettings(data.settings);
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          handleAuthExpired(err.message);
        } else {
          setWorkspaceError(
            err instanceof Error ? err.message : 'Impossible de charger les données de suivi.',
          );
        }
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [handleAuthExpired],
  );

  // Initialize Firebase Auth listener
  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setToken(accessToken);
        setUser({
          email: signedInUser.email || '',
          name: signedInUser.displayName || signedInUser.email || 'Utilisateur',
          picture: signedInUser.photoURL || undefined,
        });
        setNeedsAuth(false);
        setIsCheckingAuth(false);
        void loadWorkspace(accessToken);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, [loadWorkspace]);

  // Connect live SSE stream for real-time opens, clicks, PDF reads, polls, videos, eSignatures & scheduler
  useEffect(() => {
    if (!token || needsAuth) return;
    let source: EventSource | null = null;
    let cancelled = false;

    const connect = async () => {
      try {
        const ticket = await api.createStreamTicket(token);
        if (cancelled) return;
        source = new EventSource(`/api/stream?ticket=${encodeURIComponent(ticket)}`);

        const notifyLive = (text: string) => {
          showBanner(text, 6000);
          if (settingsRef.current.soundNotifications) {
            playSoftNotificationChime();
          }
          if (
            settingsRef.current.desktopNotifications &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification('MailPulse — Activité en direct', { body: text });
            } catch {
              // Ignore browser notification errors
            }
          }
        };

        source.addEventListener('tracking_event', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              event: TrackingEvent;
              email: TrackedEmail;
            };
            setEvents((prev) => [payload.event, ...prev.slice(0, 149)]);
            setEmails((prev) => {
              const exists = prev.some((e) => e.id === payload.email.id);
              return exists
                ? prev.map((e) => (e.id === payload.email.id ? payload.email : e))
                : [payload.email, ...prev];
            });
            const label =
              payload.event.eventType === 'open'
                ? `${payload.event.recipientEmail} vient d'ouvrir « ${payload.event.subject} »`
                : payload.event.eventType === 'click'
                  ? `${payload.event.recipientEmail} a cliqué un lien dans « ${payload.event.subject} »`
                  : `Nouvelle réponse Gmail de ${payload.event.recipientEmail}`;
            notifyLive(label);
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('document_event', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              event: TrackingEvent;
              document: TrackedDocument;
            };
            setEvents((prev) => [payload.event, ...prev.slice(0, 149)]);
            setDocuments((prev) =>
              prev.map((d) => (d.id === payload.document.id ? payload.document : d)),
            );
            notifyLive(`Document consulté : « ${payload.document.title} »`);
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('document_updated', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              document: TrackedDocument;
            };
            setDocuments((prev) =>
              prev.map((d) => (d.id === payload.document.id ? payload.document : d)),
            );
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('scheduled_sent', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              scheduledEmail: ScheduledEmail;
              emails: TrackedEmail[];
            };
            setScheduledEmails((prev) =>
              prev.map((s) => (s.id === payload.scheduledEmail.id ? payload.scheduledEmail : s)),
            );
            setEmails((prev) => [...payload.emails, ...prev]);
            notifyLive(`Envoi programmé expédié : « ${payload.scheduledEmail.subject} »`);
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('scheduled_updated', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              scheduledEmail: ScheduledEmail;
            };
            setScheduledEmails((prev) =>
              prev.map((s) => (s.id === payload.scheduledEmail.id ? payload.scheduledEmail : s)),
            );
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('poll_event', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              event: TrackingEvent;
              poll: Poll;
            };
            setEvents((prev) => [payload.event, ...prev.slice(0, 149)]);
            setPolls((prev) => prev.map((p) => (p.id === payload.poll.id ? payload.poll : p)));
            notifyLive(`Nouveau vote au sondage : « ${payload.poll.question} »`);
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('video_event', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              event?: TrackingEvent | null;
              video: VideoMessage;
            };
            if (payload.event) {
              setEvents((prev) => [payload.event!, ...prev.slice(0, 149)]);
              notifyLive(`Vidéo regardée : « ${payload.video.title} »`);
            }
            setVideos((prev) => prev.map((v) => (v.id === payload.video.id ? payload.video : v)));
          } catch {
            // Ignore malformed SSE frame
          }
        });

        source.addEventListener('signature_event', (rawEvt) => {
          try {
            const payload = JSON.parse((rawEvt as MessageEvent).data) as {
              event: TrackingEvent;
              signature: SignatureRequest;
            };
            setEvents((prev) => [payload.event, ...prev.slice(0, 149)]);
            setSignatures((prev) =>
              prev.map((s) => (s.id === payload.signature.id ? payload.signature : s)),
            );
            notifyLive(
              `Document signé par ${payload.signature.signedName || payload.signature.signerEmail} : « ${payload.signature.title} »`,
            );
          } catch {
            // Ignore malformed SSE frame
          }
        });
      } catch {
        // SSE stream is best-effort
      }
    };

    void connect();
    return () => {
      cancelled = true;
      source?.close();
    };
  }, [token, needsAuth, showBanner]);

  const handleLogin = async (forceConsent = false) => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn(forceConsent);
      setToken(result.accessToken);
      setUser({
        email: result.user.email || '',
        name: result.user.displayName || result.user.email || 'Utilisateur',
        picture: result.user.photoURL || undefined,
      });
      setNeedsAuth(false);
      await loadWorkspace(result.accessToken);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('popup')
          ? 'La fenêtre de connexion Google a été fermée ou bloquée. Autorisez les pop-ups puis réessayez.'
          : 'Connexion Google annulée ou refusée. Veuillez réessayez.';
      setAuthNotice(msg);
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await api.logoutServer(token).catch(() => {});
    }
    await logout();
    setToken(null);
    setUser(null);
    setEmails([]);
    setScheduledEmails([]);
    setEvents([]);
    setTemplates([]);
    setCampaigns([]);
    setDocuments([]);
    setPolls([]);
    setVideos([]);
    setSignatures([]);
    setContacts([]);
    setNeedsAuth(true);
  };

  const openComposer = (prefill: ComposePrefill | null = null) => {
    setComposePrefill(prefill);
    setComposeError(null);
    setComposeKey((k) => k + 1);
    setComposeOpen(true);
  };

  const handleSendEmail = async (payload: {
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
  }) => {
    if (!token) return;
    setSendingEmail(true);
    setComposeError(null);
    try {
      const res = await api.sendEmail(token, payload);
      const createdList = res.emails && res.emails.length > 0 ? res.emails : [res.email];
      setEmails((prev) => [...createdList, ...prev]);
      setContacts(res.contacts);
      if (payload.templateId) {
        setTemplates((prev) =>
          prev.map((t) =>
            t.id === payload.templateId ? { ...t, usageCount: t.usageCount + 1 } : t,
          ),
        );
      }
      setComposeOpen(false);
      setSection('activity');
      showBanner(
        createdList.length > 1
          ? `E-mail groupé envoyé individuellement à ${createdList.length} destinataires via Gmail.`
          : `E-mail suivi envoyé via Gmail à ${res.email.recipientEmail}`,
      );
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setComposeOpen(false);
        handleAuthExpired(err.message);
      } else {
        setComposeError(err instanceof Error ? err.message : "Erreur lors de l'envoi.");
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const handleScheduleEmail = async (payload: {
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
  }) => {
    if (!token) return;
    setSendingEmail(true);
    setComposeError(null);
    try {
      const res = await api.scheduleEmail(token, payload);
      setScheduledEmails((prev) => [res.scheduledEmail, ...prev]);
      setComposeOpen(false);
      setSection('followups');
      showBanner(
        `Envoi programmé pour ${res.scheduledEmail.recipients.length} destinataire(s).`,
      );
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setComposeOpen(false);
        handleAuthExpired(err.message);
      } else {
        setComposeError(err instanceof Error ? err.message : 'Erreur lors de la programmation.');
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const handleSendScheduledNow = async (job: ScheduledEmail) => {
    if (!token) return;
    setSendingScheduledId(job.id);
    try {
      const res = await api.sendScheduledNow(token, job.id);
      setScheduledEmails((prev) =>
        prev.map((s) => (s.id === res.scheduledEmail.id ? res.scheduledEmail : s)),
      );
      setEmails((prev) => [...res.emails, ...prev]);
      setContacts(res.contacts);
      showBanner(`Envoi programmé « ${job.subject} » expédié maintenant via Gmail.`);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleAuthExpired(err.message);
      } else {
        showBanner(err instanceof Error ? err.message : "Erreur lors de l'envoi immédiat.");
      }
    } finally {
      setSendingScheduledId(null);
    }
  };

  const handleSyncReplies = async () => {
    if (!token) return;
    setSyncingReplies(true);
    try {
      const res = await api.syncReplies(token);
      setEmails(res.emails);
      setEvents(res.events);
      const summary =
        res.newlyRepliedCount > 0
          ? `${res.newlyRepliedCount} nouvelle(s) réponse(s) détectée(s) dans Gmail.`
          : `${res.checkedCount} fil(s) Gmail vérifié(s) — aucune nouvelle réponse.`;
      showBanner(summary, 4500);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleAuthExpired(err.message);
      }
    } finally {
      setSyncingReplies(false);
    }
  };

  const handleDismissReminder = async (emailId: string) => {
    if (!token) return;
    try {
      await api.dismissReminder(token, emailId);
      setEmails((prev) =>
        prev.map((e) => (e.id === emailId ? { ...e, reminderDismissed: true } : e)),
      );
    } catch (err) {
      if (err instanceof AuthExpiredError) handleAuthExpired(err.message);
    }
  };

  const handleSendCampaign = async (payload: {
    fromEmail: string;
    name: string;
    subjectTemplate: string;
    bodyTemplate: string;
    recipients: CsvRecipientRow[];
    trackOpens: boolean;
    trackLinks: boolean;
    includeSignature: boolean;
    signatureText: string;
  }) => {
    if (!token) throw new Error('Non connecté.');
    try {
      const res = await api.sendCampaign(token, payload);
      setCampaigns((prev) => [res.campaign, ...prev]);
      setEmails(res.emails);
      setContacts(res.contacts);
      return { sentCount: res.campaign.sentCount, failedCount: res.campaign.failedCount };
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleAuthExpired(err.message);
      }
      throw err;
    }
  };

  const handleSaveTemplate = async (payload: {
    id?: string;
    name: string;
    category: string;
    subject: string;
    body: string;
  }) => {
    if (!token) return;
    if (payload.id) {
      const res = await api.updateTemplate(token, payload.id, payload);
      setTemplates((prev) => prev.map((t) => (t.id === res.template.id ? res.template : t)));
    } else {
      const res = await api.createTemplate(token, payload);
      setTemplates((prev) => [res.template, ...prev]);
    }
  };

  const handleCreateDocument = async (payload: {
    title: string;
    externalUrl?: string;
    fileName?: string;
    mimeType?: string;
    contentBase64?: string;
  }) => {
    if (!token) return;
    const res = await api.createDocument(token, payload);
    setDocuments((prev) => [res.document, ...prev]);
  };

  const handleCreatePoll = async (payload: { question: string; options: string[] }) => {
    if (!token) return;
    const res = await api.createPoll(token, payload);
    setPolls((prev) => [res.poll, ...prev]);
  };

  const handleCreateVideo = async (payload: {
    title: string;
    description?: string;
    mimeType: string;
    durationSec?: number;
    ctaLabel?: string;
    ctaUrl?: string;
    contentBase64: string;
  }) => {
    if (!token) return;
    const res = await api.createVideo(token, payload);
    setVideos((prev) => [res.video, ...prev]);
  };

  const handleCreateSignature = async (payload: {
    title: string;
    documentId?: string | null;
    documentText?: string;
    signerName: string;
    signerEmail: string;
  }) => {
    if (!token) return;
    const res = await api.createSignatureRequest(token, payload);
    setSignatures((prev) => [res.signature, ...prev]);
  };

  const handleSaveContact = async (payload: {
    email: string;
    fullName: string;
    company: string;
    notes: string;
    tags: string[];
  }) => {
    if (!token) return;
    const res = await api.saveContact(token, payload);
    setContacts((prev) => {
      const exists = prev.some((c) => c.email === res.contact.email);
      return exists
        ? prev.map((c) => (c.email === res.contact.email ? res.contact : c))
        : [res.contact, ...prev];
    });
  };

  const handleSaveSettings = async (next: UserSettings) => {
    if (!token) return;
    const res = await api.saveSettings(token, next);
    setSettings(res.settings);
  };

  const handleConfirmDelete = async () => {
    if (!token || !deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === 'email') {
        await api.deleteEmail(token, deleteTarget.id);
        setEmails((prev) => prev.filter((e) => e.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'scheduled') {
        await api.deleteScheduledEmail(token, deleteTarget.id);
        setScheduledEmails((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'template') {
        await api.deleteTemplate(token, deleteTarget.id);
        setTemplates((prev) => prev.filter((t) => t.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'document') {
        await api.deleteDocument(token, deleteTarget.id);
        setDocuments((prev) => prev.filter((d) => d.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'poll') {
        await api.deletePoll(token, deleteTarget.id);
        setPolls((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'video') {
        await api.deleteVideo(token, deleteTarget.id);
        setVideos((prev) => prev.filter((v) => v.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'signature') {
        await api.deleteSignatureRequest(token, deleteTarget.id);
        setSignatures((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      } else if (deleteTarget.kind === 'contact') {
        await api.deleteContact(token, deleteTarget.id);
        setContacts((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      }
      setDeleteTarget(null);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        setDeleteTarget(null);
        handleAuthExpired(err.message);
      }
    } finally {
      setDeleting(false);
    }
  };

  const overdueFollowUpsCount = useMemo(() => {
    const now = Date.now();
    const overdue = emails.filter((e) => evaluateFollowUpStatus(e, settings, now).needsFollowUp).length;
    const awaiting = scheduledEmails.filter((s) => s.status === 'awaiting_auth').length;
    return overdue + awaiting;
  }, [emails, scheduledEmails, settings]);

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <BrandLogo />
          <p className="text-xs text-slate-500">Vérification de la session Gmail...</p>
        </div>
      </div>
    );
  }

  if (needsAuth || !token || !user) {
    return (
      <SignedOutScreen
        onSignIn={() => void handleLogin(false)}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === section)?.label ?? 'Activité';
  const base = trackingBaseUrl.replace(/\/+$/, '');

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center border-b border-slate-200 px-5">
          <BrandLogo />
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={() => openComposer(null)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
          >
            <PenSquare className="h-4 w-4" aria-hidden="true" />
            Nouvel e-mail suivi
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-2" aria-label="Navigation workspace">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'followups' && overdueFollowUpsCount > 0 && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-emerald-300' : 'text-amber-700'
                    }`}
                  >
                    {overdueFollowUpsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Connected Gmail Account Footer */}
        <div className="border-t border-slate-200 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">{user.name}</p>
              <p className="truncate font-mono text-[11px] text-slate-500">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Se déconnecter de Gmail"
              title="Se déconnecter"
              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 shrink-0"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-64 flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
              <BrandLogo />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fermer le menu"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-4">
              <p className="truncate text-xs font-semibold text-slate-900">{user.email}</p>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Déconnexion
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Ouvrir le menu de navigation"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 truncate text-sm">
              <span className="hidden text-slate-400 sm:inline">MailPulse</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate font-bold text-slate-900">{activeNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => openComposer(null)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <PenSquare className="h-3.5 w-3.5" aria-hidden="true" />
              Nouvel e-mail
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-6xl space-y-6">
            {liveBanner && (
              <div
                role="status"
                className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
              >
                <span>{liveBanner}</span>
                <button
                  type="button"
                  onClick={() => setLiveBanner(null)}
                  aria-label="Fermer la notification"
                  className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {gmailStatus && !gmailStatus.ready && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
              >
                <span>{gmailStatus.message}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {gmailStatus.enableUrl ? (
                    <a
                      href={gmailStatus.enableUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      Activer l&apos;API Gmail
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleLogin(true)}
                      disabled={isLoggingIn}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      Réautoriser Gmail
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadWorkspace(token)}
                    className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 whitespace-nowrap"
                  >
                    Revérifier
                  </button>
                </div>
              </div>
            )}

            {workspaceError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
              >
                <span>{workspaceError}</span>
                <button
                  type="button"
                  onClick={() => void loadWorkspace(token)}
                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  Réessayer
                </button>
              </div>
            )}

            {loadingWorkspace ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white"
                    />
                  ))}
                </div>
                <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
              </div>
            ) : (
              <>
                {section === 'activity' && (
                  <ActivityView
                    emails={emails}
                    events={events}
                    trackingBaseUrl={trackingBaseUrl}
                    syncingReplies={syncingReplies}
                    onSyncReplies={() => void handleSyncReplies()}
                    onComposeNew={() => openComposer(null)}
                    onFollowUp={(email) => openComposer(buildReplyPrefill(email))}
                    onRequestDelete={(email) =>
                      setDeleteTarget({
                        kind: 'email',
                        id: email.id,
                        label: `Supprimer le suivi de « ${email.subject} » (${email.recipientEmail}) ? L'e-mail restera présent dans Gmail.`,
                      })
                    }
                  />
                )}

                {section === 'followups' && (
                  <FollowUpsView
                    emails={emails}
                    scheduledEmails={scheduledEmails}
                    settings={settings}
                    syncingReplies={syncingReplies}
                    sendingScheduledId={sendingScheduledId}
                    onSyncReplies={() => void handleSyncReplies()}
                    onFollowUp={(email) => openComposer(buildReplyPrefill(email))}
                    onDismissReminder={(id) => void handleDismissReminder(id)}
                    onSendScheduledNow={(job) => void handleSendScheduledNow(job)}
                    onDeleteScheduled={(job) =>
                      setDeleteTarget({
                        kind: 'scheduled',
                        id: job.id,
                        label: `Supprimer l'envoi programmé « ${job.subject} » ?`,
                      })
                    }
                  />
                )}

                {section === 'reports' && (
                  <ReportsView emails={emails} events={events} contacts={contacts} />
                )}

                {section === 'campaigns' && (
                  <CampaignsView
                    userEmail={user.email}
                    campaigns={campaigns}
                    templates={templates}
                    settings={settings}
                    onSendCampaign={handleSendCampaign}
                  />
                )}

                {section === 'templates' && (
                  <TemplatesView
                    templates={templates}
                    onSaveTemplate={handleSaveTemplate}
                    onDeleteTemplate={(tpl) =>
                      setDeleteTarget({
                        kind: 'template',
                        id: tpl.id,
                        label: `Supprimer définitivement le modèle « ${tpl.name} » ?`,
                      })
                    }
                    onUseTemplate={(tpl) =>
                      openComposer({
                        subject: tpl.subject,
                        body: tpl.body,
                        templateId: tpl.id,
                      })
                    }
                  />
                )}

                {section === 'documents' && (
                  <DocumentsView
                    documents={documents}
                    trackingBaseUrl={trackingBaseUrl}
                    onCreateDocument={handleCreateDocument}
                    onDeleteDocument={(doc) =>
                      setDeleteTarget({
                        kind: 'document',
                        id: doc.id,
                        label: `Supprimer le document suivi « ${doc.title} » ? Le lien de suivi deviendra inactif.`,
                      })
                    }
                    onShareByEmail={(doc) => {
                      openComposer({
                        subject: doc.title,
                        body: `Bonjour,\n\nVous pouvez consulter le document « ${doc.title} » via ce lien :\n${base}/api/t/doc/${doc.id}\n\nBien cordialement,`,
                      });
                    }}
                  />
                )}

                {section === 'tools' && (
                  <ToolsView
                    polls={polls}
                    videos={videos}
                    signatures={signatures}
                    documents={documents}
                    trackingBaseUrl={trackingBaseUrl}
                    onCreatePoll={handleCreatePoll}
                    onDeletePoll={(poll) =>
                      setDeleteTarget({
                        kind: 'poll',
                        id: poll.id,
                        label: `Supprimer le sondage « ${poll.question} » ?`,
                      })
                    }
                    onInsertPollInEmail={(poll) => {
                      const lines = [
                        'Bonjour,',
                        '',
                        `Pourriez-vous répondre en un clic à cette question : ${poll.question}`,
                        '',
                        ...poll.options.map(
                          (opt) => `- ${opt.label} : ${base}/api/t/poll/${poll.id}/vote/${opt.index}`,
                        ),
                        '',
                        'Merci beaucoup !',
                      ];
                      openComposer({
                        subject: poll.question,
                        body: lines.join('\n'),
                      });
                    }}
                    onCreateVideo={handleCreateVideo}
                    onDeleteVideo={(video) =>
                      setDeleteTarget({
                        kind: 'video',
                        id: video.id,
                        label: `Supprimer le message vidéo « ${video.title} » ?`,
                      })
                    }
                    onShareVideoByEmail={(video) =>
                      openComposer({
                        subject: `Message vidéo : ${video.title}`,
                        body: `Bonjour,\n\nJe vous ai préparé une courte vidéo (« ${video.title} ») :\n${base}/v/video/${video.id}\n\nBien cordialement,`,
                      })
                    }
                    onCreateSignature={handleCreateSignature}
                    onDeleteSignature={(sig) =>
                      setDeleteTarget({
                        kind: 'signature',
                        id: sig.id,
                        label: `Supprimer la demande de signature « ${sig.title} » ?`,
                      })
                    }
                    onSendSignatureByEmail={(sig) =>
                      openComposer({
                        to: sig.signerEmail,
                        recipientName: sig.signerName,
                        subject: `Signature demandée : ${sig.title}`,
                        body: `Bonjour${sig.signerName ? ` ${sig.signerName}` : ''},\n\nVous pouvez consulter et signer électroniquement « ${sig.title} » via ce lien sécurisé :\n${base}/v/sign/${sig.id}\n\nBien cordialement,`,
                      })
                    }
                  />
                )}

                {section === 'contacts' && (
                  <ContactsView
                    contacts={contacts}
                    onSaveContact={handleSaveContact}
                    onDeleteContact={(ct) =>
                      setDeleteTarget({
                        kind: 'contact',
                        id: ct.id,
                        label: `Supprimer le contact ${ct.email} du CRM ?`,
                      })
                    }
                    onWriteToContact={(ct) =>
                      openComposer({
                        to: ct.email,
                        recipientName: ct.fullName,
                      })
                    }
                  />
                )}

                {section === 'settings' && (
                  <SettingsView
                    userEmail={user.email}
                    settings={settings}
                    trackingBaseUrl={trackingBaseUrl}
                    onSaveSettings={handleSaveSettings}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Compose Modal */}
      <ComposeModal
        key={composeKey}
        open={composeOpen}
        userEmail={user.email}
        prefill={composePrefill}
        templates={templates}
        documents={documents}
        polls={polls}
        videos={videos}
        signatures={signatures}
        settings={settings}
        trackingBaseUrl={trackingBaseUrl}
        sending={sendingEmail}
        error={composeError}
        onClose={() => setComposeOpen(false)}
        onSend={handleSendEmail}
        onSchedule={handleScheduleEmail}
      />

      {/* Explicit Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Confirmer la suppression"
        description={deleteTarget?.label || ''}
        confirmLabel="Supprimer"
        danger
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
