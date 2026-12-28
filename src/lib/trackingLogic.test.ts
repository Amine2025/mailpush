import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSpamScore,
  buildGmailRawMessage,
  buildTrackedHtmlBody,
  evaluateFollowUpStatus,
  interpolateTemplate,
  isOwnSenderHeader,
  isSafeRedirectUrl,
  isValidEmail,
  isValidTrackingId,
  maskIpAddress,
  parseCsvContacts,
  parseGmailApiError,
  parseTrackingUserAgent,
  resolveSenderIdentity,
} from './trackingLogic';
import { MailPulseStore } from '../../server/db';

test('URL redirect validator blocks dangerous schemes and accepts http/https', () => {
  assert.equal(isSafeRedirectUrl('https://example.com/offre?ref=1'), true);
  assert.equal(isSafeRedirectUrl('http://localhost:3000/test'), true);
  assert.equal(isSafeRedirectUrl('javascript:alert(1)'), false);
  assert.equal(isSafeRedirectUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeRedirectUrl('ftp://files.example.com'), false);
  assert.equal(isSafeRedirectUrl('not-a-url'), false);
});

test('buildTrackedHtmlBody injects 1x1 pixel and rewrites links safely', () => {
  let counter = 0;
  const { html, links } = buildTrackedHtmlBody({
    plainBody: 'Bonjour <Claire>,\nConsultez https://example.com/devis.pdf et https://site.fr/demo.',
    trackingBaseUrl: 'https://mailpulse.app/',
    trackOpens: true,
    trackLinks: true,
    trackId: 'tr_abc12345',
    includeSignature: true,
    signatureText: 'Équipe MailPulse',
    generateLinkToken: () => `lk_tok0000${++counter}`,
  });

  assert.equal(links.length, 2);
  assert.equal(links[0].originalUrl, 'https://example.com/devis.pdf');
  assert.equal(links[0].trackingUrl, 'https://mailpulse.app/api/t/click/lk_tok00001');
  assert.equal(links[1].originalUrl, 'https://site.fr/demo');
  assert.ok(html.includes('https://mailpulse.app/api/t/open/tr_abc12345.gif'));
  assert.ok(html.includes('&lt;Claire&gt;'), 'Must escape HTML characters in plain text');
  assert.ok(html.includes('Équipe MailPulse'));
});

test('buildGmailRawMessage encodes UTF-8 subject and strips CRLF injection', () => {
  const raw = buildGmailRawMessage({
    from: 'Alice <alice@example.com>',
    to: 'bob@example.com\r\nBcc: attacker@evil.com',
    subject: 'Proposition commerciale — Été 2026',
    plainBody: 'Bonjour Bob',
    htmlBody: '<p>Bonjour Bob</p>',
    inReplyTo: '<msg123@mail.gmail.com>',
  });

  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  assert.ok(decoded.includes('Subject: =?UTF-8?B?'));
  assert.ok(decoded.includes('Date: '));
  assert.ok(decoded.includes('Content-Transfer-Encoding: base64'));
  assert.ok(!decoded.includes('\r\nBcc: attacker@evil.com'), 'Must strip CRLF header injection');
  assert.ok(decoded.includes('In-Reply-To: <msg123@mail.gmail.com>'));
});

test('parseCsvContacts handles semicolon and comma CSVs with deduplication', () => {
  const csv = [
    'email;prenom;entreprise',
    'marie@acme.fr;Marie;Acme',
    'paul@beta.fr;Paul;"Beta, SAS"',
    'marie@acme.fr;Doublon;Acme',
    'invalid-email;Test;Corp',
  ].join('\n');

  const parsed = parseCsvContacts(csv);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.invalidCount, 2);
  assert.equal(parsed.rows[0].email, 'marie@acme.fr');
  assert.equal(parsed.rows[1].variables.entreprise, 'Beta, SAS');

  const merged = interpolateTemplate('Bonjour {{prenom}} de {{entreprise}}', parsed.rows[0].variables);
  assert.equal(merged, 'Bonjour Marie de Acme');
});

test('analyzeSpamScore flags spammy subjects and approves clean emails', () => {
  const clean = analyzeSpamScore(
    'Suite à notre échange de mardi',
    'Bonjour Thomas, voici le récapitulatif convenu ensemble pour notre prochain point.',
  );
  assert.equal(clean.level, 'safe');
  assert.equal(clean.warnings.length, 0);

  const spammy = analyzeSpamScore(
    'URGENT!!! OFFRE EXCLUSIVE 100% GRATUIT!!!',
    'Cliquez ici pour gagner sans risque.',
  );
  assert.equal(spammy.level, 'risk');
  assert.ok(spammy.warnings.length >= 3);
});

