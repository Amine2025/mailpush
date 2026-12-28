import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { MailPulseStore } from './server/db.ts';
import { parseRecipientList } from './src/lib/analytics.ts';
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
import type { GmailConnectionStatus, TrackedEmail, UserProfile } from './src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 43-byte valid 1x1 transparent GIF
const TRANSPARENT_GIF_1X1 = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'mailpulse.db');
const VIDEOS_DIR = path.join(DATA_DIR, 'uploads', 'videos');
fs.mkdirSync(VIDEOS_DIR, { recursive: true });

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

interface StreamTicket {
  userEmail: string;
  expiresAt: number;
}
const streamTickets = new Map<string, StreamTicket>();

// Strictly RAM-only active session tokens for background scheduled-send dispatch (never written to disk)
interface ActiveUserToken {
  accessToken: string;
  user: UserProfile;
  trackingBaseUrl: string;
  expiresAt: number;
}
const activeUserTokens = new Map<string, ActiveUserToken>();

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
  activeUserTokens.set(user.email.toLowerCase(), {
    accessToken: token,
    user,
    trackingBaseUrl: resolvePublicBaseUrl(req),
    expiresAt: Date.now() + 50 * 60 * 1000,
  });
  next();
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

/**
 * Shared dispatch helper supporting both single sends and individual-tracked group sends.
 */
async function dispatchTrackedEmailBatch(params: {
  user: UserProfile;
  accessToken: string;
  trackingBaseUrl: string;
  fromEmail?: string;
  recipients: string[];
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
}): Promise<TrackedEmail[]> {
  const userSettings = store.getSettings(params.user.email);
  const sender = resolveSenderIdentity({
    primaryEmail: params.user.email,
    primaryName: params.user.name,
    aliases: userSettings.sendAsAliases,
    requestedEmail: params.fromEmail || '',
  });

  const groupId = params.recipients.length > 1 ? makeId('grp') : null;
  const createdEmails: TrackedEmail[] = [];

  for (const recipientEmail of params.recipients) {
    const trackId = makeId('tr');
    const { html, links } = buildTrackedHtmlBody({
      plainBody: params.body,
      trackingBaseUrl: params.trackingBaseUrl,
      trackOpens: params.trackOpens,
      trackLinks: params.trackLinks,
      trackId,
      includeSignature: params.includeSignature,
      signatureText: params.signatureText,
      generateLinkToken: () => makeId('lk'),
    });

    const raw = buildGmailRawMessage({
      from: sender.formattedFrom,
      to: recipientEmail,
      subject: params.subject,
      htmlBody: html,
      plainBody: params.body,
      replyTo: sender.isAlias ? sender.email : undefined,
      inReplyTo:
        params.recipients.length === 1 && params.inReplyToMessageId
          ? params.inReplyToMessageId
          : undefined,
      references:
        params.recipients.length === 1 && params.inReplyToMessageId
          ? params.inReplyToMessageId
          : undefined,
    });

    const gmailResp = await sendViaGmailApi({
      accessToken: params.accessToken,
      raw,
      threadId:
        params.recipients.length === 1 && params.replyThreadId ? params.replyThreadId : undefined,
    });

    const created = store.createTrackedEmail({
      id: trackId,
      userEmail: params.user.email,
      senderEmail: sender.email,
      recipientEmail,
      recipientName:
        params.recipients.length === 1 ? stripCrLf(params.recipientName || '').slice(0, 120) : '',
      subject: params.subject,
      bodyPreview: params.body.replace(/\s+/g, ' ').trim().slice(0, 240),
      gmailMessageId: gmailResp.id,
      gmailThreadId: gmailResp.threadId,
      groupId,
      trackOpens: params.trackOpens,
      trackLinks: params.trackLinks,
      monitorReply: params.monitorReply,
      links: links.map((l) => ({ id: l.token, targetUrl: l.originalUrl, label: l.originalUrl })),
    });
    createdEmails.push(created);
  }

  if (params.templateId) {
    store.incrementTemplateUsage(params.user.email, params.templateId);
  }

  return createdEmails;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '';
}

function isPdfDocument(doc: { mimeType: string | null; fileName: string | null }): boolean {
  if (doc.mimeType?.toLowerCase().includes('pdf')) return true;
  if (doc.fileName?.toLowerCase().endsWith('.pdf')) return true;
  return false;
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '18mb' }));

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

