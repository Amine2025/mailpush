import type {
  CsvRecipientRow,
  FollowUpBucket,
  SendAsAlias,
  SpamAnalysisResult,
  TrackedEmail,
  UserSettings,
} from './types.ts';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidTrackingId(value: string): boolean {
  return SAFE_ID_REGEX.test(value);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function stripCrLf(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function isSafeRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RewrittenLink {
  token: string;
  originalUrl: string;
  trackingUrl: string;
}

/**
 * Converts plain text body into safe HTML, auto-linking valid http/https URLs
 * and optionally rewriting them through the MailPulse click-tracking endpoint.
 */
export function buildTrackedHtmlBody(options: {
  plainBody: string;
  trackingBaseUrl: string;
  trackOpens: boolean;
  trackLinks: boolean;
  trackId: string;
  includeSignature: boolean;
  signatureText: string;
  generateLinkToken: () => string;
}): { html: string; links: RewrittenLink[] } {
  const {
    plainBody,
    trackingBaseUrl,
    trackOpens,
    trackLinks,
    trackId,
    includeSignature,
    signatureText,
    generateLinkToken,
  } = options;

  const base = trackingBaseUrl.replace(/\/+$/, '');
  const links: RewrittenLink[] = [];
  const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;

  const lines = plainBody.replace(/\r\n/g, '\n').split('\n');
  const htmlLines = lines.map((line) => {
    let cursor = 0;
    let output = '';
    for (const match of line.matchAll(urlRegex)) {
      const idx = match.index ?? 0;
      let rawUrl = match[0];
      // Trim common trailing punctuation outside URL
      let trailing = '';
      while (/[.,;:!?)]$/.test(rawUrl)) {
        trailing = rawUrl.slice(-1) + trailing;
        rawUrl = rawUrl.slice(0, -1);
      }

      output += escapeHtml(line.slice(cursor, idx));
      if (isSafeRedirectUrl(rawUrl)) {
        let href = rawUrl;
        if (trackLinks && !rawUrl.startsWith(`${base}/api/t/`)) {
          const token = generateLinkToken();
          const trackingUrl = `${base}/api/t/click/${token}`;
          links.push({ token, originalUrl: rawUrl, trackingUrl });
          href = trackingUrl;
        }
        output += `<a href="${escapeHtml(href)}" style="color:#059669;text-decoration:underline;" target="_blank" rel="noopener noreferrer">${escapeHtml(rawUrl)}</a>`;
      } else {
        output += escapeHtml(rawUrl);
      }
      output += escapeHtml(trailing);
      cursor = idx + match[0].length;
    }
    output += escapeHtml(line.slice(cursor));
    return output;
  });

  const bodyHtml = htmlLines.join('<br />');

  const signatureHtml =
    includeSignature && signatureText.trim().length > 0
      ? `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;font-family:Arial,sans-serif;">${escapeHtml(signatureText.trim()).replace(/\n/g, '<br />')}</div>`
      : '';

  const pixelHtml = trackOpens
    ? `<img src="${escapeHtml(`${base}/api/t/open/${trackId}.gif`)}" alt="" width="1" height="1" style="width:1px;height:1px;border:0;opacity:0;display:block;" />`
    : '';

  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;margin:0;padding:0;"><div>${bodyHtml}</div>${signatureHtml}${pixelHtml}</body></html>`;

  return { html, links };
}

/**
 * Encodes a UTF-8 header value using RFC 2047 Base64 encoding when non-ASCII characters exist.
 */
export function encodeMimeHeader(value: string): string {
  const clean = stripCrLf(value);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  const b64 = typeof Buffer !== 'undefined'
    ? Buffer.from(bytes).toString('base64')
    : btoa(binary);
  return `=?UTF-8?B?${b64}?=`;
}

export function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let b64: string;
  if (typeof Buffer !== 'undefined') {
    b64 = Buffer.from(bytes).toString('base64');
  } else {
    let binary = '';
    for (const b of bytes) {
      binary += String.fromCharCode(b);
    }
    b64 = btoa(binary);
  }
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function toWrappedBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let b64: string;
  if (typeof Buffer !== 'undefined') {
    b64 = Buffer.from(bytes).toString('base64');
  } else {
    let binary = '';
    for (const b of bytes) {
      binary += String.fromCharCode(b);
    }
    b64 = btoa(binary);
  }
  return b64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}

/**
 * Builds a standards-compliant raw RFC 5322 / MIME email encoded in base64url for Gmail API.
 * Uses 76-char wrapped Base64 transfer encoding for UTF-8 plain & HTML parts to prevent
 * 998-char line-length rejections and accent corruption across all SMTP providers.
 */