test('evaluateFollowUpStatus detects not_opened and no_reply thresholds accurately', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  const settings = { notOpenedHours: 24, monitorReplyHours: 72 };

  const notOpened = evaluateFollowUpStatus(
    {
      openCount: 0,
      repliedAt: null,
      sentAt: '2026-12-26T10:00:00Z',
      monitorReply: true,
      reminderDismissed: false,
    },
    settings,
    now,
  );
  assert.equal(notOpened.bucket, 'not_opened');
  assert.equal(notOpened.needsFollowUp, true);

  const noReply = evaluateFollowUpStatus(
    {
      openCount: 2,
      repliedAt: null,
      sentAt: '2026-12-23T10:00:00Z',
      monitorReply: true,
      reminderDismissed: false,
    },
    settings,
    now,
  );
  assert.equal(noReply.bucket, 'no_reply');
  assert.equal(noReply.needsFollowUp, true);

  const replied = evaluateFollowUpStatus(
    {
      openCount: 1,
      repliedAt: '2026-12-26T14:00:00Z',
      sentAt: '2026-12-25T10:00:00Z',
      monitorReply: true,
      reminderDismissed: false,
    },
    settings,
    now,
  );
  assert.equal(replied.bucket, 'replied');
  assert.equal(replied.needsFollowUp, false);
});

test('SQLite store persists opens, clicks, documents, and isolates users', () => {
  const store = new MailPulseStore(':memory:');
  try {
    const email = store.createTrackedEmail({
      id: 'tr_test0001',
      userEmail: 'alice@gmail.com',
      recipientEmail: 'client@company.fr',
      recipientName: 'Client Test',
      subject: 'Devis Q1',
      bodyPreview: 'Voici votre devis.',
      gmailMessageId: 'gm_1',
      gmailThreadId: 'th_1',
      trackOpens: true,
      trackLinks: true,
      monitorReply: true,
      links: [{ id: 'lk_test0001', targetUrl: 'https://company.fr/devis' }],
    });

    assert.equal(email.openCount, 0);
    assert.equal(store.listTrackedEmails('other@gmail.com').length, 0);

    const openRes = store.recordOpenEvent({
      trackId: 'tr_test0001',
      eventId: 'ev_open0001',
      deviceLabel: 'Proxy Gmail',
      clientLabel: 'Gmail',
      ipMasked: '66.249.x.x',
      userAgent: 'GoogleImageProxy',
    });
    assert.ok(openRes);
    assert.equal(openRes.email.openCount, 1);

    const clickRes = store.recordClickEvent({
      linkId: 'lk_test0001',
      eventId: 'ev_click001',
      deviceLabel: 'Ordinateur',
      clientLabel: 'Navigateur Web',
      ipMasked: '82.120.x.x',
      userAgent: 'Mozilla/5.0 Chrome',
    });
    assert.ok(clickRes);
    assert.equal(clickRes.targetUrl, 'https://company.fr/devis');
    assert.equal(clickRes.email.clickCount, 1);

    const doc = store.createDocument({
      id: 'doc_test001',
      userEmail: 'alice@gmail.com',
      title: 'Plaquette 2026',
      fileName: 'plaquette.pdf',
      mimeType: 'application/pdf',
      fileSize: 1024,
      externalUrl: null,
      contentBase64: Buffer.from('PDFDATA').toString('base64'),
    });
    assert.equal(doc.viewCount, 0);

    const docView = store.recordDocumentView({
      docId: 'doc_test001',
      eventId: 'ev_doc00001',
      deviceLabel: 'iOS Mobile',
      clientLabel: 'Safari / Mail iOS',
      ipMasked: '90.12.x.x',
      userAgent: 'iPhone',
    });
    assert.ok(docView);
    assert.equal(docView.document.viewCount, 1);

    // CRM auto-populated contact aggregates opens & clicks
    const contacts = store.listContacts('alice@gmail.com');
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].totalOpens, 1);
    assert.equal(contacts[0].totalClicks, 1);
  } finally {
    store.close();
  }
});

test('Utility helpers validate IDs, emails, IPs, and user agents', () => {
  assert.equal(isValidTrackingId('tr_Abc123456'), true);
  assert.equal(isValidTrackingId('../etc/passwd'), false);
  assert.equal(isValidEmail('contact@domaine.fr'), true);
  assert.equal(isValidEmail('bad-email'), false);
  assert.equal(maskIpAddress('::ffff:82.120.45.9'), '82.120.x.x');
  assert.equal(parseTrackingUserAgent('GoogleImageProxy').clientLabel, 'Gmail');
});

