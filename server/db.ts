import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Campaign,
  CrmContact,
  DocumentPageMetric,
  EmailTemplate,
  Poll,
  PollOptionStat,
  ScheduledEmail,
  ScheduledEmailStatus,
  SendAsAlias,
  SignatureRequest,
  SignatureStatus,
  TrackedDocument,
  TrackedEmail,
  TrackedLink,
  TrackingEvent,
  TrackingEventType,
  UserSettings,
  VideoMessage,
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

export interface StoredVideoFull extends VideoMessage {
  filePath: string;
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
        group_id TEXT,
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

      CREATE TABLE IF NOT EXISTS scheduled_emails (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        sender_email TEXT NOT NULL DEFAULT '',
        recipients_json TEXT NOT NULL,
        recipient_name TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        track_opens INTEGER NOT NULL DEFAULT 1,
        track_links INTEGER NOT NULL DEFAULT 1,
        monitor_reply INTEGER NOT NULL DEFAULT 1,
        include_signature INTEGER NOT NULL DEFAULT 0,
        signature_text TEXT NOT NULL DEFAULT '',
        template_id TEXT,
        scheduled_for TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled',
        error_message TEXT,
        sent_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sched_user_time ON scheduled_emails(user_email, scheduled_for ASC);
      CREATE INDEX IF NOT EXISTS idx_sched_status_time ON scheduled_emails(status, scheduled_for ASC);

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

      CREATE TABLE IF NOT EXISTS document_page_metrics (
        document_id TEXT NOT NULL,
        page_number INTEGER NOT NULL,
        total_seconds INTEGER NOT NULL DEFAULT 0,
        view_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (document_id, page_number),
        FOREIGN KEY (document_id) REFERENCES tracked_documents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS polls (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        question TEXT NOT NULL,
        options_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_polls_user ON polls(user_email, created_at DESC);

      CREATE TABLE IF NOT EXISTS poll_votes (
        id TEXT PRIMARY KEY,
        poll_id TEXT NOT NULL,
        option_index INTEGER NOT NULL,
        voter_label TEXT NOT NULL DEFAULT '',
        ip_masked TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_poll_votes_poll ON poll_votes(poll_id);

      CREATE TABLE IF NOT EXISTS video_messages (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        cta_label TEXT NOT NULL DEFAULT '',
        cta_url TEXT NOT NULL DEFAULT '',
        view_count INTEGER NOT NULL DEFAULT 0,
        total_watch_sec INTEGER NOT NULL DEFAULT 0,
        max_percent_watched INTEGER NOT NULL DEFAULT 0,
        cta_clicks INTEGER NOT NULL DEFAULT 0,
        last_viewed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_videos_user ON video_messages(user_email, created_at DESC);

      CREATE TABLE IF NOT EXISTS signature_requests (
        id TEXT PRIMARY KEY,
        user_email TEXT NOT NULL,
        title TEXT NOT NULL,
        document_id TEXT,
        document_text TEXT NOT NULL DEFAULT '',
        signer_name TEXT NOT NULL,
        signer_email TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        signed_name TEXT,
        signature_data_url TEXT,
        signed_at TEXT,
        signer_ip_masked TEXT,
        signer_user_agent TEXT,
        document_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sig_user ON signature_requests(user_email, created_at DESC);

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
    this.ensureColumn('tracked_emails', 'group_id', 'TEXT');
    this.ensureColumn('user_settings', 'send_as_aliases_json', "TEXT NOT NULL DEFAULT '[]'");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_emails_group ON tracked_emails(group_id);');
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
    groupId?: string | null;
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
          gmail_message_id, gmail_thread_id, campaign_id, group_id,
          track_opens, track_links, monitor_reply, sent_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        input.groupId ?? null,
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

  listTrackedEmails(userEmail: string, limit = 300): TrackedEmail[] {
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

  // ---- SCHEDULED EMAILS ----
  createScheduledEmail(input: {
    id: string;
    userEmail: string;
    senderEmail: string;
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
  }): ScheduledEmail {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scheduled_emails (
          id, user_email, sender_email, recipients_json, recipient_name, subject, body,
          track_opens, track_links, monitor_reply, include_signature, signature_text,
          template_id, scheduled_for, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.senderEmail.toLowerCase(),
        JSON.stringify(input.recipients),
        input.recipientName,
        input.subject,
        input.body,
        input.trackOpens ? 1 : 0,
        input.trackLinks ? 1 : 0,
        input.monitorReply ? 1 : 0,
        input.includeSignature ? 1 : 0,
        input.signatureText,
        input.templateId,
        input.scheduledFor,
        now,
      );
    return this.getScheduledEmail(input.userEmail, input.id)!;
  }

  getScheduledEmail(userEmail: string, id: string): ScheduledEmail | null {
    const row = this.db
      .prepare('SELECT * FROM scheduled_emails WHERE id = ? AND user_email = ?')
      .get(id, userEmail) as Record<string, unknown> | undefined;
    return row ? this.mapScheduledRow(row) : null;
  }

  listScheduledEmails(userEmail: string): ScheduledEmail[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_emails
         WHERE user_email = ?
         ORDER BY CASE WHEN status IN ('scheduled','awaiting_auth','sending') THEN 0 ELSE 1 END, scheduled_for ASC
         LIMIT 100`,
      )
      .all(userEmail) as Record<string, unknown>[];
    return rows.map((r) => this.mapScheduledRow(r));
  }

  listDueScheduledEmails(nowIso: string): ScheduledEmail[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_emails
         WHERE status = 'scheduled' AND scheduled_for <= ?
         ORDER BY scheduled_for ASC
         LIMIT 20`,
      )
      .all(nowIso) as Record<string, unknown>[];
    return rows.map((r) => this.mapScheduledRow(r));
  }

  updateScheduledStatus(
    id: string,
    status: ScheduledEmailStatus,
    options?: { errorMessage?: string | null; sentAt?: string | null },
  ): void {
    this.db
      .prepare(
        `UPDATE scheduled_emails
         SET status = ?, error_message = ?, sent_at = COALESCE(?, sent_at)
         WHERE id = ?`,
      )
      .run(status, options?.errorMessage ?? null, options?.sentAt ?? null, id);
  }

  deleteScheduledEmail(userEmail: string, id: string): boolean {
    const res = this.db
      .prepare('DELETE FROM scheduled_emails WHERE id = ? AND user_email = ?')
      .run(id, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- TRACKING EVENTS (OPENS, CLICKS, REPLIES) ----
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
  listEvents(userEmail: string, limit = 150): TrackingEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM tracking_events WHERE user_email = ? ORDER BY created_at DESC LIMIT ?')
      .all(userEmail, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapEventRow(r));
  }

  insertEvent(input: {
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

  // ---- DOCUMENTS & PER-PAGE PDF METRICS ----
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
      totalReadSeconds: 0,
      lastViewedAt: null,
      createdAt: now,
      pageMetrics: [],
    };
  }

  getDocumentFullById(docId: string): StoredDocumentFull | null {
    const row = this.db
      .prepare('SELECT * FROM tracked_documents WHERE id = ?')
      .get(docId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const pageMetrics = this.getDocumentPageMetrics(docId);
    const totalReadSeconds = pageMetrics.reduce((acc, m) => acc + m.totalSeconds, 0);
    return {
      id: String(row.id),
      userEmail: String(row.user_email),
      title: String(row.title),
      fileName: row.file_name ? String(row.file_name) : null,
      mimeType: row.mime_type ? String(row.mime_type) : null,
      fileSize: Number(row.file_size),
      externalUrl: row.external_url ? String(row.external_url) : null,
      contentBase64: row.content_base64 ? String(row.content_base64) : null,
      viewCount: Number(row.view_count),
      totalReadSeconds,
      lastViewedAt: row.last_viewed_at ? String(row.last_viewed_at) : null,
      createdAt: String(row.created_at),
      pageMetrics,
    };
  }

  getDocumentPageMetrics(docId: string): DocumentPageMetric[] {
    const rows = this.db
      .prepare(
        `SELECT page_number, total_seconds, view_count
         FROM document_page_metrics
         WHERE document_id = ?
         ORDER BY page_number ASC`,
      )
      .all(docId) as Record<string, unknown>[];

    return rows.map((r) => ({
      pageNumber: Number(r.page_number),
      totalSeconds: Number(r.total_seconds),
      viewCount: Number(r.view_count),
    }));
  }

  recordDocumentPageHeartbeat(params: {
    docId: string;
    pageNumber: number;
    secondsDelta: number;
    isNewPageView?: boolean;
  }): TrackedDocument | null {
    const existing = this.db
      .prepare('SELECT id, user_email FROM tracked_documents WHERE id = ?')
      .get(params.docId) as { id: string; user_email: string } | undefined;
    if (!existing) return null;

    const page = Math.max(1, Math.min(500, Math.round(params.pageNumber)));
    const delta = Math.max(0, Math.min(300, Math.round(params.secondsDelta)));
    const viewInc = params.isNewPageView ? 1 : 0;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO document_page_metrics (document_id, page_number, total_seconds, view_count, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(document_id, page_number) DO UPDATE SET
           total_seconds = document_page_metrics.total_seconds + excluded.total_seconds,
           view_count = document_page_metrics.view_count + excluded.view_count,
           updated_at = excluded.updated_at`,
      )
      .run(params.docId, page, delta, viewInc, now);

    this.db
      .prepare('UPDATE tracked_documents SET last_viewed_at = ? WHERE id = ?')
      .run(now, params.docId);

    return this.listDocuments(existing.user_email).find((d) => d.id === params.docId) ?? null;
  }

  listDocuments(userEmail: string): TrackedDocument[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_email, title, file_name, mime_type, file_size, external_url, view_count, last_viewed_at, created_at
         FROM tracked_documents WHERE user_email = ? ORDER BY created_at DESC`,
      )
      .all(userEmail) as Record<string, unknown>[];

    const metricRows = this.db
      .prepare(
        `SELECT m.document_id, m.page_number, m.total_seconds, m.view_count
         FROM document_page_metrics m
         INNER JOIN tracked_documents d ON d.id = m.document_id
         WHERE d.user_email = ?
         ORDER BY m.page_number ASC`,
      )
      .all(userEmail) as Record<string, unknown>[];

    const metricsByDoc = new Map<string, DocumentPageMetric[]>();
    for (const mr of metricRows) {
      const id = String(mr.document_id);
      const list = metricsByDoc.get(id) ?? [];
      list.push({
        pageNumber: Number(mr.page_number),
        totalSeconds: Number(mr.total_seconds),
        viewCount: Number(mr.view_count),
      });
      metricsByDoc.set(id, list);
    }

    return rows.map((r) => {
      const id = String(r.id);
      const pageMetrics = metricsByDoc.get(id) ?? [];
      const totalReadSeconds = pageMetrics.reduce((acc, m) => acc + m.totalSeconds, 0);
      return {
        id,
        userEmail: String(r.user_email),
        title: String(r.title),
        fileName: r.file_name ? String(r.file_name) : null,
        mimeType: r.mime_type ? String(r.mime_type) : null,
        fileSize: Number(r.file_size),
        externalUrl: r.external_url ? String(r.external_url) : null,
        viewCount: Number(r.view_count),
        totalReadSeconds,
        lastViewedAt: r.last_viewed_at ? String(r.last_viewed_at) : null,
        createdAt: String(r.created_at),
        pageMetrics,
      };
    });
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

    const document = this.getDocumentFullById(params.docId)!;
    return { document, event };
  }

  deleteDocument(userEmail: string, docId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM tracked_documents WHERE id = ? AND user_email = ?')
      .run(docId, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- POLLS ----
  createPoll(input: {
    id: string;
    userEmail: string;
    question: string;
    options: string[];
  }): Poll {
    const now = new Date().toISOString();
    const cleanOptions = input.options.map((o) => o.trim().slice(0, 120)).filter(Boolean).slice(0, 6);
    this.db
      .prepare(
        `INSERT INTO polls (id, user_email, question, options_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.userEmail, input.question.trim().slice(0, 240), JSON.stringify(cleanOptions), now);

    return this.getPollById(input.id)!;
  }

  getPollById(pollId: string): Poll | null {
    const row = this.db
      .prepare('SELECT * FROM polls WHERE id = ?')
      .get(pollId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const voteRows = this.db
      .prepare('SELECT option_index, COUNT(*) AS cnt FROM poll_votes WHERE poll_id = ? GROUP BY option_index')
      .all(pollId) as Array<{ option_index: number; cnt: number }>;

    const counts = new Map<number, number>();
    let totalVotes = 0;
    for (const vr of voteRows) {
      counts.set(Number(vr.option_index), Number(vr.cnt));
      totalVotes += Number(vr.cnt);
    }

    let rawLabels: string[] = [];
    try {
      const parsed = JSON.parse(String(row.options_json ?? '[]'));
      if (Array.isArray(parsed)) rawLabels = parsed.map((x) => String(x));
    } catch {
      rawLabels = [];
    }

    const options: PollOptionStat[] = rawLabels.map((label, index) => {
      const votes = counts.get(index) ?? 0;
      return {
        index,
        label,
        votes,
        percent: totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0,
      };
    });

    return {
      id: String(row.id),
      userEmail: String(row.user_email),
      question: String(row.question),
      options,
      totalVotes,
      createdAt: String(row.created_at),
    };
  }

  listPolls(userEmail: string): Poll[] {
    const rows = this.db
      .prepare('SELECT id FROM polls WHERE user_email = ? ORDER BY created_at DESC')
      .all(userEmail) as Array<{ id: string }>;
    return rows.map((r) => this.getPollById(r.id)!).filter(Boolean);
  }

  recordPollVote(params: {
    pollId: string;
    voteId: string;
    eventId: string;
    optionIndex: number;
    voterLabel: string;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
  }): { poll: Poll; chosenLabel: string; event: TrackingEvent } | null {
    const existing = this.getPollById(params.pollId);
    if (!existing) return null;
    const chosen = existing.options[params.optionIndex];
    if (!chosen) return null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO poll_votes (id, poll_id, option_index, voter_label, ip_masked, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.voteId,
        params.pollId,
        params.optionIndex,
        params.voterLabel.slice(0, 120),
        params.ipMasked,
        now,
      );

    const event = this.insertEvent({
      id: params.eventId,
      userEmail: existing.userEmail,
      emailId: null,
      linkId: null,
      documentId: null,
      eventType: 'poll_vote',
      recipientEmail: params.voterLabel || 'Répondant sondage',
      subject: `${existing.question} → ${chosen.label}`,
      deviceLabel: params.deviceLabel,
      clientLabel: params.clientLabel,
      ipMasked: params.ipMasked,
      userAgent: params.userAgent,
      targetUrl: null,
      createdAt: now,
    });

    return {
      poll: this.getPollById(params.pollId)!,
      chosenLabel: chosen.label,
      event,
    };
  }

  deletePoll(userEmail: string, pollId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM polls WHERE id = ? AND user_email = ?')
      .run(pollId, userEmail);
    return Number(res.changes) > 0;
  }

  // ---- VIDEO MESSAGES ----
  createVideoMessage(input: {
    id: string;
    userEmail: string;
    title: string;
    description: string;
    filePath: string;
    mimeType: string;
    fileSize: number;
    durationSec: number;
    ctaLabel: string;
    ctaUrl: string;
  }): VideoMessage {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO video_messages (
          id, user_email, title, description, file_path, mime_type, file_size,
          duration_sec, cta_label, cta_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.title,
        input.description,
        input.filePath,
        input.mimeType,
        input.fileSize,
        input.durationSec,
        input.ctaLabel,
        input.ctaUrl,
        now,
      );

    return this.mapVideoRow(
      this.db.prepare('SELECT * FROM video_messages WHERE id = ?').get(input.id) as Record<
        string,
        unknown
      >,
    );
  }

  getVideoFullById(videoId: string): StoredVideoFull | null {
    const row = this.db
      .prepare('SELECT * FROM video_messages WHERE id = ?')
      .get(videoId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ...this.mapVideoRow(row),
      filePath: String(row.file_path),
    };
  }

  listVideoMessages(userEmail: string): VideoMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM video_messages WHERE user_email = ? ORDER BY created_at DESC')
      .all(userEmail) as Record<string, unknown>[];
    return rows.map((r) => this.mapVideoRow(r));
  }

  recordVideoProgress(params: {
    videoId: string;
    eventId?: string;
    isInitialPlay?: boolean;
    watchSecondsDelta?: number;
    percentWatched?: number;
    ctaClicked?: boolean;
    deviceLabel: string;
    clientLabel: string;
    ipMasked: string;
    userAgent: string;
  }): { video: VideoMessage; event: TrackingEvent | null } | null {
    const existing = this.getVideoFullById(params.videoId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const viewInc = params.isInitialPlay ? 1 : 0;
    const secInc = Math.max(0, Math.min(300, Math.round(params.watchSecondsDelta ?? 0)));
    const pct = Math.max(0, Math.min(100, Math.round(params.percentWatched ?? 0)));
    const ctaInc = params.ctaClicked ? 1 : 0;

    this.db
      .prepare(
        `UPDATE video_messages
         SET view_count = view_count + ?,
             total_watch_sec = total_watch_sec + ?,
             max_percent_watched = MAX(max_percent_watched, ?),
             cta_clicks = cta_clicks + ?,
             last_viewed_at = ?
         WHERE id = ?`,
      )
      .run(viewInc, secInc, pct, ctaInc, now, params.videoId);

    let event: TrackingEvent | null = null;
    if ((params.isInitialPlay || params.ctaClicked) && params.eventId) {
      event = this.insertEvent({
        id: params.eventId,
        userEmail: existing.userEmail,
        emailId: null,
        linkId: null,
        documentId: null,
        eventType: 'video_view',
        recipientEmail: params.ctaClicked ? 'Clic CTA vidéo' : 'Spectateur vidéo',
        subject: existing.title,
        deviceLabel: params.deviceLabel,
        clientLabel: params.clientLabel,
        ipMasked: params.ipMasked,
        userAgent: params.userAgent,
        targetUrl: params.ctaClicked ? existing.ctaUrl : null,
        createdAt: now,
      });
    }

    const updated = this.mapVideoRow(
      this.db.prepare('SELECT * FROM video_messages WHERE id = ?').get(params.videoId) as Record<
        string,
        unknown
      >,
    );
    return { video: updated, event };
  }

  deleteVideoMessage(userEmail: string, videoId: string): { deleted: boolean; filePath: string | null } {
    const row = this.db
      .prepare('SELECT file_path FROM video_messages WHERE id = ? AND user_email = ?')
      .get(videoId, userEmail) as { file_path: string } | undefined;
    if (!row) return { deleted: false, filePath: null };

    const res = this.db
      .prepare('DELETE FROM video_messages WHERE id = ? AND user_email = ?')
      .run(videoId, userEmail);
    return { deleted: Number(res.changes) > 0, filePath: row.file_path };
  }

  // ---- ESIGNATURE REQUESTS ----
  createSignatureRequest(input: {
    id: string;
    userEmail: string;
    title: string;
    documentId: string | null;
    documentText: string;
    signerName: string;
    signerEmail: string;
    documentHash: string;
  }): SignatureRequest {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO signature_requests (
          id, user_email, title, document_id, document_text, signer_name, signer_email,
          status, document_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        input.id,
        input.userEmail,
        input.title,
        input.documentId,
        input.documentText,
        input.signerName,
        input.signerEmail.toLowerCase(),
        input.documentHash,
        now,
      );

    return this.getSignatureRequestById(input.id)!;
  }

  getSignatureRequestById(reqId: string): SignatureRequest | null {
    const row = this.db
      .prepare('SELECT * FROM signature_requests WHERE id = ?')
      .get(reqId) as Record<string, unknown> | undefined;
    return row ? this.mapSignatureRow(row) : null;
  }

  listSignatureRequests(userEmail: string): SignatureRequest[] {
    const rows = this.db
      .prepare('SELECT * FROM signature_requests WHERE user_email = ? ORDER BY created_at DESC')
      .all(userEmail) as Record<string, unknown>[];
    return rows.map((r) => this.mapSignatureRow(r));
  }

  completeSignatureRequest(params: {
    reqId: string;
    eventId: string;
    signedName: string;
    signatureDataUrl: string;
    signerIpMasked: string;
    signerUserAgent: string;
    deviceLabel: string;
    clientLabel: string;
  }): { signature: SignatureRequest; event: TrackingEvent } | null {
    const existing = this.getSignatureRequestById(params.reqId);
    if (!existing || existing.status === 'signed') return null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE signature_requests
         SET status = 'signed',
             signed_name = ?,
             signature_data_url = ?,
             signed_at = ?,
             signer_ip_masked = ?,
             signer_user_agent = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(
        params.signedName.trim().slice(0, 140),
        params.signatureDataUrl,
        now,
        params.signerIpMasked,
        params.signerUserAgent.slice(0, 250),
        params.reqId,
      );

    const event = this.insertEvent({
      id: params.eventId,
      userEmail: existing.userEmail,
      emailId: null,
      linkId: null,
      documentId: existing.documentId,
      eventType: 'signature_signed',
      recipientEmail: existing.signerEmail,
      subject: `Document signé : ${existing.title}`,
      deviceLabel: params.deviceLabel,
      clientLabel: params.clientLabel,
      ipMasked: params.signerIpMasked,
      userAgent: params.signerUserAgent,
      targetUrl: null,
      createdAt: now,
    });

    return {
      signature: this.getSignatureRequestById(params.reqId)!,
      event,
    };
  }

  deleteSignatureRequest(userEmail: string, reqId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM signature_requests WHERE id = ? AND user_email = ?')
      .run(reqId, userEmail);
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
      groupId: r.group_id ? String(r.group_id) : null,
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

  private mapScheduledRow(r: Record<string, unknown>): ScheduledEmail {
    let recipients: string[] = [];
    try {
      const parsed = JSON.parse(String(r.recipients_json ?? '[]'));
      if (Array.isArray(parsed)) recipients = parsed.map((x) => String(x));
    } catch {
      recipients = [];
    }
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      senderEmail: String(r.sender_email || r.user_email),
      recipients,
      recipientName: String(r.recipient_name ?? ''),
      subject: String(r.subject),
      body: String(r.body),
      trackOpens: Boolean(r.track_opens),
      trackLinks: Boolean(r.track_links),
      monitorReply: Boolean(r.monitor_reply),
      includeSignature: Boolean(r.include_signature),
      signatureText: String(r.signature_text ?? ''),
      templateId: r.template_id ? String(r.template_id) : null,
      scheduledFor: String(r.scheduled_for),
      status: String(r.status) as ScheduledEmailStatus,
      errorMessage: r.error_message ? String(r.error_message) : null,
      sentAt: r.sent_at ? String(r.sent_at) : null,
      createdAt: String(r.created_at),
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

  private mapVideoRow(r: Record<string, unknown>): VideoMessage {
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      title: String(r.title),
      description: String(r.description ?? ''),
      mimeType: String(r.mime_type || 'video/webm'),
      fileSize: Number(r.file_size ?? 0),
      durationSec: Number(r.duration_sec ?? 0),
      ctaLabel: String(r.cta_label ?? ''),
      ctaUrl: String(r.cta_url ?? ''),
      viewCount: Number(r.view_count ?? 0),
      totalWatchSec: Number(r.total_watch_sec ?? 0),
      maxPercentWatched: Number(r.max_percent_watched ?? 0),
      ctaClicks: Number(r.cta_clicks ?? 0),
      lastViewedAt: r.last_viewed_at ? String(r.last_viewed_at) : null,
      createdAt: String(r.created_at),
    };
  }

  private mapSignatureRow(r: Record<string, unknown>): SignatureRequest {
    return {
      id: String(r.id),
      userEmail: String(r.user_email),
      title: String(r.title),
      documentId: r.document_id ? String(r.document_id) : null,
      documentText: String(r.document_text ?? ''),
      signerName: String(r.signer_name),
      signerEmail: String(r.signer_email),
      status: String(r.status) as SignatureStatus,
      signedName: r.signed_name ? String(r.signed_name) : null,
      signatureDataUrl: r.signature_data_url ? String(r.signature_data_url) : null,
      signedAt: r.signed_at ? String(r.signed_at) : null,
      signerIpMasked: r.signer_ip_masked ? String(r.signer_ip_masked) : null,
      signerUserAgent: r.signer_user_agent ? String(r.signer_user_agent) : null,
      documentHash: String(r.document_hash),
      createdAt: String(r.created_at),
    };
  }
}