// ---- PUBLIC DOCUMENT TRACKER (REDIRECTS PDFs TO INTERACTIVE PER-PAGE VIEWER) ----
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
      totalReadSeconds: document.totalReadSeconds,
      lastViewedAt: document.lastViewedAt,
      createdAt: document.createdAt,
      pageMetrics: document.pageMetrics,
    },
  });

  if (document.externalUrl && isSafeRedirectUrl(document.externalUrl)) {
    res.redirect(302, document.externalUrl);
    return;
  }

  // Uploaded PDFs open in our interactive per-page tracked viewer
  if (document.contentBase64 && isPdfDocument(document)) {
    res.redirect(302, `/v/doc/${encodeURIComponent(document.id)}`);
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

// ---- PUBLIC PDF VIEWER DATA & PER-PAGE HEARTBEAT ----
app.get('/api/public/doc/:docId', (req, res) => {
  const docId = String(req.params.docId || '');
  if (!isValidTrackingId(docId)) {
    res.status(400).json({ error: 'Identifiant document invalide.' });
    return;
  }
  const doc = store.getDocumentFullById(docId);
  if (!doc) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  res.json({
    id: doc.id,
    title: doc.title,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    isPdf: isPdfDocument(doc),
    hasFile: Boolean(doc.contentBase64),
    externalUrl: doc.externalUrl,
  });
});

app.get('/api/public/doc/:docId/file', (req, res) => {
  const docId = String(req.params.docId || '');
  if (!isValidTrackingId(docId)) {
    res.status(400).send('Identifiant document invalide.');
    return;
  }
  const doc = store.getDocumentFullById(docId);
  if (!doc || !doc.contentBase64) {
    res.status(404).send('Fichier introuvable.');
    return;
  }
  const safeName = (doc.fileName || `${doc.title}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const buffer = Buffer.from(doc.contentBase64, 'base64');
  const forceDownload = req.query.download === '1';
  res.setHeader('Content-Type', doc.mimeType || 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}"`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.status(200).end(buffer);
});

app.post('/api/public/doc/:docId/heartbeat', (req, res) => {
  const docId = String(req.params.docId || '');
  if (!isValidTrackingId(docId)) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  const { pageNumber = 1, secondsDelta = 0, isNewPageView = false } = req.body ?? {};
  const updated = store.recordDocumentPageHeartbeat({
    docId,
    pageNumber: Number(pageNumber),
    secondsDelta: Number(secondsDelta),
    isNewPageView: Boolean(isNewPageView),
  });
  if (!updated) {
    res.status(404).json({ error: 'Document introuvable.' });
    return;
  }
  broadcastToUser(updated.userEmail, 'document_updated', { document: updated });
  res.json({ ok: true });
});

// ---- PUBLIC POLLS (1-CLICK VOTE FROM EMAIL OR PUBLIC PAGE) ----
app.get('/api/t/poll/:pollId/vote/:optionIndex', (req, res) => {
  const pollId = String(req.params.pollId || '');
  const optionIndex = Number(req.params.optionIndex);
  if (!isValidTrackingId(pollId) || !Number.isInteger(optionIndex) || optionIndex < 0) {
    res.status(400).send('Lien de sondage invalide.');
    return;
  }
  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));
  const voterLabel = stripCrLf(String(req.query.voter || '')).slice(0, 120);

  const result = store.recordPollVote({
    pollId,
    voteId: makeId('pv'),
    eventId: makeId('ev'),
    optionIndex,
    voterLabel,
    deviceLabel,
    clientLabel,
    ipMasked,
    userAgent: ua,
  });

  if (!result) {
    res.status(404).send('Sondage introuvable.');
    return;
  }

  broadcastToUser(result.poll.userEmail, 'poll_event', {
    poll: result.poll,
    event: result.event,
  });

  res.redirect(302, `/v/poll/${encodeURIComponent(pollId)}?voted=${optionIndex}`);
});

app.get('/api/public/poll/:pollId', (req, res) => {
  const pollId = String(req.params.pollId || '');
  if (!isValidTrackingId(pollId)) {
    res.status(400).json({ error: 'Sondage invalide.' });
    return;
  }
  const poll = store.getPollById(pollId);
  if (!poll) {
    res.status(404).json({ error: 'Sondage introuvable.' });
    return;
  }
  res.json({
    id: poll.id,
    question: poll.question,
    options: poll.options,
    totalVotes: poll.totalVotes,
    createdAt: poll.createdAt,
  });
});