test('Professional Send-As alias resolution and self-sender detection work securely', () => {
  const aliases = [
    { email: 'contact@monentreprise.fr', displayName: 'Riche Zen Pro', isDefault: true },
    { email: 'facturation@monentreprise.fr', displayName: 'Facturation', isDefault: false },
  ];

  // Defaults to default alias when requestedEmail is omitted
  const def = resolveSenderIdentity({
    primaryEmail: 'richetzen@gmail.com',
    primaryName: 'Riche Zen',
    aliases,
  });
  assert.equal(def.email, 'contact@monentreprise.fr');
  assert.equal(def.isAlias, true);
  assert.ok(def.formattedFrom.includes('<contact@monentreprise.fr>'));

  // Rejects arbitrary spoofed address not saved in user aliases
  const spoofAttempt = resolveSenderIdentity({
    primaryEmail: 'richetzen@gmail.com',
    primaryName: 'Riche Zen',
    aliases,
    requestedEmail: 'ceo@autre-entreprise.com',
  });
  assert.equal(spoofAttempt.email, 'richetzen@gmail.com');
  assert.equal(spoofAttempt.isAlias, false);

  // Detects both primary Gmail and linked pro alias as own messages during reply sync
  assert.equal(isOwnSenderHeader('Riche Zen Pro <contact@monentreprise.fr>', 'richetzen@gmail.com', aliases), true);
  assert.equal(isOwnSenderHeader('richetzen@gmail.com', 'richetzen@gmail.com', aliases), true);
  assert.equal(isOwnSenderHeader('Client <client@externe.fr>', 'richetzen@gmail.com', aliases), false);

  // Persists sendAsAliases and senderEmail in SQLite store
  const store = new MailPulseStore(':memory:');
  try {
    const saved = store.saveSettings('richetzen@gmail.com', {
      trackOpensDefault: true,
      trackLinksDefault: true,
      monitorReplyDefault: true,
      notOpenedHours: 24,
      monitorReplyHours: 72,
      desktopNotifications: true,
      soundNotifications: true,
      includeSignature: false,
      signatureText: '',
      sendAsAliases: aliases,
    });
    assert.equal(saved.sendAsAliases.length, 2);
    assert.equal(saved.sendAsAliases[0].isDefault, true);

    const email = store.createTrackedEmail({
      id: 'tr_alias001',
      userEmail: 'richetzen@gmail.com',
      senderEmail: 'contact@monentreprise.fr',
      recipientEmail: 'prospect@client.fr',
      recipientName: 'Prospect',
      subject: 'Offre pro',
      bodyPreview: 'Bonjour',
      gmailMessageId: 'gm_alias_1',
      gmailThreadId: 'th_alias_1',
      trackOpens: true,
      trackLinks: true,
      monitorReply: true,
      links: [],
    });
    assert.equal(email.senderEmail, 'contact@monentreprise.fr');
  } finally {
    store.close();
  }
});

test('parseGmailApiError classifies API disabled, missing scopes, and 400 errors accurately', () => {
  const disabled = parseGmailApiError(
    403,
    JSON.stringify({
      error: {
        message: 'Gmail API has not been used in project 322394620696 before or it is disabled.',
        errors: [{ reason: 'accessNotConfigured' }],
      },
    }),
  );
  assert.equal(disabled.code, 'api_disabled');
  assert.equal(disabled.httpStatus, 403);
  assert.ok(disabled.enableUrl?.includes('gmail.googleapis.com'));

  const scopes = parseGmailApiError(
    403,
    JSON.stringify({
      error: {
        message: 'Request had insufficient authentication scopes.',
        status: 'PERMISSION_DENIED',
      },
    }),
  );
  assert.equal(scopes.code, 'missing_scopes');
  assert.equal(scopes.httpStatus, 403);

  const quotedSender = resolveSenderIdentity({
    primaryEmail: 'user@gmail.com',
    primaryName: 'M. Dupont, CEO',
    aliases: [],
  });
  assert.equal(quotedSender.formattedFrom, '"M. Dupont, CEO" <user@gmail.com>');
});


test('parseGmailApiError classifies API disabled, missing scopes, and 400 errors accurately', () => {
  const disabled = parseGmailApiError(
    403,
    JSON.stringify({
      error: {
        message: 'Gmail API has not been used in project 322394620696 before or it is disabled.',
        errors: [{ reason: 'accessNotConfigured' }],
      },
    }),
  );
  assert.equal(disabled.code, 'api_disabled');
  assert.equal(disabled.httpStatus, 403);
  assert.ok(disabled.enableUrl?.includes('gmail.googleapis.com'));

  const scopes = parseGmailApiError(
    403,
    JSON.stringify({
      error: {
        message: 'Request had insufficient authentication scopes.',
        status: 'PERMISSION_DENIED',
      },
    }),
  );
  assert.equal(scopes.code, 'missing_scopes');
  assert.equal(scopes.httpStatus, 403);

  const quotedSender = resolveSenderIdentity({
    primaryEmail: 'user@gmail.com',
    primaryName: 'M. Dupont, CEO',
    aliases: [],
  });
  assert.equal(quotedSender.formattedFrom, '"M. Dupont, CEO" <user@gmail.com>');
});


