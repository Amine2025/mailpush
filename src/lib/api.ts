import type {
  BootstrapPayload,
  Campaign,
  CrmContact,
  CsvRecipientRow,
  EmailTemplate,
  TrackedDocument,
  TrackedEmail,
  TrackingEvent,
  UserSettings,
} from './types';

export class AuthExpiredError extends Error {
  constructor(message = 'Session Google expirée. Veuillez vous reconnecter.') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

async function apiFetch<T>(
  url: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };

  const resp = await fetch(url, { ...options, headers });
  if (resp.status === 401) {
    const err = await resp.json().catch(() => ({}));
    throw new AuthExpiredError(err.error || 'Session Google expirée.');
  }
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Erreur serveur (${resp.status})`);
  }
  return (await resp.json()) as T;
}

export const api = {
  bootstrap(token: string): Promise<BootstrapPayload> {
    return apiFetch<BootstrapPayload>('/api/bootstrap', token);
  },

  sendEmail(
    token: string,
    payload: {
      fromEmail?: string;
      to: string;
      recipientName?: string;
      subject: string;
      body: string;
      trackOpens: boolean;
      trackLinks: boolean;
      monitorReply: boolean;
      includeSignature: boolean;
      signatureText: string;
      templateId?: string | null;
      replyThreadId?: string;
      inReplyToMessageId?: string;
    },
  ): Promise<{ email: TrackedEmail; contacts: CrmContact[] }> {
    return apiFetch('/api/emails/send', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  syncReplies(token: string): Promise<{
    checkedCount: number;
    newlyRepliedCount: number;
    emails: TrackedEmail[];
    events: TrackingEvent[];
  }> {
    return apiFetch('/api/emails/sync-replies', token, { method: 'POST' });
  },

  dismissReminder(token: string, emailId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/emails/${encodeURIComponent(emailId)}/dismiss-reminder`, token, {
      method: 'POST',
    });
  },

  deleteEmail(token: string, emailId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/emails/${encodeURIComponent(emailId)}`, token, {
      method: 'DELETE',
    });
  },

  sendCampaign(
    token: string,
    payload: {
      fromEmail?: string;
      name: string;
      subjectTemplate: string;
      bodyTemplate: string;
      recipients: CsvRecipientRow[];
      trackOpens: boolean;
      trackLinks: boolean;
      includeSignature: boolean;
      signatureText: string;
    },
  ): Promise<{
    campaign: Campaign;
    failures: Array<{ email: string; reason: string }>;
    emails: TrackedEmail[];
    contacts: CrmContact[];
  }> {
    return apiFetch('/api/campaigns/send', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createTemplate(
    token: string,
    payload: { name: string; category: string; subject: string; body: string },
  ): Promise<{ template: EmailTemplate }> {
    return apiFetch('/api/templates', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTemplate(
    token: string,
    id: string,
    payload: { name: string; category: string; subject: string; body: string },
  ): Promise<{ template: EmailTemplate }> {
    return apiFetch(`/api/templates/${encodeURIComponent(id)}`, token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteTemplate(token: string, id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/templates/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  createDocument(
    token: string,
    payload: {
      title: string;
      externalUrl?: string;
      fileName?: string;
      mimeType?: string;
      contentBase64?: string;
    },
  ): Promise<{ document: TrackedDocument }> {
    return apiFetch('/api/documents', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteDocument(token: string, id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/documents/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  saveContact(
    token: string,
    payload: {
      email: string;
      fullName: string;
      company: string;
      notes: string;
      tags: string[];
    },
  ): Promise<{ contact: CrmContact }> {
    return apiFetch('/api/contacts', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteContact(token: string, id: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/contacts/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  saveSettings(token: string, settings: UserSettings): Promise<{ settings: UserSettings }> {
    return apiFetch('/api/settings', token, {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  async createStreamTicket(token: string): Promise<string> {
    const res = await apiFetch<{ ticket: string }>('/api/stream-ticket', token, {
      method: 'POST',
    });
    return res.ticket;
  },
};

export function formatRelativeFr(isoDate: string | null): string {
  if (!isoDate) return '—';
  const diffSec = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
  if (diffSec < 45) return "À l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Il y a ${diffHr} h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `Il y a ${diffDay} j`;
  return new Date(isoDate).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeFr(isoDate: string | null): string {
  if (!isoDate) return '—';
  return new Date(isoDate).toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Lien externe';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function playSoftNotificationChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}