app.post('/api/public/poll/:pollId/vote', (req, res) => {
  const pollId = String(req.params.pollId || '');
  const optionIndex = Number(req.body?.optionIndex);
  if (!isValidTrackingId(pollId) || !Number.isInteger(optionIndex) || optionIndex < 0) {
    res.status(400).json({ error: 'Option invalide.' });
    return;
  }
  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));
  const voterLabel = stripCrLf(String(req.body?.voterLabel || '')).slice(0, 120);

  const result = store.recordPollVote({
    pollId,
    voteId: makeId('pv'),
    eventId: makeId('ev'),
    optionIndex,
    voterLabel,
    deviceLabel,
    clientLabel,
    ipMasked,
    userAgent: ua,
  });
  if (!result) {
    res.status(404).json({ error: 'Sondage ou option introuvable.' });
    return;
  }
  broadcastToUser(result.poll.userEmail, 'poll_event', {
    poll: result.poll,
    event: result.event,
  });
  res.json({
    id: result.poll.id,
    question: result.poll.question,
    options: result.poll.options,
    totalVotes: result.poll.totalVotes,
    chosenLabel: result.chosenLabel,
  });
});

// ---- PUBLIC VIDEO MESSAGES (STREAM + WATCH PROGRESS) ----
app.get('/api/public/video/:videoId', (req, res) => {
  const videoId = String(req.params.videoId || '');
  if (!isValidTrackingId(videoId)) {
    res.status(400).json({ error: 'Vidéo invalide.' });
    return;
  }
  const video = store.getVideoFullById(videoId);
  if (!video) {
    res.status(404).json({ error: 'Message vidéo introuvable.' });
    return;
  }
  res.json({
    id: video.id,
    title: video.title,
    description: video.description,
    mimeType: video.mimeType,
    durationSec: video.durationSec,
    ctaLabel: video.ctaLabel,
    ctaUrl: video.ctaUrl,
    viewCount: video.viewCount,
    createdAt: video.createdAt,
  });
});

app.get('/api/public/video/:videoId/stream', (req, res) => {
  const videoId = String(req.params.videoId || '');
  if (!isValidTrackingId(videoId)) {
    res.status(400).send('Vidéo invalide.');
    return;
  }
  const video = store.getVideoFullById(videoId);
  if (!video) {
    res.status(404).send('Message vidéo introuvable.');
    return;
  }
  const resolved = path.resolve(VIDEOS_DIR, path.basename(video.filePath));
  if (!resolved.startsWith(VIDEOS_DIR) || !fs.existsSync(resolved)) {
    res.status(404).send('Fichier vidéo indisponible.');
    return;
  }

  const stat = fs.statSync(resolved);
  const fileSize = stat.size;
  const range = req.headers.range;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || end >= fileSize || start > end) {
      res.status(416).send('Plage invalide');
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', end - start + 1);
    res.setHeader('Content-Type', video.mimeType || 'video/webm');
    fs.createReadStream(resolved, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', fileSize);
  res.setHeader('Content-Type', video.mimeType || 'video/webm');
  fs.createReadStream(resolved).pipe(res);
});

app.post('/api/public/video/:videoId/progress', (req, res) => {
  const videoId = String(req.params.videoId || '');
  if (!isValidTrackingId(videoId)) {
    res.status(400).json({ error: 'Vidéo invalide.' });
    return;
  }
  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));
  const {
    isInitialPlay = false,
    watchSecondsDelta = 0,
    percentWatched = 0,
    ctaClicked = false,
  } = req.body ?? {};

  const result = store.recordVideoProgress({
    videoId,
    eventId: isInitialPlay || ctaClicked ? makeId('ev') : undefined,
    isInitialPlay: Boolean(isInitialPlay),
    watchSecondsDelta: Number(watchSecondsDelta),
    percentWatched: Number(percentWatched),
    ctaClicked: Boolean(ctaClicked),
    deviceLabel,
    clientLabel,
    ipMasked,
    userAgent: ua,
  });

  if (!result) {
    res.status(404).json({ error: 'Message vidéo introuvable.' });
    return;
  }

  broadcastToUser(result.video.userEmail, 'video_event', {
    video: result.video,
    event: result.event,
  });
  res.json({ ok: true });
});