export function buildGmailRawMessage(params: {
  from: string;
  to: string;
  subject: string;
  htmlBody: string;
  plainBody: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string;
  date?: Date;
}): string {
  const boundary = `mailpulse_${Math.random().toString(36).slice(2, 12)}`;
  const normalizedPlain = params.plainBody.replace(/\r?\n/g, '\r\n');
  const headers: string[] = [
    `From: ${stripCrLf(params.from)}`,
    `To: ${stripCrLf(params.to)}`,
    `Subject: ${encodeMimeHeader(params.subject)}`,
    `Date: ${(params.date ?? new Date()).toUTCString()}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  if (params.replyTo) {
    headers.push(`Reply-To: ${stripCrLf(params.replyTo)}`);
  }
  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${stripCrLf(params.inReplyTo)}`);
  }
  if (params.references) {
    headers.push(`References: ${stripCrLf(params.references)}`);
  }

  const mime = [
    headers.join('\r\n'),
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toWrappedBase64(normalizedPlain),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toWrappedBase64(params.htmlBody),
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return toBase64Url(mime);
}

/**
 * Interpolates {{variable}} placeholders for Mail Merge templates and campaigns.
 */
export function interpolateTemplate(
  template: string,
  variables: Record<string, string>,
): string {
  const normalized = new Map<string, string>();
  for (const [k, v] of Object.entries(variables)) {
    normalized.set(k.trim().toLowerCase(), v);
  }
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (full, key: string) => {
    const val = normalized.get(key.trim().toLowerCase());
    return val !== undefined && val !== '' ? val : full;
  });
}

/**
 * Parses a CSV string (comma or semicolon separated, supports quoted cells)
 * into recipient rows for Mail Merge campaigns.
 */
export function parseCsvContacts(csvText: string): {
  headers: string[];
  rows: CsvRecipientRow[];
  invalidCount: number;
} {
  const rawLines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length < 2) {
    return { headers: [], rows: [], invalidCount: 0 };
  }

  const delimiter = rawLines[0].includes(';') && !rawLines[0].includes(',') ? ';' : ',';

  const splitCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitCsvLine(rawLines[0]).map((h) => h.trim().toLowerCase());
  const emailIndex = headers.findIndex((h) =>
    ['email', 'e-mail', 'mail', 'adresse', 'courriel'].includes(h),
  );
  if (emailIndex === -1) {
    return { headers, rows: [], invalidCount: rawLines.length - 1 };
  }

  const rows: CsvRecipientRow[] = [];
  const seen = new Set<string>();
  let invalidCount = 0;

  for (let i = 1; i < rawLines.length; i++) {
    const cells = splitCsvLine(rawLines[i]);
    const email = (cells[emailIndex] ?? '').trim().toLowerCase();
    if (!isValidEmail(email) || seen.has(email)) {
      invalidCount++;
      continue;
    }
    seen.add(email);
    const variables: Record<string, string> = {};
    headers.forEach((h, idx) => {
      variables[h] = (cells[idx] ?? '').trim();
    });
    rows.push({ email, variables });
  }

  return { headers, rows, invalidCount };
}

const SPAM_TRIGGERS = [
  'gratuit',
  'urgent',
  '100%',
  'cliquez ici',
  'offre limitée',
  'offre exclusive',
  'gagnez',
  'argent facile',
  'sans risque',
  'promotion exceptionnelle',
  'free',
  'act now',
  'winner',
  'guaranteed',
];

/**
 * Evaluates deliverability and spam risk of an email before sending (inspired by Mailsuite Spam Checker).
 */
export function analyzeSpamScore(subject: string, body: string): SpamAnalysisResult {
  const warnings: string[] = [];
  let score = 0;

  const trimmedSubject = subject.trim();
  const trimmedBody = body.trim();

  if (trimmedSubject.length === 0) {
    return {
      score: 0,
      level: 'safe',
      label: 'En attente de contenu',
      warnings: [],
    };
  }

  if (trimmedSubject.length > 90) {
    score += 15;
    warnings.push('Objet trop long (> 90 caractères) : risque de troncature sur mobile.');
  }

  const letters = trimmedSubject.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  const upperLetters = letters.replace(/[^A-ZÀ-Ý]/g, '');
  if (letters.length >= 6 && upperLetters.length / letters.length > 0.5) {
    score += 25;
    warnings.push("Trop de majuscules dans l'objet (filtre anti-spam sensible).");
  }

  const exclCount = (trimmedSubject.match(/!/g) || []).length;
  if (exclCount >= 2) {
    score += 15;
    warnings.push("Multiples points d'exclamation dans l'objet.");
  }

  const combinedLower = `${trimmedSubject} ${trimmedBody}`.toLowerCase();
  const matchedTriggers = SPAM_TRIGGERS.filter((w) => combinedLower.includes(w));
  if (matchedTriggers.length > 0) {
    score += Math.min(35, matchedTriggers.length * 12);
    warnings.push(
      `Termes promotionnels détectés : ${matchedTriggers.slice(0, 3).join(', ')}.`,
    );
  }

  const urls = trimmedBody.match(/https?:\/\/[^\s]+/gi) || [];
  if (urls.length > 4) {
    score += 15;
    warnings.push(`Nombre élevé de liens (${urls.length}) : privilégiez 1 à 3 liens ciblés.`);
  }

  if (trimmedBody.length > 0 && trimmedBody.length < 25) {
    score += 10;
    warnings.push('Message très court : ajoutez un peu de contexte personnalisé.');
  }

  score = Math.min(100, score);

  if (score >= 45) {
    return { score, level: 'risk', label: 'Risque spam élevé', warnings };
  }
  if (score >= 20) {
    return { score, level: 'caution', label: 'À optimiser', warnings };
  }
  return { score, level: 'safe', label: 'Excellente délivrabilité', warnings };
}

