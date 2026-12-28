import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { MailPulseStore } from './server/db.ts';
import {
  buildGmailRawMessage,
  buildTrackedHtmlBody,
  interpolateTemplate,
  isOwnSenderHeader,
  isSafeRedirectUrl,
  isValidEmail,
  isValidTrackingId,
  maskIpAddress,
  parseGmailApiError,
  parseTrackingUserAgent,
  resolveSenderIdentity,
  stripCrLf,
} from './src/lib/trackingLogic.ts';
import type { GmailConnectionStatus, UserProfile } from './src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 43-byte valid 1x1 transparent GIF
const TRANSPARENT_GIF_1X1 = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = path.resolve(__dirname, 'data', 'mailpulse.db');
const store = new MailPulseStore(DB_PATH);

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('base64url')}`;
}

// ---- REAL-TIME SSE BROADCASTER ----
const sseClients = new Map<string, Set<Response>>();

function broadcastToUser(userEmail: string, eventName: string, payload: unknown): void {
  const clients = sseClients.get(userEmail.toLowerCase());
  if (!clients || clients.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(serialized);
    } catch {
      clients.delete(res);
    }
  }
}

// Single-use short-lived SSE tickets (avoids placing Google OAuth tokens in URL query strings)
interface StreamTicket {
  userEmail: string;
  expiresAt: number;
}
const streamTickets = new Map<string, StreamTicket>();

// ---- GOOGLE OAUTH BEARER TOKEN VERIFICATION ----
interface CachedTokenUser {
  user: UserProfile;
  expiresAt: number;
}
const tokenCache = new Map<string, CachedTokenUser>();

interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  accessToken?: string;
}

async function verifyGoogleAccessToken(token: string): Promise<UserProfile | null> {
  if (!token || token.length < 20 || token.length > 4096) {
    return null;
  }
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = tokenCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  try {
    const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      tokenCache.delete(hash);
      return null;
    }
    const data = (await resp.json()) as {
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!data.email) {
      return null;
    }
    const user: UserProfile = {
      email: data.email.toLowerCase(),
      name: data.name || data.email.split('@')[0],
      picture: data.picture,
    };
    tokenCache.set(hash, {
      user,
      expiresAt: Date.now() + 4 * 60 * 1000,
    });
    return user;
  } catch {
    return null;
  }
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification Google requise.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyGoogleAccessToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session Google expirée ou invalide. Veuillez vous reconnecter.' });
    return;
  }
  req.user = user;
  req.accessToken = token;
  next();
}

function resolvePublicBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && isSafeRedirectUrl(envUrl) && !envUrl.includes('MY_APP_URL')) {
    return envUrl;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`)
    .split(',')[0]
    .trim();
  return `${forwardedProto}://${host}`;
}

class GmailApiError extends Error {
  code: 'api_disabled' | 'missing_scopes' | 'auth_expired' | 'invalid_request' | 'unknown';
  httpStatus: number;
  enableUrl?: string;

  constructor(parsed: ReturnType<typeof parseGmailApiError>) {
    super(parsed.message);
    this.name = 'GmailApiError';
    this.code = parsed.code;
    this.httpStatus = parsed.httpStatus;
    this.enableUrl = parsed.enableUrl;
  }
}

async function checkGmailAccess(accessToken: string): Promise<GmailConnectionStatus> {
  try {
    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (resp.ok) {
      return { ready: true };
    }
    const errBody = await resp.text().catch(() => '');
    const parsed = parseGmailApiError(resp.status, errBody);
    return {
      ready: false,
      code: parsed.code === 'invalid_request' ? 'unknown' : parsed.code,
      message: parsed.message,
      enableUrl: parsed.enableUrl,
    };
  } catch {
    return { ready: true };
  }
}

async function sendViaGmailApi(params: {
  accessToken: string;
  raw: string;
  threadId?: string;
}): Promise<{ id: string; threadId: string }> {
  const bodyPayload: Record<string, string> = { raw: params.raw };
  if (params.threadId) {
    bodyPayload.threadId = params.threadId;
  }

  const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    const parsed = parseGmailApiError(resp.status, errBody);
    console.error(`[MailPulse Gmail Send Error] status=${resp.status} code=${parsed.code}`);
    throw new GmailApiError(parsed);
  }

  const data = (await resp.json()) as { id?: string; threadId?: string };
  return {
    id: data.id || '',
    threadId: data.threadId || params.threadId || '',
  };
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '';
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '7mb' }));