// ---- PUBLIC ESIGNATURE PAGE ----
app.get('/api/public/sign/:reqId', (req, res) => {
  const reqId = String(req.params.reqId || '');
  if (!isValidTrackingId(reqId)) {
    res.status(400).json({ error: 'Demande de signature invalide.' });
    return;
  }
  const sig = store.getSignatureRequestById(reqId);
  if (!sig) {
    res.status(404).json({ error: 'Demande de signature introuvable.' });
    return;
  }
  res.json({
    id: sig.id,
    title: sig.title,
    documentId: sig.documentId,
    documentText: sig.documentText,
    signerName: sig.signerName,
    signerEmail: sig.signerEmail,
    status: sig.status,
    signedName: sig.signedName,
    signatureDataUrl: sig.signatureDataUrl,
    signedAt: sig.signedAt,
    documentHash: sig.documentHash,
    createdAt: sig.createdAt,
  });
});

app.post('/api/public/sign/:reqId/complete', (req, res) => {
  const reqId = String(req.params.reqId || '');
  if (!isValidTrackingId(reqId)) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  const { signedName, signatureDataUrl, consent } = req.body ?? {};
  const cleanName = stripCrLf(String(signedName || '')).slice(0, 140);
  const dataUrl = String(signatureDataUrl || '');

  if (!cleanName) {
    res.status(400).json({ error: 'Veuillez saisir votre nom complet.' });
    return;
  }
  if (!consent) {
    res.status(400).json({ error: 'Veuillez cocher la case de consentement électronique.' });
    return;
  }
  if (!dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > 600_000) {
    res.status(400).json({ error: 'Signature manuscrite invalide ou trop volumineuse.' });
    return;
  }

  const ua = String(req.headers['user-agent'] || '');
  const { deviceLabel, clientLabel } = parseTrackingUserAgent(ua);
  const ipMasked = maskIpAddress(getClientIp(req));

  const result = store.completeSignatureRequest({
    reqId,
    eventId: makeId('ev'),
    signedName: cleanName,
    signatureDataUrl: dataUrl,
    signerIpMasked: ipMasked,
    signerUserAgent: ua,
    deviceLabel,
    clientLabel,
  });

  if (!result) {
    res.status(409).json({ error: 'Ce document est introuvable ou a déjà été signé.' });
    return;
  }

  broadcastToUser(result.signature.userEmail, 'signature_event', {
    signature: result.signature,
    event: result.event,
  });

  res.json({
    id: result.signature.id,
    status: result.signature.status,
    signedName: result.signature.signedName,
    signedAt: result.signature.signedAt,
    documentHash: result.signature.documentHash,
    signatureDataUrl: result.signature.signatureDataUrl,
  });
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

app.post('/api/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  activeUserTokens.delete(req.user!.email.toLowerCase());
  res.json({ ok: true });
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
    scheduledEmails: store.listScheduledEmails(user.email),
    events: store.listEvents(user.email),
    templates: store.listTemplates(user.email),
    campaigns: store.listCampaigns(user.email),
    documents: store.listDocuments(user.email),
    polls: store.listPolls(user.email),
    videos: store.listVideoMessages(user.email),
    signatures: store.listSignatureRequests(user.email),
    contacts: store.listContacts(user.email),
    settings: store.getSettings(user.email),
  });
});