/**
 * Classifies a tracked email into follow-up reminder buckets based on user thresholds
 * (notOpenedHours default 24h, monitorReplyHours default 72h).
 */
export function evaluateFollowUpStatus(
  email: Pick<
    TrackedEmail,
    'openCount' | 'repliedAt' | 'sentAt' | 'monitorReply' | 'reminderDismissed'
  >,
  settings: Pick<UserSettings, 'notOpenedHours' | 'monitorReplyHours'>,
  nowMs: number = Date.now(),
): {
  bucket: FollowUpBucket;
  hoursElapsed: number;
  needsFollowUp: boolean;
  reason: string | null;
} {
  const sentMs = new Date(email.sentAt).getTime();
  const hoursElapsed = Math.max(0, (nowMs - sentMs) / 3600000);

  if (email.repliedAt) {
    return {
      bucket: 'replied',
      hoursElapsed,
      needsFollowUp: false,
      reason: null,
    };
  }

  if (email.openCount === 0) {
    const overdue = !email.reminderDismissed && hoursElapsed >= settings.notOpenedHours;
    return {
      bucket: 'not_opened',
      hoursElapsed,
      needsFollowUp: overdue,
      reason: overdue
        ? `Non ouvert depuis ${Math.floor(hoursElapsed)} h (seuil ${settings.notOpenedHours} h)`
        : null,
    };
  }

  const noReplyOverdue =
    email.monitorReply &&
    !email.reminderDismissed &&
    hoursElapsed >= settings.monitorReplyHours;

  return {
    bucket: noReplyOverdue ? 'no_reply' : 'opened',
    hoursElapsed,
    needsFollowUp: noReplyOverdue,
    reason: noReplyOverdue
      ? `Ouvert mais sans réponse depuis ${Math.floor(hoursElapsed)} h (seuil ${settings.monitorReplyHours} h)`
      : null,
  };
}

/**
 * Parses HTTP User-Agent string from a pixel/click request into human-readable device & client labels.
 */
export function parseTrackingUserAgent(ua: string): {
  deviceLabel: string;
  clientLabel: string;
} {
  const s = ua || '';
  if (/GoogleImageProxy/i.test(s)) {
    return { deviceLabel: 'Proxy Gmail', clientLabel: 'Gmail' };
  }
  if (/AppleMail|CFNetwork/i.test(s)) {
    return { deviceLabel: 'Apple Mail', clientLabel: 'Apple Mail' };
  }
  if (/Outlook|Office/i.test(s)) {
    return { deviceLabel: 'Ordinateur', clientLabel: 'Outlook' };
  }
  if (/iPhone|iPad/i.test(s)) {
    return { deviceLabel: 'iOS Mobile', clientLabel: 'Safari / Mail iOS' };
  }
  if (/Android/i.test(s)) {
    return { deviceLabel: 'Android', clientLabel: 'Navigateur Mobile' };
  }
  if (/Chrome|Edg|Firefox|Safari/i.test(s)) {
    return { deviceLabel: 'Ordinateur', clientLabel: 'Navigateur Web' };
  }
  return { deviceLabel: 'Client mail', clientLabel: 'Client distant' };
}

export function maskIpAddress(ip: string): string {
  const clean = (ip || '').split(',')[0].trim().replace(/^::ffff:/, '');
  if (!clean) return 'Inconnue';
  const v4 = clean.split('.');
  if (v4.length === 4) {
    return `${v4[0]}.${v4[1]}.x.x`;
  }
  const v6 = clean.split(':');
  if (v6.length >= 3) {
    return `${v6[0]}:${v6[1]}:****`;
  }
  return 'Masquée';
}

/**
 * Resolves the authorized From identity (primary connected Gmail or one of the user's saved Send-As aliases).
 */