// ---- HEALTH CHECK ----
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mailpulse', timestamp: new Date().toISOString() });
});

// ---- PUBLIC TRACKING PIXEL (1x1 transparent GIF) ----
app.get('/api/t/open/:file', (req, res) => {
  const rawParam = String(req.params.file || '');
  const trackId = rawParam.endsWith('.gif') ? rawParam.slice(0, -4) : rawParam;

  res.setHeader('Content-Type', 'image/gif');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (isValidTrackingId(trackId)) {
    const ua = String(req.headers['user-agent'] || '');
    const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
    const ipMasked = maskIpAddress(getClientIp(req));
    const result = store.recordOpenEvent({
      trackId,
      eventId: makeId('ev'),
      deviceLabel,
      clientLabel,
      ipMasked,
      userAgent: ua,
    });
    if (result) {
      broadcastToUser(result.email.userEmail, 'tracking_event', {
        event: result.event,
        email: result.email,
      });
    }
  }

  res.status(200).end(TRANSPARENT_GIF_1X1);
});

// ---- PUBLIC LINK CLICK TRACKER & SAFE REDIRECT ----
app.get('/api/t/click/:linkId', (req, res) => {
  const linkId = String(req.params.linkId || '');
  if (!isValidTrackingId(linkId)) {
    res.status(400).send('Lien de suivi invalide.');
    return;
  }

  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));
  const result = store.recordClickEvent({
    linkId,
    eventId: makeId('ev'),
    deviceLabel,
    clientLabel,
    ipMasked,
    userAgent: ua,
  });

  if (!result || !isSafeRedirectUrl(result.targetUrl)) {
    res.status(404).send('Lien introuvable ou expiré.');
    return;
  }

  broadcastToUser(result.email.userEmail, 'tracking_event', {
    event: result.event,
    email: result.email,
  });

  res.redirect(302, result.targetUrl);
});

// ---- PUBLIC DOCUMENT TRACKER ----
app.get('/api/t/doc/:docId', (req, res) => {
  const docId = String(req.params.docId || '');
  if (!isValidTrackingId(docId)) {
    res.status(400).send('Document introuvable.');
    return;
  }

  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));
  const result = store.recordDocumentView({
    docId,
    eventId: makeId('ev'),
    deviceLabel,
    clientLabel,
    ipMasked,
    userAgent: ua,
  });

  if (!result) {
    res.status(404).send('Ce document n’existe plus.');
    return;
  }

  const { document, event } = result;
  broadcastToUser(document.userEmail, 'document_event', {
    event,
    document: {
      id: document.id,
      userEmail: document.userEmail,
      title: document.title,
      fileName: document.fileName,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
      externalUrl: document.externalUrl,
      viewCount: document.viewCount,
      lastViewedAt: document.lastViewedAt,
      createdAt: document.createdAt,
    },
  });

  if (document.externalUrl && isSafeRedirectUrl(document.externalUrl)) {
    res.redirect(302, document.externalUrl);
    return;
  }

  if (document.contentBase64) {
    const safeName = (document.fileName || `${document.title}.bin`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const buffer = Buffer.from(document.contentBase64, 'base64');
    res.setHeader('Content-Type', document.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).end(buffer);
    return;
  }

  res.status(404).send('Contenu du document indisponible.');
});

// ---- REAL-TIME SSE STREAM ----
app.post('/api/stream-ticket', requireAuth, (req: AuthenticatedRequest, res) => {
  const ticket = crypto.randomBytes(24).toString('base64url');
  streamTickets.set(ticket, {
    userEmail: req.user!.email,
    expiresAt: Date.now() + 60_000,
  });
  res.json({ ticket });
});

app.get('/api/stream', (req, res) => {
  const ticket = String(req.query.ticket || '');
  const entry = streamTickets.get(ticket);
  if (!entry || entry.expiresAt < Date.now()) {
    streamTickets.delete(ticket);
    res.status(401).json({ error: 'Ticket de flux invalide ou expiré.' });
    return;
  }
  streamTickets.delete(ticket);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const userEmail = entry.userEmail.toLowerCase();
  const group = sseClients.get(userEmail) ?? new Set<Response>();
  group.add(res);
  sseClients.set(userEmail, group);

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    group.delete(res);
    if (group.size === 0) {
      sseClients.delete(userEmail);
    }
  });
});