// ---- SEND TRACKED EMAIL (SINGLE OR INDIVIDUAL GROUP TRACKING) ----
app.post('/api/emails/send', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const accessToken = req.accessToken!;
  const {
    fromEmail = '',
    to = '',
    recipients: rawRecipients,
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

  const parsed = Array.isArray(rawRecipients)
    ? parseRecipientList(rawRecipients.map((r) => String(r || '')).join(','))
    : parseRecipientList(String(to || ''));

  const cleanSubject = stripCrLf(String(subject || ''));
  const plainBody = String(body || '');

  if (parsed.valid.length === 0 || parsed.invalid.length > 0) {
    res.status(400).json({
      error:
        parsed.invalid.length > 0
          ? `Adresse(s) invalide(s) : ${parsed.invalid.slice(0, 3).join(', ')}`
          : 'Adresse e-mail du destinataire invalide.',
    });
    return;
  }
  if (parsed.valid.length > 30) {
    res.status(400).json({
      error: 'Maximum 30 destinataires par envoi groupé individuel (utilisez Campagnes pour plus).',
    });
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

  try {
    const createdEmails = await dispatchTrackedEmailBatch({
      user,
      accessToken,
      trackingBaseUrl: resolvePublicBaseUrl(req),
      fromEmail: String(fromEmail || ''),
      recipients: parsed.valid,
      recipientName: String(recipientName || ''),
      subject: cleanSubject,
      body: plainBody,
      trackOpens: Boolean(trackOpens),
      trackLinks: Boolean(trackLinks),
      monitorReply: Boolean(monitorReply),
      includeSignature: Boolean(includeSignature),
      signatureText: String(signatureText || ''),
      templateId: typeof templateId === 'string' ? templateId : null,
      replyThreadId: replyThreadId ? String(replyThreadId) : undefined,
      inReplyToMessageId: inReplyToMessageId ? String(inReplyToMessageId) : undefined,
    });

    res.status(201).json({
      email: createdEmails[0],
      emails: createdEmails,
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

// ---- SCHEDULED TRACKED EMAILS ----
app.post('/api/scheduled-emails', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const {
    fromEmail = '',
    to = '',
    recipients: rawRecipients,
    recipientName = '',
    subject,
    body,
    trackOpens = true,
    trackLinks = true,
    monitorReply = true,
    includeSignature = false,
    signatureText = '',
    templateId = null,
    scheduledFor,
  } = req.body ?? {};

  const parsed = Array.isArray(rawRecipients)
    ? parseRecipientList(rawRecipients.map((r) => String(r || '')).join(','))
    : parseRecipientList(String(to || ''));

  const cleanSubject = stripCrLf(String(subject || ''));
  const plainBody = String(body || '');
  const schedMs = Date.parse(String(scheduledFor || ''));

  if (parsed.valid.length === 0 || parsed.invalid.length > 0 || parsed.valid.length > 30) {
    res.status(400).json({ error: 'Veuillez fournir entre 1 et 30 adresses destinataires valides.' });
    return;
  }
  if (!cleanSubject || !plainBody.trim()) {
    res.status(400).json({ error: 'Objet et contenu du message sont requis.' });
    return;
  }
  if (!Number.isFinite(schedMs) || schedMs < Date.now() - 60_000) {
    res.status(400).json({ error: "Veuillez choisir une date et une heure futures pour la programmation." });
    return;
  }

  const userSettings = store.getSettings(user.email);
  const sender = resolveSenderIdentity({
    primaryEmail: user.email,
    primaryName: user.name,
    aliases: userSettings.sendAsAliases,
    requestedEmail: String(fromEmail || ''),
  });

  const created = store.createScheduledEmail({
    id: makeId('sch'),
    userEmail: user.email,
    senderEmail: sender.email,
    recipients: parsed.valid,
    recipientName: stripCrLf(String(recipientName || '')).slice(0, 120),
    subject: cleanSubject,
    body: plainBody,
    trackOpens: Boolean(trackOpens),
    trackLinks: Boolean(trackLinks),
    monitorReply: Boolean(monitorReply),
    includeSignature: Boolean(includeSignature),
    signatureText: String(signatureText || ''),
    templateId: typeof templateId === 'string' ? templateId : null,
    scheduledFor: new Date(schedMs).toISOString(),
  });

  res.status(201).json({ scheduledEmail: created });
});

app.post('/api/scheduled-emails/:id/send-now', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const accessToken = req.accessToken!;
  const job = store.getScheduledEmail(user.email, String(req.params.id));
  if (!job) {
    res.status(404).json({ error: 'Envoi programmé introuvable.' });
    return;
  }
  if (job.status === 'sent') {
    res.status(409).json({ error: 'Cet e-mail programmé a déjà été envoyé.' });
    return;
  }

  store.updateScheduledStatus(job.id, 'sending');
  try {
    const createdEmails = await dispatchTrackedEmailBatch({
      user,
      accessToken,
      trackingBaseUrl: resolvePublicBaseUrl(req),
      fromEmail: job.senderEmail,
      recipients: job.recipients,
      recipientName: job.recipientName,
      subject: job.subject,
      body: job.body,
      trackOpens: job.trackOpens,
      trackLinks: job.trackLinks,
      monitorReply: job.monitorReply,
      includeSignature: job.includeSignature,
      signatureText: job.signatureText,
      templateId: job.templateId,
    });
    store.updateScheduledStatus(job.id, 'sent', { sentAt: new Date().toISOString() });
    res.json({
      scheduledEmail: store.getScheduledEmail(user.email, job.id),
      emails: createdEmails,
      contacts: store.listContacts(user.email),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur Gmail lors de la relance.';
    store.updateScheduledStatus(job.id, 'failed', { errorMessage: msg });
    res.status(err instanceof GmailApiError ? err.httpStatus : 502).json({ error: msg });
  }
});

app.delete('/api/scheduled-emails/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteScheduledEmail(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Envoi programmé introuvable.' });
    return;
  }
  res.json({ ok: true });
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
      // Skip individual thread failure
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

// ---- MAIL MERGE CAMPAIGNS ----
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
    if (contentBase64.length > 8_500_000) {
      res.status(400).json({ error: 'Fichier trop volumineux (limite : 6 Mo).' });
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

// ---- POLLS CRUD ----
app.post('/api/polls', requireAuth, (req: AuthenticatedRequest, res) => {
  const { question, options } = req.body ?? {};
  const cleanQuestion = stripCrLf(String(question || '')).slice(0, 240);
  const cleanOptions = Array.isArray(options)
    ? options.map((o) => stripCrLf(String(o || '')).slice(0, 120)).filter(Boolean)
    : [];

  if (!cleanQuestion) {
    res.status(400).json({ error: 'La question du sondage est obligatoire.' });
    return;
  }
  if (cleanOptions.length < 2 || cleanOptions.length > 6) {
    res.status(400).json({ error: 'Veuillez proposer entre 2 et 6 réponses.' });
    return;
  }

  const poll = store.createPoll({
    id: makeId('pl'),
    userEmail: req.user!.email,
    question: cleanQuestion,
    options: cleanOptions,
  });
  res.status(201).json({ poll });
});

app.delete('/api/polls/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deletePoll(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Sondage introuvable.' });
    return;
  }
  res.json({ ok: true });
});

// ---- VIDEO MESSAGES CRUD ----
const ALLOWED_VIDEO_MIMES: Record<string, string> = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

app.post('/api/videos', requireAuth, (req: AuthenticatedRequest, res) => {
  const {
    title,
    description = '',
    mimeType = 'video/webm',
    durationSec = 0,
    ctaLabel = '',
    ctaUrl = '',
    contentBase64,
  } = req.body ?? {};

  const cleanTitle = stripCrLf(String(title || '')).slice(0, 140);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Le titre de la vidéo est requis.' });
    return;
  }

  const baseMime = String(mimeType || 'video/webm').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_VIDEO_MIMES[baseMime];
  if (!ext) {
    res.status(400).json({ error: 'Format vidéo non pris en charge (utilisez WebM ou MP4).' });
    return;
  }

  if (typeof contentBase64 !== 'string' || contentBase64.length < 100 || contentBase64.length > 17_000_000) {
    res.status(400).json({ error: 'Fichier vidéo manquant ou supérieur à la limite de 12 Mo.' });
    return;
  }

  const cleanCtaUrl = String(ctaUrl || '').trim();
  if (cleanCtaUrl && !isSafeRedirectUrl(cleanCtaUrl)) {
    res.status(400).json({ error: "L'URL du bouton d'action doit commencer par http:// ou https://." });
    return;
  }

  const id = makeId('vid');
  const fileName = `${id}.${ext}`;
  const fullPath = path.join(VIDEOS_DIR, fileName);
  const buffer = Buffer.from(contentBase64, 'base64');
  fs.writeFileSync(fullPath, buffer);

  const video = store.createVideoMessage({
    id,
    userEmail: req.user!.email,
    title: cleanTitle,
    description: String(description || '').trim().slice(0, 800),
    filePath: fileName,
    mimeType: baseMime,
    fileSize: buffer.length,
    durationSec: Math.max(0, Math.min(600, Math.round(Number(durationSec) || 0))),
    ctaLabel: stripCrLf(String(ctaLabel || '')).slice(0, 60),
    ctaUrl: cleanCtaUrl,
  });

  res.status(201).json({ video });
});