export function resolveSenderIdentity(params: {
  primaryEmail: string;
  primaryName: string;
  aliases: SendAsAlias[];
  requestedEmail?: string;
}): { email: string; displayName: string; formattedFrom: string; isAlias: boolean } {
  const primaryEmail = stripCrLf(params.primaryEmail).toLowerCase();
  const primaryName = stripCrLf(params.primaryName) || primaryEmail.split('@')[0];
  const req = stripCrLf(params.requestedEmail || '').toLowerCase();

  const matchAlias = (email: string) =>
    params.aliases.find((a) => a.email.trim().toLowerCase() === email && isValidEmail(a.email));

  let chosenEmail = primaryEmail;
  let chosenName = primaryName;
  let isAlias = false;

  if (req && req !== primaryEmail) {
    const found = matchAlias(req);
    if (found) {
      chosenEmail = found.email.trim().toLowerCase();
      chosenName = stripCrLf(found.displayName) || primaryName;
      isAlias = true;
    }
  } else if (!req) {
    const defaultAlias = params.aliases.find((a) => a.isDefault && isValidEmail(a.email));
    if (defaultAlias) {
      chosenEmail = defaultAlias.email.trim().toLowerCase();
      chosenName = stripCrLf(defaultAlias.displayName) || primaryName;
      isAlias = chosenEmail !== primaryEmail;
    }
  }

  const encodedName = encodeMimeHeader(chosenName);
  const formattedName =
    encodedName.startsWith('=?UTF-8?') || !/[()<>\[\]:;@\\,."]/.test(encodedName)
      ? encodedName
      : `"${encodedName.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return {
    email: chosenEmail,
    displayName: chosenName,
    formattedFrom: `${formattedName} <${chosenEmail}>`,
    isAlias,
  };
}

/**
 * Checks whether a Gmail From header belongs to the user (primary Gmail or any configured alias).
 */
export function isOwnSenderHeader(
  fromHeader: string,
  primaryEmail: string,
  aliases: SendAsAlias[],
): boolean {
  const lower = (fromHeader || '').toLowerCase();
  if (!lower) return false;
  if (lower.includes(primaryEmail.toLowerCase())) return true;
  return aliases.some((a) => a.email && lower.includes(a.email.trim().toLowerCase()));
}

/**
 * Classifies a Gmail REST API error into an actionable French user message without hiding 403/400 details.
 */
export function parseGmailApiError(
  status: number,
  rawBody: string,
  projectId = 'gen-lang-client-0189568502',
): {
  code: 'api_disabled' | 'missing_scopes' | 'auth_expired' | 'invalid_request' | 'unknown';
  httpStatus: number;
  message: string;
  enableUrl?: string;
} {
  let apiMessage = '';
  let reason = '';
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
        details?: Array<{ reason?: string }>;
      };
    };
    apiMessage = parsed.error?.message || '';
    reason =
      parsed.error?.errors?.[0]?.reason ||
      parsed.error?.details?.[0]?.reason ||
      parsed.error?.status ||
      '';
  } catch {
    apiMessage = rawBody.slice(0, 240);
  }

  const combined = `${reason} ${apiMessage}`.toLowerCase();

  if (status === 401) {
    return {
      code: 'auth_expired',
      httpStatus: 401,
      message: 'Session Google expirée. Veuillez vous reconnecter.',
    };
  }

  if (
    status === 403 &&
    (combined.includes('accessnotconfigured') ||
      combined.includes('service_disabled') ||
      combined.includes('gmail api has not been used') ||
      combined.includes('it is disabled'))
  ) {
    return {
      code: 'api_disabled',
      httpStatus: 403,
      message:
        "L'API Gmail n'est pas encore activée sur votre projet Google Cloud. Activez-la en un clic puis réessayez.",
      enableUrl: `https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${encodeURIComponent(projectId)}`,
    };
  }

  if (
    status === 403 &&
    (combined.includes('insufficient') ||
      combined.includes('access_token_scope_insufficient') ||
      combined.includes('permission_denied'))
  ) {
    return {
      code: 'missing_scopes',
      httpStatus: 403,
      message:
        "Autorisations Gmail manquantes. Cliquez sur « Réautoriser Gmail » et cochez bien les cases d'envoi et de lecture Gmail sur l'écran Google.",
    };
  }

  if (status === 400) {
    return {
      code: 'invalid_request',
      httpStatus: 400,
      message: apiMessage
        ? `Refus Gmail (400) : ${apiMessage}`
        : 'Requête Gmail refusée : vérifiez le destinataire et l’adresse d’expédition.',
    };
  }

  return {
    code: 'unknown',
    httpStatus: status >= 400 && status < 600 ? status : 502,
    message: apiMessage
      ? `Erreur Gmail (${status}) : ${apiMessage}`
      : `Erreur Gmail (${status}). Veuillez réessayer.`,
  };
}