// ---- AUTHENTICATED WORKSPACE API ----
app.get('/api/bootstrap', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const gmailStatus = await checkGmailAccess(req.accessToken!);
  res.json({
    user,
    trackingBaseUrl: resolvePublicBaseUrl(req),
    gmailStatus,
    emails: store.listTrackedEmails(user.email),
    events: store.listEvents(user.email),
    templates: store.listTemplates(user.email),
    campaigns: store.listCampaigns(user.email),
    documents: store.listDocuments(user.email),
    contacts: store.listContacts(user.email),
    settings: store.getSettings(user.email),
  });
});

// ---- SEND TRACKED EMAIL VIA REAL GMAIL API ----
app.post('/api/emails/send', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const accessToken = req.accessToken!;
  const {
    fromEmail = '',
    to,
    recipientName = '',
    subject,
    body,
    trackOpens = true,
    trackLinks = true,
    monitorReply = true,
    includeSignature = false,
    signatureText = '',
    templateId = null,
    replyThreadId = '',
    inReplyToMessageId = '',
  } = req.body ?? {};

  const recipientEmail = stripCrLf(String(to || '')).toLowerCase();
  const cleanSubject = stripCrLf(String(subject || ''));
  const plainBody = String(body || '');

  if (!isValidEmail(recipientEmail)) {
    res.status(400).json({ error: 'Adresse e-mail du destinataire invalide.' });
    return;
  }
  if (!cleanSubject || cleanSubject.length > 250) {
    res.status(400).json({ error: "L'objet de l'e-mail est requis (max 250 caractères)." });
    return;
  }
  if (!plainBody.trim() || plainBody.length > 50_000) {
    res.status(400).json({ error: "Le corps de l'e-mail est requis." });
    return;
  }

  const userSettings = store.getSettings(user.email);
  const sender = resolveSenderIdentity({
    primaryEmail: user.email,
    primaryName: user.name,
    aliases: userSettings.sendAsAliases,
    requestedEmail: String(fromEmail || ''),
  });

  const trackId = makeId('tr');
  const trackingBaseUrl = resolvePublicBaseUrl(req);
  const { html, links } = buildTrackedHtmlBody({
    plainBody,
    trackingBaseUrl,
    trackOpens: Boolean(trackOpens),
    trackLinks: Boolean(trackLinks),
    trackId,
    includeSignature: Boolean(includeSignature),
    signatureText: String(signatureText || ''),
    generateLinkToken: () => makeId('lk'),
  });

  const raw = buildGmailRawMessage({
    from: sender.formattedFrom,
    to: recipientEmail,
    subject: cleanSubject,
    htmlBody: html,
    plainBody,
    replyTo: sender.isAlias ? sender.email : undefined,
    inReplyTo: inReplyToMessageId ? String(inReplyToMessageId) : undefined,
    references: inReplyToMessageId ? String(inReplyToMessageId) : undefined,
  });

  try {
    const gmailResp = await sendViaGmailApi({
      accessToken,
      raw,
      threadId: replyThreadId ? String(replyThreadId) : undefined,
    });

    const created = store.createTrackedEmail({
      id: trackId,
      userEmail: user.email,
      senderEmail: sender.email,
      recipientEmail,
      recipientName: stripCrLf(String(recipientName || '')).slice(0, 120),
      subject: cleanSubject,
      bodyPreview: plainBody.replace(/\s+/g, ' ').trim().slice(0, 240),
      gmailMessageId: gmailResp.id,
      gmailThreadId: gmailResp.threadId,
      trackOpens: Boolean(trackOpens),
      trackLinks: Boolean(trackLinks),
      monitorReply: Boolean(monitorReply),
      links: links.map((l) => ({ id: l.token, targetUrl: l.originalUrl, label: l.originalUrl })),
    });

    if (templateId && typeof templateId === 'string') {
      store.incrementTemplateUsage(user.email, templateId);
    }

    res.status(201).json({
      email: created,
      contacts: store.listContacts(user.email),
    });
  } catch (err) {
    if (err instanceof GmailApiError) {
      res.status(err.httpStatus).json({
        error: err.message,
        code: err.code,
        enableUrl: err.enableUrl,
      });
      return;
    }
    const msg = err instanceof Error ? err.message : "Erreur lors de l'envoi Gmail.";
    res.status(502).json({ error: msg });
  }
});