app.delete('/api/videos/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const { deleted, filePath } = store.deleteVideoMessage(req.user!.email, String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Message vidéo introuvable.' });
    return;
  }
  if (filePath) {
    const resolved = path.resolve(VIDEOS_DIR, path.basename(filePath));
    if (resolved.startsWith(VIDEOS_DIR) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  res.json({ ok: true });
});

// ---- ESIGNATURE REQUESTS CRUD ----
app.post('/api/signatures', requireAuth, (req: AuthenticatedRequest, res) => {
  const { title, documentId = null, documentText = '', signerName, signerEmail } = req.body ?? {};
  const cleanTitle = stripCrLf(String(title || '')).slice(0, 160);
  const cleanSignerName = stripCrLf(String(signerName || '')).slice(0, 120);
  const cleanSignerEmail = stripCrLf(String(signerEmail || '')).toLowerCase();
  const cleanText = String(documentText || '').trim().slice(0, 20_000);
  const cleanDocId = documentId && isValidTrackingId(String(documentId)) ? String(documentId) : null;

  if (!cleanTitle) {
    res.status(400).json({ error: 'Le titre du document à signer est requis.' });
    return;
  }
  if (!cleanSignerName || !isValidEmail(cleanSignerEmail)) {
    res.status(400).json({ error: 'Nom et adresse e-mail valides du signataire requis.' });
    return;
  }
  if (!cleanText && !cleanDocId) {
    res.status(400).json({ error: 'Ajoutez un texte d’accord ou associez un PDF suivi.' });
    return;
  }

  const hashInput = `${cleanTitle}|${cleanDocId ?? ''}|${cleanText}|${cleanSignerEmail}|${Date.now()}`;
  const documentHash = crypto.createHash('sha256').update(hashInput).digest('hex');

  const signature = store.createSignatureRequest({
    id: makeId('sig'),
    userEmail: req.user!.email,
    title: cleanTitle,
    documentId: cleanDocId,
    documentText: cleanText,
    signerName: cleanSignerName,
    signerEmail: cleanSignerEmail,
    documentHash,
  });

  res.status(201).json({ signature });
});

