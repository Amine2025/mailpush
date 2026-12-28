import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Campaign,
  CrmContact,
  EmailTemplate,
  SendAsAlias,
  TrackedDocument,
  TrackedEmail,
  TrackedLink,
  TrackingEvent,
  TrackingEventType,
  UserSettings,
} from '../src/lib/types.ts';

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

export interface StoredDocumentFull extends TrackedDocument {
  contentBase64: string | null;
}

export class MailPulseStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tracked_emails (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        sender_email TEXT NOT NULL DEFAULT '',
        recipient_email TEXT NOT NULL,
        recipient_name TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL,
        body_preview TEXT NOT NULL DEFAULT '',
        gmail_message_id TEXT NOT NULL DEFAULT '',
        gmail_thread_id TEXT NOT NULL DEFAULT '',
        campaign_id TEXT,
        track_opens INTEGER NOT NULL DEFAULT 1,
        track_links INTEGER NOT NULL DEFAULT 1,
        monitor_reply INTEGER NOT NULL DEFAULT 1,
        open_count INTEGER NOT NULL DEFAULT 0,
        click_count INTEGER NOT NULL DEFAULT 0,
        first_opened_at TEXT,
        last_opened_at TEXT,
        replied_at TEXT,
        reminder_dismissed INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_emails_user_sent ON tracked_emails(user_email, sent_at DESC);
      CREATE INDEX IF NOT EXISTS idx_emails_campaign ON tracked_emails(campaign_id);

      CREATE TABLE IF NOT EXISTS tracked_links (
        id TEXT PRIMARY KEY,
        email_id TEXT NOT NULL,
        user_email TEXT NOT NULL,
        target_url TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        click_count INTEGER NOT NULL DEFAULT 0,
        last_clicked_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (email_id) REFERENCES tracked_emails(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_links_email ON tracked_links(email_id);

      CREATE TABLE IF NOT EXISTS tracking_events (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        email_id TEXT,
        link_id TEXT,
        document_id TEXT,
        event_type TEXT NOT NULL,
        recipient_email TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        device_label TEXT NOT NULL DEFAULT '',
        client_label TEXT NOT NULL DEFAULT '',
        ip_masked TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        target_url TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_user_created ON tracking_events(user_email, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_events_email ON tracking_events(email_id);

      CREATE TABLE IF NOT EXISTS email_templates (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Prospection',
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_templates_user ON email_templates(user_email, updated_at DESC);

      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        name TEXT NOT NULL,
        subject_template TEXT NOT NULL,
        body_template TEXT NOT NULL,
        total_recipients INTEGER NOT NULL DEFAULT 0,
        sent_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        track_opens INTEGER NOT NULL DEFAULT 1,
        track_links INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_campaigns_user ON campaigns(user_email, created_at DESC);

      CREATE TABLE IF NOT EXISTS tracked_documents (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        title TEXT NOT NULL,
        file_name TEXT,
        mime_type TEXT,
        file_size INTEGER NOT NULL DEFAULT 0,
        external_url TEXT,
        content_base64 TEXT,
        view_count INTEGER NOT NULL DEFAULT 0,
        last_viewed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_documents_user ON tracked_documents(user_email, created_at DESC);

      CREATE TABLE IF NOT EXISTS crm_contacts (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        email TEXT NOT NULL,
        full_name TEXT NOT NULL DEFAULT '',
        company TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_email, email)
      );

      CREATE INDEX IF NOT EXISTS idx_contacts_user ON crm_contacts(user_email, updated_at DESC);

      CREATE TABLE IF NOT EXISTS user_settings (
        user_email TEXT PRIMARY KEY,
        track_opens_default INTEGER NOT NULL DEFAULT 1,
        track_links_default INTEGER NOT NULL DEFAULT 1,
        monitor_reply_default INTEGER NOT NULL DEFAULT 1,
        not_opened_hours INTEGER NOT NULL DEFAULT 24,
        monitor_reply_hours INTEGER NOT NULL DEFAULT 72,
        desktop_notifications INTEGER NOT NULL DEFAULT 1,
        sound_notifications INTEGER NOT NULL DEFAULT 1,
        include_signature INTEGER NOT NULL DEFAULT 0,
        signature_text TEXT NOT NULL DEFAULT 'Envoyé avec suivi MailPulse',
        send_as_aliases_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );
    `);

    // Safe idempotent column migrations for existing databases
    this.ensureColumn('tracked_emails', 'sender_email', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('user_settings', 'send_as_aliases_json', "TEXT NOT NULL DEFAULT '[]'");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  // ---- SETTINGS ----
  getSettings(userEmail: string): UserSettings {
    const row = this.db
      .prepare('SELECT * FROM user_settings WHERE user_email = ?')
      .get(userEmail) as Record<string, unknown> | undefined;

    if (!row) {
      return { ...DEFAULT_SETTINGS, sendAsAliases: [] };
    }

    let sendAsAliases: SendAsAlias[] = [];
    try {
      const parsed = JSON.parse(String(row.send_as_aliases_json ?? '[]'));
      if (Array.isArray(parsed)) {
        sendAsAliases = parsed
          .filter((item) => item && typeof item.email === 'string' && item.email.includes('@'))
          .slice(0, 10)
          .map((item) => ({
            email: String(item.email).trim().toLowerCase(),
            displayName: String(item.displayName ?? '').trim().slice(0, 120),
            isDefault: Boolean(item.isDefault),
          }));
      }
    } catch {
      sendAsAliases = [];
    }

    return {
      trackOpensDefault: Boolean(row.track_opens_default),
      trackLinksDefault: Boolean(row.track_links_default),
      monitorReplyDefault: Boolean(row.monitor_reply_default),
      notOpenedHours: Number(row.not_opened_hours),
      monitorReplyHours: Number(row.monitor_reply_hours),
      desktopNotifications: Boolean(row.desktop_notifications),
      soundNotifications: Boolean(row.sound_notifications),
      includeSignature: Boolean(row.include_signature),
      signatureText: String(row.signature_text ?? ''),
      sendAsAliases,
    };
  }

  saveSettings(userEmail: string, settings: UserSettings): UserSettings {
    const now = new Date().toISOString();
    const clampedNotOpened = Math.max(1, Math.min(720, Math.round(settings.notOpenedHours || 24)));
    const clampedReply = Math.max(1, Math.min(720, Math.round(settings.monitorReplyHours || 72)));
    const sig = (settings.signatureText || '').slice(0, 500);

    const seen = new Set<string>();
    const cleanAliases: SendAsAlias[] = [];
    let hasDefault = false;
    for (const raw of settings.sendAsAliases ?? []) {
      const email = String(raw?.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
      seen.add(email);
      const isDefault = Boolean(raw?.isDefault) && !hasDefault;
      if (isDefault) hasDefault = true;
      cleanAliases.push({
        email,
        displayName: String(raw?.displayName || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120),
        isDefault,
      });
      if (cleanAliases.length >= 10) break;
    }

    this.db
      .prepare(
        `INSERT INTO user_settings (
          user_email, track_opens_default, track_links_default, monitor_reply_default,
          not_opened_hours, monitor_reply_hours, desktop_notifications, sound_notifications,
          include_signature, signature_text, send_as_aliases_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_email) DO UPDATE SET
          track_opens_default = excluded.track_opens_default,
          track_links_default = excluded.track_links_default,
          monitor_reply_default = excluded.monitor_reply_default,
          not_opened_hours = excluded.not_opened_hours,
          monitor_reply_hours = excluded.monitor_reply_hours,
          desktop_notifications = excluded.desktop_notifications,
          sound_notifications = excluded.sound_notifications,
          include_signature = excluded.include_signature,
          signature_text = excluded.signature_text,
          send_as_aliases_json = excluded.send_as_aliases_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        userEmail,
        settings.trackOpensDefault ? 1 : 0,
        settings.trackLinksDefault ? 1 : 0,
        settings.monitorReplyDefault ? 1 : 0,
        clampedNotOpened,
        clampedReply,
        settings.desktopNotifications ? 1 : 0,
        settings.soundNotifications ? 1 : 0,
        settings.includeSignature ? 1 : 0,
        sig,
        JSON.stringify(cleanAliases),
        now,
      );

    return this.getSettings(userEmail);
  }

  // ---- EMAILS & LINKS ----
  createTrackedEmail(input: {
    id: string;
    userEmail: string;
    senderEmail?: string;
    recipientEmail: string;
    recipientName: string;
    subject: string;
    bodyPreview: string;
    gmailMessageId: string;
    gmailThreadId: string;
    campaignId?: string | null;
    trackOpens: boolean;
    trackLinks: boolean;
    monitorReply: boolean;
    links: Array<{ id: string; targetUrl: string; label?: string }>;
    sentAt?: string;
  }): TrackedEmail {
    const sentAt = input.sentAt ?? new Date().toISOString();
    const senderEmail = (input.senderEmail || input.userEmail).toLowerCase();
    this.db
      .prepare(
        `INSERT INTO tracked_emails (
          id, user_email, sender_email, recipient_email, recipient_name, subject, body_preview,
          gmail_message_id, gmail_thread_id, campaign_id,
          track_opens, track_links, monitor_reply, sent_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        senderEmail,
        input.recipientEmail.toLowerCase(),
        input.recipientName,
        input.subject,
        input.bodyPreview.slice(0, 280),
        input.gmailMessageId,
        input.gmailThreadId,
        input.campaignId ?? null,
        input.trackOpens ? 1 : 0,
        input.trackLinks ? 1 : 0,
        input.monitorReply ? 1 : 0,
        sentAt,
      );

    const insertLink = this.db.prepare(
      `INSERT INTO tracked_links (id, email_id, user_email, target_url, label, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const link of input.links) {
      insertLink.run(
        link.id,
        input.id,
        input.userEmail,
        link.targetUrl,
        link.label ?? link.targetUrl,
        sentAt,
      );
    }

    // Automatically upsert contact into CRM
    this.upsertContactFromSend(input.userEmail, input.recipientEmail.toLowerCase(), input.recipientName);

    return this.getTrackedEmailById(input.userEmail, input.id)!;
  }

  getTrackedEmailById(userEmail: string, emailId: string): TrackedEmail | null {
    const row = this.db
      .prepare('SELECT * FROM tracked_emails WHERE id = ? AND user_email = ?')
      .get(emailId, userEmail) as Record<string, unknown> | undefined;

    if (!row) return null;
    const links = this.getLinksForEmail(emailId);
    return this.mapEmailRow(row, links);
  }

  listTrackedEmails(userEmail: string, limit = 200): TrackedEmail[] {
    const rows = this.db
      .prepare('SELECT * FROM tracked_emails WHERE user_email = ? ORDER BY sent_at DESC LIMIT ?')
      .all(userEmail, limit) as Record<string, unknown>[];

    const linkRows = this.db
      .prepare('SELECT * FROM tracked_links WHERE user_email = ? ORDER BY created_at ASC')
      .all(userEmail) as Record<string, unknown>[];

    const linksByEmail = new Map<string, TrackedLink[]>();
    for (const lr of linkRows) {
      const link = this.mapLinkRow(lr);
      const list = linksByEmail.get(link.emailId) ?? [];
      list.push(link);
      linksByEmail.set(link.emailId, list);
    }

    return rows.map((r) => this.mapEmailRow(r, linksByEmail.get(String(r.id)) ?? []));
  }

  listUnrepliedMonitoredEmails(userEmail: string): TrackedEmail[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tracked_emails
         WHERE user_email = ? AND monitor_reply = 1 AND replied_at IS NULL AND gmail_thread_id != ''
         ORDER BY sent_at DESC LIMIT 40`,
      )
      .all(userEmail) as Record<string, unknown>[];
    return rows.map((r) => this.mapEmailRow(r, []));
  }

  dismissReminder(userEmail: string, emailId: string): boolean {
    const res = this.db
      .prepare('UPDATE tracked_emails SET reminder_dismissed = 1 WHERE id = ? AND user_email = ?')
      .run(emailId, userEmail);
    return Number(res.changes) > 0;
  }

  deleteTrackedEmail(userEmail: string, emailId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM tracked_emails WHERE id = ? AND user_email = ?')
      .run(emailId, userEmail);
    return Number(res.changes) > 0;
  }

  recordOpenEvent(params: {
    trackId: string;
    eventId: string;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
  }): { email: TrackedEmail; event: TrackingEvent } | null {
    const row = this.db
      .prepare('SELECT * FROM tracked_emails WHERE id = ?')
      .get(params.trackId) as Record<string, unknown> | undefined;

    if (!row) return null;

    const now = new Date().toISOString();
    const firstOpened = row.first_opened_at ? String(row.first_opened_at) : now;

    this.db
      .prepare(
        `UPDATE tracked_emails
         SET open_count = open_count + 1,
             first_opened_at = ?,
             last_opened_at = ?
         WHERE id = ?`,
      )
      .run(firstOpened, now, params.trackId);

    const event = this.insertEvent({
      id: params.eventId,
      userEmail: String(row.user_email),
      emailId: params.trackId,
      linkId: null,
      documentId: null,
      eventType: 'open',
      recipientEmail: String(row.recipient_email),
      subject: String(row.subject),
      deviceLabel: params.deviceLabel,
      clientLabel: params.clientLabel,
      ipMasked: params.ipMasked,
      userAgent: params.userAgent,
      targetUrl: null,
      createdAt: now,
    });

    const updated = this.getTrackedEmailById(String(row.user_email), params.trackId)!;
    return { email: updated, event };
  }

  recordClickEvent(params: {
    linkId: string;
    eventId: string;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
  }): { targetUrl: string; email: TrackedEmail; event: TrackingEvent } | null {
    const linkRow = this.db
      .prepare('SELECT * FROM tracked_links WHERE id = ?')
      .get(params.linkId) as Record<string, unknown> | undefined;

    if (!linkRow) return null;

    const emailId = String(linkRow.email_id);
    const emailRow = this.db
      .prepare('SELECT * FROM tracked_emails WHERE id = ?')
      .get(emailId) as Record<string, unknown> | undefined;

    if (!emailRow) return null;

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE tracked_links SET click_count = click_count + 1, last_clicked_at = ? WHERE id = ?')
      .run(now, params.linkId);

    this.db
      .prepare('UPDATE tracked_emails SET click_count = click_count + 1 WHERE id = ?')
      .run(emailId);

    const targetUrl = String(linkRow.target_url);
    const event = this.insertEvent({
      id: params.eventId,
      userEmail: String(emailRow.user_email),
      emailId,
      linkId: params.linkId,
      documentId: null,
      eventType: 'click',
      recipientEmail: String(emailRow.recipient_email),
      subject: String(emailRow.subject),
      deviceLabel: params.deviceLabel,
      clientLabel: params.clientLabel,
      ipMasked: params.ipMasked,
      userAgent: params.userAgent,
      targetUrl,
      createdAt: now,
    });

    const updated = this.getTrackedEmailById(String(emailRow.user_email), emailId)!;
    return { targetUrl, email: updated, event };
  }

  markEmailReplied(params: {
    userEmail: string;
    emailId: string;
    eventId: string;
    repliedAt: string;
  }): { email: TrackedEmail; event: TrackingEvent } | null {
    const existing = this.getTrackedEmailById(params.userEmail, params.emailId);
    if (!existing || existing.repliedAt) return null;

    this.db
      .prepare('UPDATE tracked_emails SET replied_at = ? WHERE id = ? AND user_email = ?')
      .run(params.repliedAt, params.emailId, params.userEmail);

    const event = this.insertEvent({
      id: params.eventId,
      userEmail: params.userEmail,
      emailId: params.emailId,
      linkId: null,
      documentId: null,
      eventType: 'reply',
      recipientEmail: existing.recipientEmail,
      subject: existing.subject,
      deviceLabel: 'Gmail',
      clientLabel: 'Fil Gmail',
      ipMasked: 'Gmail API',
      userAgent: '',
      targetUrl: null,
      createdAt: params.repliedAt,
    });

    const updated = this.getTrackedEmailById(params.userEmail, params.emailId)!;
    return { email: updated, event };
  }

  // ---- EVENTS ----
  listEvents(userEmail: string, limit = 100): TrackingEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM tracking_events WHERE user_email = ? ORDER BY created_at DESC LIMIT ?')
      .all(userEmail, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapEventRow(r));
  }

  private insertEvent(input: {
    id: string;
    userEmail: string;
    emailId: string | null;
    linkId: string | null;
    documentId: string | null;
    eventType: TrackingEventType;
    recipientEmail: string;
    subject: string;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
    targetUrl: string | null;
    createdAt: string;
  }): TrackingEvent {
    this.db
      .prepare(
        `INSERT INTO tracking_events (
          id, user_email, email_id, link_id, document_id, event_type,
          recipient_email, subject, device_label, client_label,
          ip_masked, user_agent, target_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.emailId,
        input.linkId,
        input.documentId,
        input.eventType,
        input.recipientEmail,
        input.subject,
        input.deviceLabel,
        input.clientLabel,
        input.ipMasked,
        input.userAgent.slice(0, 250),
        input.targetUrl,
        input.createdAt,
      );

    return {
      id: input.id,
      userEmail: input.userEmail,
      emailId: input.emailId,
      linkId: input.linkId,
      documentId: input.documentId,
      eventType: input.eventType,
      recipientEmail: input.recipientEmail,
      subject: input.subject,
      deviceLabel: input.deviceLabel,
      clientLabel: input.clientLabel,
      ipMasked: input.ipMasked,
      targetUrl: input.targetUrl,
      createdAt: input.createdAt,
    };
  }

  // ---- TEMPLATES ----
  listTemplates(userEmail: string): EmailTemplate[] {
    const rows = this.db
      .prepare('SELECT * FROM email_templates WHERE user_email = ? ORDER BY updated_at DESC')
      .all(userEmail) as Record<string, unknown>[];
    return rows.map((r) => this.mapTemplateRow(r));
  }

  createTemplate(input: {
    id: string;
    userEmail: string;
    name: string;
    category: string;
    subject: string;
    body: string;
  }): EmailTemplate {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO email_templates (id, user_email, name, category, subject, body, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.userEmail, input.name, input.category, input.subject, input.body, now, now);

    return {
      id: input.id,
      userEmail: input.userEmail,
      name: input.name,
      category: input.category,
      subject: input.subject,
      body: input.body,
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  updateTemplate(input: {
    id: string;
    userEmail: string;
    name: string;
    category: string;
    subject: string;
    body: string;
  }): EmailTemplate | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE email_templates
         SET name = ?, category = ?, subject = ?, body = ?, updated_at = ?
         WHERE id = ? AND user_email = ?`,
      )
      .run(input.name, input.category, input.subject, input.body, now, input.id, input.userEmail);

    if (Number(res.changes) === 0) return null;
    const row = this.db
      .prepare('SELECT * FROM email_templates WHERE id = ? AND user_email = ?')
      .get(input.id, input.userEmail) as Record<string, unknown>;
    return this.mapTemplateRow(row);
  }

  incrementTemplateUsage(userEmail: string, templateId: string): void {
    this.db
      .prepare('UPDATE email_templates SET usage_count = usage_count + 1 WHERE id = ? AND user_email = ?')
      .run(templateId, userEmail);
  }

  deleteTemplate(userEmail: string, templateId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM email_templates WHERE id = ? AND user_email = ?')
      .run(templateId, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- CAMPAIGNS ----
  createCampaign(input: {
    id: string;
    userEmail: string;
    name: string;
    subjectTemplate: string;
    bodyTemplate: string;
    totalRecipients: number;
    sentCount: number;
    failedCount: number;
    trackOpens: boolean;
    trackLinks: boolean;
  }): Campaign {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO campaigns (
          id, user_email, name, subject_template, body_template,
          total_recipients, sent_count, failed_count, track_opens, track_links, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.name,
        input.subjectTemplate,
        input.bodyTemplate,
        input.totalRecipients,
        input.sentCount,
        input.failedCount,
        input.trackOpens ? 1 : 0,
        input.trackLinks ? 1 : 0,
        now,
      );

    return this.listCampaigns(input.userEmail).find((c) => c.id === input.id)!;
  }

  listCampaigns(userEmail: string): Campaign[] {
    const rows = this.db
      .prepare(
        `SELECT c.*,
          COALESCE(SUM(CASE WHEN e.open_count > 0 THEN 1 ELSE 0 END), 0) AS opened_emails,
          COALESCE(SUM(CASE WHEN e.click_count > 0 THEN 1 ELSE 0 END), 0) AS clicked_emails,
          COALESCE(SUM(CASE WHEN e.replied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS replied_emails
         FROM campaigns c
         LEFT JOIN tracked_emails e ON e.campaign_id = c.id
         WHERE c.user_email = ?
         GROUP BY c.id
         ORDER BY c.created_at DESC`,
      )
      .all(userEmail) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      userEmail: String(r.user_email),
      name: String(r.name),
      subjectTemplate: String(r.subject_template),
      bodyTemplate: String(r.body_template),
      totalRecipients: Number(r.total_recipients),
      sentCount: Number(r.sent_count),
      failedCount: Number(r.failed_count),
      openCount: Number(r.opened_emails ?? 0),
      clickCount: Number(r.clicked_emails ?? 0),
      replyCount: Number(r.replied_emails ?? 0),
      trackOpens: Boolean(r.track_opens),
      trackLinks: Boolean(r.track_links),
      createdAt: String(r.created_at),
    }));
  }

  // ---- DOCUMENTS ----
  createDocument(input: {
    id: string;
    userEmail: string;
    title: string;
    fileName: string | null;
    mimeType: string | null;
    fileSize: number;
    externalUrl: string | null;
    contentBase64: string | null;
  }): TrackedDocument {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tracked_documents (
          id, user_email, title, file_name, mime_type, file_size,
          external_url, content_base64, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.title,
        input.fileName,
        input.mimeType,
        input.fileSize,
        input.externalUrl,
        input.contentBase64,
        now,
      );

    return {
      id: input.id,
      userEmail: input.userEmail,
      title: input.title,
      fileName: input.fileName,
      mimeType: input.mimeType,
      fileSize: input.fileSize,
      externalUrl: input.externalUrl,
      viewCount: 0,
      lastViewedAt: null,
      createdAt: now,
    };
  }

  listDocuments(userEmail: string): TrackedDocument[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_email, title, file_name, mime_type, file_size, external_url, view_count, last_viewed_at, created_at
         FROM tracked_documents WHERE user_email = ? ORDER BY created_at DESC`,
      )
      .all(userEmail) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      userEmail: String(r.user_email),
      title: String(r.title),
      fileName: r.file_name ? String(r.file_name) : null,
      mimeType: r.mime_type ? String(r.mime_type) : null,
      fileSize: Number(r.file_size),
      externalUrl: r.external_url ? String(r.external_url) : null,
      viewCount: Number(r.view_count),
      lastViewedAt: r.last_viewed_at ? String(r.last_viewed_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  recordDocumentView(params: {
    docId: string;
    eventId: string;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
  }): { document: StoredDocumentFull; event: TrackingEvent } | null {
    const row = this.db
      .prepare('SELECT * FROM tracked_documents WHERE id = ?')
      .get(params.docId) as Record<string, unknown> | undefined;

    if (!row) return null;

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE tracked_documents SET view_count = view_count + 1, last_viewed_at = ? WHERE id = ?')
      .run(now, params.docId);

    const event = this.insertEvent({
      id: params.eventId,
      userEmail: String(row.user_email),
      emailId: null,
      linkId: null,
      documentId: params.docId,
      eventType: 'doc_view',
      recipientEmail: 'Lecteur du document',
      subject: String(row.title),
      deviceLabel: params.deviceLabel,
      clientLabel: params.clientLabel,
      ipMasked: params.ipMasked,
      userAgent: params.userAgent,
      targetUrl: row.external_url ? String(row.external_url) : null,
      createdAt: now,
    });

    const document: StoredDocumentFull = {
      id: String(row.id),
      userEmail: String(row.user_email),
      title: String(row.title),
      fileName: row.file_name ? String(row.file_name) : null,
      mimeType: row.mime_type ? String(row.mime_type) : null,
      fileSize: Number(row.file_size),
      externalUrl: row.external_url ? String(row.external_url) : null,
      contentBase64: row.content_base64 ? String(row.content_base64) : null,
      viewCount: Number(row.view_count) + 1,
      lastViewedAt: now,
      createdAt: String(row.created_at),
    };

    return { document, event };
  }

  deleteDocument(userEmail: string, docId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM tracked_documents WHERE id = ? AND user_email = ?')
      .run(docId, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- CONTACTS CRM ----
  private upsertContactFromSend(userEmail: string, recipientEmail: string, recipientName: string): void {
    const now = new Date().toISOString();
    const id = `ct_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
    this.db
      .prepare(
        `INSERT INTO crm_contacts (id, user_email, email, full_name, company, notes, tags_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', '', '[]', ?, ?)
         ON CONFLICT(user_email, email) DO UPDATE SET
           full_name = CASE WHEN crm_contacts.full_name = '' AND excluded.full_name != '' THEN excluded.full_name ELSE crm_contacts.full_name END,
           updated_at = excluded.updated_at`,
      )
      .run(id, userEmail, recipientEmail, recipientName, now, now);
  }

  upsertContact(input: {
    id: string;
    userEmail: string;
    email: string;
    fullName: string;
    company: string;
    notes: string;
    tags: string[];
  }): CrmContact {
    const now = new Date().toISOString();
    const normalizedEmail = input.email.trim().toLowerCase();
    this.db
      .prepare(
        `INSERT INTO crm_contacts (id, user_email, email, full_name, company, notes, tags_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_email, email) DO UPDATE SET
           full_name = excluded.full_name,
           company = excluded.company,
           notes = excluded.notes,
           tags_json = excluded.tags_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.userEmail,
        normalizedEmail,
        input.fullName.trim(),
        input.company.trim(),
        input.notes.trim(),
        JSON.stringify(input.tags.slice(0, 10)),
        now,
        now,
      );

    return this.listContacts(input.userEmail).find((c) => c.email === normalizedEmail)!;
  }

  listContacts(userEmail: string): CrmContact[] {
    const rows = this.db
      .prepare(
        `SELECT c.*,
          COUNT(e.id) AS emails_sent,
          COALESCE(SUM(CASE WHEN e.open_count > 0 THEN 1 ELSE 0 END), 0) AS emails_opened,
          COALESCE(SUM(e.open_count), 0) AS total_opens,
          COALESCE(SUM(e.click_count), 0) AS total_clicks,
          COALESCE(SUM(CASE WHEN e.replied_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS replies_count,
          MAX(COALESCE(e.last_opened_at, e.replied_at, e.sent_at)) AS last_activity_at
         FROM crm_contacts c
         LEFT JOIN tracked_emails e ON e.user_email = c.user_email AND LOWER(e.recipient_email) = LOWER(c.email)
         WHERE c.user_email = ?
         GROUP BY c.id
         ORDER BY COALESCE(last_activity_at, c.updated_at) DESC`,
      )
      .all(userEmail) as Record<string, unknown>[];

    return rows.map((r) => {
      let tags: string[] = [];
      try {
        const parsed = JSON.parse(String(r.tags_json ?? '[]'));
        if (Array.isArray(parsed)) {
          tags = parsed.map((t) => String(t)).slice(0, 10);
        }
      } catch {
        tags = [];
      }
      return {
        id: String(r.id),
        userEmail: String(r.user_email),
        email: String(r.email),
        fullName: String(r.full_name ?? ''),
        company: String(r.company ?? ''),
        notes: String(r.notes ?? ''),
        tags,
        emailsSent: Number(r.emails_sent ?? 0),
        emailsOpened: Number(r.emails_opened ?? 0),
        totalOpens: Number(r.total_opens ?? 0),
        totalClicks: Number(r.total_clicks ?? 0),
        repliesCount: Number(r.replies_count ?? 0),
        lastActivityAt: r.last_activity_at ? String(r.last_activity_at) : null,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      };
    });
  }

  deleteContact(userEmail: string, contactId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM crm_contacts WHERE id = ? AND user_email = ?')
      .run(contactId, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- MAPPERS ----
  private getLinksForEmail(emailId: string): TrackedLink[] {
    const rows = this.db
      .prepare('SELECT * FROM tracked_links WHERE email_id = ? ORDER BY created_at ASC')
      .all(emailId) as Record<string, unknown>[];
    return rows.map((r) => this.mapLinkRow(r));
  }

  private mapLinkRow(r: Record<string, unknown>): TrackedLink {
    return {
      id: String(r.id),
      emailId: String(r.email_id),
      targetUrl: String(r.target_url),
      label: String(r.label ?? ''),
      clickCount: Number(r.click_count),
      lastClickedAt: r.last_clicked_at ? String(r.last_clicked_at) : null,
      createdAt: String(r.created_at),
    };
  }

  private mapEmailRow(r: Record<string, unknown>, links: TrackedLink[]): TrackedEmail {
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      senderEmail: String(r.sender_email || r.user_email),
      recipientEmail: String(r.recipient_email),
      recipientName: String(r.recipient_name ?? ''),
      subject: String(r.subject),
      bodyPreview: String(r.body_preview ?? ''),
      gmailMessageId: String(r.gmail_message_id ?? ''),
      gmailThreadId: String(r.gmail_thread_id ?? ''),
      campaignId: r.campaign_id ? String(r.campaign_id) : null,
      trackOpens: Boolean(r.track_opens),
      trackLinks: Boolean(r.track_links),
      monitorReply: Boolean(r.monitor_reply),
      openCount: Number(r.open_count),
      clickCount: Number(r.click_count),
      firstOpenedAt: r.first_opened_at ? String(r.first_opened_at) : null,
      lastOpenedAt: r.last_opened_at ? String(r.last_opened_at) : null,
      repliedAt: r.replied_at ? String(r.replied_at) : null,
      reminderDismissed: Boolean(r.reminder_dismissed),
      sentAt: String(r.sent_at),
      links,
    };
  }

  private mapEventRow(r: Record<string, unknown>): TrackingEvent {
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      emailId: r.email_id ? String(r.email_id) : null,
      linkId: r.link_id ? String(r.link_id) : null,
      documentId: r.document_id ? String(r.document_id) : null,
      eventType: String(r.event_type) as TrackingEventType,
      recipientEmail: String(r.recipient_email ?? ''),
      subject: String(r.subject ?? ''),
      deviceLabel: String(r.device_label ?? ''),
      clientLabel: String(r.client_label ?? ''),
      ipMasked: String(r.ip_masked ?? ''),
      targetUrl: r.target_url ? String(r.target_url) : null,
      createdAt: String(r.created_at),
    };
  }

  private mapTemplateRow(r: Record<string, unknown>): EmailTemplate {
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      name: String(r.name),
      category: String(r.category ?? 'Prospection'),
      subject: String(r.subject),
      body: String(r.body),
      usageCount: Number(r.usage_count ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}