// ---- SYNC REPLIES VIA REAL GMAIL THREADS API ----
app.post('/api/emails/sync-replies', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const accessToken = req.accessToken!;
  const userSettings = store.getSettings(user.email);
  const monitored = store.listUnrepliedMonitoredEmails(user.email);

  const newlyReplied: string[] = [];
  let checkedCount = 0;

  for (const item of monitored) {
    if (!item.gmailThreadId) continue;
    checkedCount++;
    try {
      const resp = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(item.gmailThreadId)}?format=metadata&metadataHeaders=From&metadataHeaders=Date`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (resp.status === 401) {
        res.status(401).json({ error: 'Session Gmail expirée. Veuillez vous reconnecter.' });
        return;
      }
      if (!resp.ok) continue;

      const thread = (await resp.json()) as {
        messages?: Array<{
          id?: string;
          internalDate?: string;
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        }>;
      };

      const sentMs = new Date(item.sentAt).getTime();
      const replyMsg = (thread.messages || []).find((m) => {
        if (m.id === item.gmailMessageId) return false;
        const msgMs = Number(m.internalDate || 0);
        if (msgMs > 0 && msgMs < sentMs - 5000) return false;
        const fromHeader =
          m.payload?.headers?.find((h) => h.name?.toLowerCase() === 'from')?.value || '';
        return !isOwnSenderHeader(fromHeader, user.email, userSettings.sendAsAliases);
      });

      if (replyMsg) {
        const repliedAt = replyMsg.internalDate
          ? new Date(Number(replyMsg.internalDate)).toISOString()
          : new Date().toISOString();
        const updated = store.markEmailReplied({
          userEmail: user.email,
          emailId: item.id,
          eventId: makeId('ev'),
          repliedAt,
        });
        if (updated) {
          newlyReplied.push(item.id);
          broadcastToUser(user.email, 'tracking_event', {
            event: updated.event,
            email: updated.email,
          });
        }
      }
    } catch {
      // Skip individual thread failure to continue syncing remaining threads
    }
  }

  res.json({
    checkedCount,
    newlyRepliedCount: newlyReplied.length,
    emails: store.listTrackedEmails(user.email),
    events: store.listEvents(user.email),
  });
});

app.post('/api/emails/:id/dismiss-reminder', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.dismissReminder(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'E-mail introuvable.' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/emails/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteTrackedEmail(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'E-mail introuvable.' });
    return;
  }
  res.json({ ok: true });
});

// ---- MAIL MERGE CAMPAIGNS (REAL INDIVIDUAL GMAIL SENDS) ----
app.post('/api/campaigns/send', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const accessToken = req.accessToken!;
  const {
    fromEmail = '',
    name,
    subjectTemplate,
    bodyTemplate,
    recipients,
    trackOpens = true,
    trackLinks = true,
    includeSignature = false,
    signatureText = '',
  } = req.body ?? {};

  const cleanName = stripCrLf(String(name || '')).slice(0, 120);
  const cleanSubjTpl = String(subjectTemplate || '').trim();
  const cleanBodyTpl = String(bodyTemplate || '').trim();

  if (!cleanName || !cleanSubjTpl || !cleanBodyTpl) {
    res.status(400).json({ error: 'Nom, objet et contenu de campagne sont obligatoires.' });
    return;
  }
  if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 50) {
    res.status(400).json({ error: 'Veuillez fournir entre 1 et 50 destinataires valides par envoi.' });
    return;
  }

  const userSettings = store.getSettings(user.email);
  const sender = resolveSenderIdentity({
    primaryEmail: user.email,
    primaryName: user.name,
    aliases: userSettings.sendAsAliases,
    requestedEmail: String(fromEmail || ''),
  });

  const campaignId = makeId('cmp');
  const trackingBaseUrl = resolvePublicBaseUrl(req);
  let sentCount = 0;
  let failedCount = 0;
  const failures: Array<{ email: string; reason: string }> = [];

  for (const r of recipients) {
    const email = stripCrLf(String(r?.email || '')).toLowerCase();
    const vars: Record<string, string> =
      r?.variables && typeof r.variables === 'object' ? r.variables : {};

    if (!isValidEmail(email)) {
      failedCount++;
      failures.push({ email: email || 'inconnu', reason: 'Adresse invalide' });
      continue;
    }

    const personalizedSubject = stripCrLf(interpolateTemplate(cleanSubjTpl, vars));
    const personalizedBody = interpolateTemplate(cleanBodyTpl, vars);
    const trackId = makeId('tr');

    const { html, links } = buildTrackedHtmlBody({
      plainBody: personalizedBody,
      trackingBaseUrl,
      trackOpens: Boolean(trackOpens),
      trackLinks: Boolean(trackLinks),
      trackId,
      includeSignature: Boolean(includeSignature),
      signatureText: String(signatureText || ''),
      generateLinkToken: () => makeId('lk'),
    });

    const raw = buildGmailRawMessage({
      from: sender.formattedFrom,
      to: email,
      subject: personalizedSubject,
      htmlBody: html,
      plainBody: personalizedBody,
      replyTo: sender.isAlias ? sender.email : undefined,
    });

    try {
      const gmailResp = await sendViaGmailApi({ accessToken, raw });
      store.createTrackedEmail({
        id: trackId,
        userEmail: user.email,
        senderEmail: sender.email,
        recipientEmail: email,
        recipientName: stripCrLf(
          String(vars.prenom || vars.nom || vars.name || vars.fullname || ''),
        ).slice(0, 120),
        subject: personalizedSubject,
        bodyPreview: personalizedBody.replace(/\s+/g, ' ').trim().slice(0, 240),
        gmailMessageId: gmailResp.id,
        gmailThreadId: gmailResp.threadId,
        campaignId,
        trackOpens: Boolean(trackOpens),
        trackLinks: Boolean(trackLinks),
        monitorReply: true,
        links: links.map((l) => ({ id: l.token, targetUrl: l.originalUrl, label: l.originalUrl })),
      });
      sentCount++;
    } catch (err) {
      failedCount++;
      if (err instanceof GmailApiError) {
        failures.push({ email, reason: err.message });
        if (err.code === 'auth_expired' || err.code === 'api_disabled' || err.code === 'missing_scopes') {
          res.status(err.httpStatus).json({
            error: err.message,
            code: err.code,
            enableUrl: err.enableUrl,
          });
          return;
        }
      } else {
        const reason = err instanceof Error ? err.message : 'Erreur Gmail';
        failures.push({ email, reason });
      }
    }
  }

  const campaign = store.createCampaign({
    id: campaignId,
    userEmail: user.email,
    name: cleanName,
    subjectTemplate: cleanSubjTpl,
    bodyTemplate: cleanBodyTpl,
    totalRecipients: recipients.length,
    sentCount,
    failedCount,
    trackOpens: Boolean(trackOpens),
    trackLinks: Boolean(trackLinks),
  });

  res.status(201).json({
    campaign,
    failures,
    emails: store.listTrackedEmails(user.email),
    contacts: store.listContacts(user.email),
  });
});

// ---- TEMPLATES ----
app.post('/api/templates', requireAuth, (req: AuthenticatedRequest, res) => {
  const { name, category = 'Prospection', subject, body } = req.body ?? {};
  const cleanName = stripCrLf(String(name || '')).slice(0, 100);
  const cleanCategory = stripCrLf(String(category || 'Prospection')).slice(0, 40);
  const cleanSubject = stripCrLf(String(subject || '')).slice(0, 200);
  const cleanBody = String(body || '').trim().slice(0, 20_000);

  if (!cleanName || !cleanSubject || !cleanBody) {
    res.status(400).json({ error: 'Nom, objet et contenu du modèle sont requis.' });
    return;
  }

  const created = store.createTemplate({
    id: makeId('tpl'),
    userEmail: req.user!.email,
    name: cleanName,
    category: cleanCategory,
    subject: cleanSubject,
    body: cleanBody,
  });
  res.status(201).json({ template: created });
});

app.put('/api/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const { name, category = 'Prospection', subject, body } = req.body ?? {};
  const cleanName = stripCrLf(String(name || '')).slice(0, 100);
  const cleanCategory = stripCrLf(String(category || 'Prospection')).slice(0, 40);
  const cleanSubject = stripCrLf(String(subject || '')).slice(0, 200);
  const cleanBody = String(body || '').trim().slice(0, 20_000);

  if (!cleanName || !cleanSubject || !cleanBody) {
    res.status(400).json({ error: 'Nom, objet et contenu du modèle sont requis.' });
    return;
  }

  const updated = store.updateTemplate({
    id: String(req.params.id),
    userEmail: req.user!.email,
    name: cleanName,
    category: cleanCategory,
    subject: cleanSubject,
    body: cleanBody,
  });
  if (!updated) {
    res.status(404).json({ error: 'Modèle introuvable.' });
    return;
  }
  res.json({ template: updated });
});

app.delete('/api/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteTemplate(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Modèle introuvable.' });
    return;
  }
  res.json({ ok: true });
});

// ---- TRACKED DOCUMENTS ----
app.post('/api/documents', requireAuth, (req: AuthenticatedRequest, res) => {
  const { title, externalUrl, fileName, mimeType, contentBase64 } = req.body ?? {};
  const cleanTitle = stripCrLf(String(title || '')).slice(0, 140);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Le titre du document est obligatoire.' });
    return;
  }

  const trimmedUrl = externalUrl ? String(externalUrl).trim() : '';
  const hasFile = typeof contentBase64 === 'string' && contentBase64.length > 0;

  if (!trimmedUrl && !hasFile) {
    res.status(400).json({ error: 'Veuillez importer un fichier ou fournir une URL valide.' });
    return;
  }

  if (trimmedUrl && !isSafeRedirectUrl(trimmedUrl)) {
    res.status(400).json({ error: "L'URL doit commencer par http:// ou https://." });
    return;
  }

  let fileSize = 0;
  let cleanB64: string | null = null;
  if (hasFile) {
    // Limit file content to 4 MB raw (~5.5 MB base64)
    if (contentBase64.length > 5_600_000) {
      res.status(400).json({ error: 'Fichier trop volumineux (limite : 4 Mo).' });
      return;
    }
    cleanB64 = contentBase64;
    fileSize = Math.floor((contentBase64.length * 3) / 4);
  }

  const created = store.createDocument({
    id: makeId('doc'),
    userEmail: req.user!.email,
    title: cleanTitle,
    fileName: fileName ? stripCrLf(String(fileName)).slice(0, 160) : null,
    mimeType: mimeType ? stripCrLf(String(mimeType)).slice(0, 120) : null,
    fileSize,
    externalUrl: trimmedUrl || null,
    contentBase64: cleanB64,
  });

  res.status(201).json({ document: created });
});

app.delete('/api/documents/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteDocument(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  res.json({ ok: true });
});

// ---- CONTACTS CRM ----
app.post('/api/contacts', requireAuth, (req: AuthenticatedRequest, res) => {
  const { email, fullName = '', company = '', notes = '', tags = [] } = req.body ?? {};
  const cleanEmail = stripCrLf(String(email || '')).toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    res.status(400).json({ error: 'Adresse e-mail du contact invalide.' });
    return;
  }

  const cleanTags = Array.isArray(tags)
    ? tags.map((t) => stripCrLf(String(t)).slice(0, 30)).filter(Boolean)
    : [];

  const saved = store.upsertContact({
    id: makeId('ct'),
    userEmail: req.user!.email,
    email: cleanEmail,
    fullName: stripCrLf(String(fullName)).slice(0, 120),
    company: stripCrLf(String(company)).slice(0, 120),
    notes: String(notes || '').slice(0, 1000),
    tags: cleanTags,
  });

  res.status(201).json({ contact: saved });
});

app.delete('/api/contacts/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteContact(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Contact introuvable.' });
    return;
  }
  res.json({ ok: true });
});

// ---- SETTINGS ----
app.put('/api/settings', requireAuth, (req: AuthenticatedRequest, res) => {
  const body = req.body ?? {};
  const saved = store.saveSettings(req.user!.email, {
    trackOpensDefault: Boolean(body.trackOpensDefault),
    trackLinksDefault: Boolean(body.trackLinksDefault),
    monitorReplyDefault: Boolean(body.monitorReplyDefault),
    notOpenedHours: Number(body.notOpenedHours || 24),
    monitorReplyHours: Number(body.monitorReplyHours || 72),
    desktopNotifications: Boolean(body.desktopNotifications),
    soundNotifications: Boolean(body.soundNotifications),
    includeSignature: Boolean(body.includeSignature),
    signatureText: String(body.signatureText || ''),
    sendAsAliases: Array.isArray(body.sendAsAliases) ? body.sendAsAliases : [],
  });
  res.json({ settings: saved });
});

// ---- FRONTEND SERVING (VITE DEV MIDDLEWARE OR DIST STATIC) ----
async function startServer(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MailPulse server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MailPulse server:', err);
  process.exit(1);
});