app.delete('/api/signatures/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const ok = store.deleteSignatureRequest(req.user!.email, String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Demande de signature introuvable.' });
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

// ---- BACKGROUND SCHEDULER LOOP (EVERY 15 SECONDS) ----
let schedulerBusy = false;
async function processDueScheduledEmails(): Promise<void> {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    const dueJobs = store.listDueScheduledEmails(new Date().toISOString());
    for (const job of dueJobs) {
      const session = activeUserTokens.get(job.userEmail.toLowerCase());
      if (!session || session.expiresAt < Date.now()) {
        store.updateScheduledStatus(job.id, 'awaiting_auth', {
          errorMessage: 'Session Gmail expirée : reconnectez-vous et cliquez sur « Envoyer maintenant ».',
        });
        broadcastToUser(job.userEmail, 'scheduled_updated', {
          scheduledEmail: store.getScheduledEmail(job.userEmail, job.id),
        });
        continue;
      }

      store.updateScheduledStatus(job.id, 'sending');
      try {
        const createdEmails = await dispatchTrackedEmailBatch({
          user: session.user,
          accessToken: session.accessToken,
          trackingBaseUrl: session.trackingBaseUrl,
          fromEmail: job.senderEmail,
          recipients: job.recipients,
          recipientName: job.recipientName,
          subject: job.subject,
          body: job.body,
          trackOpens: job.trackOpens,
          trackLinks: job.trackLinks,
          monitorReply: job.monitorReply,
          includeSignature: job.includeSignature,
          signatureText: job.signatureText,
          templateId: job.templateId,
        });
        store.updateScheduledStatus(job.id, 'sent', { sentAt: new Date().toISOString() });
        broadcastToUser(job.userEmail, 'scheduled_sent', {
          scheduledEmail: store.getScheduledEmail(job.userEmail, job.id),
          emails: createdEmails,
        });
      } catch (err) {
        if (err instanceof GmailApiError && err.code === 'auth_expired') {
          activeUserTokens.delete(job.userEmail.toLowerCase());
          store.updateScheduledStatus(job.id, 'awaiting_auth', {
            errorMessage: 'Session Gmail expirée : reconnectez-vous et cliquez sur « Envoyer maintenant ».',
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Erreur lors de lenvoi programmé.';
          store.updateScheduledStatus(job.id, 'failed', { errorMessage: msg });
        }
        broadcastToUser(job.userEmail, 'scheduled_updated', {
          scheduledEmail: store.getScheduledEmail(job.userEmail, job.id),
        });
      }
    }
  } finally {
    schedulerBusy = false;
  }
}

setInterval(() => {
  void processDueScheduledEmails();
}, 15_000);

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
