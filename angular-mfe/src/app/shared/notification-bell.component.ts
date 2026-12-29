import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';

interface NotifItem {
  id: string;
  event_type: string;
  title: string;
  body: string;
  action_url: string | null;
  is_read: boolean;
  created_at: string;
}

interface NotifPrefs {
  in_app_enabled: boolean;
  email_enabled: boolean;
  push_enabled: boolean;
  challenge_alerts: boolean;
  submission_alerts: boolean;
  match_alerts: boolean;
  interview_alerts: boolean;
}

@Component({
  selector: 'js-notification-bell',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="notif-wrap">
      <button
        type="button"
        class="notif-bell-btn"
        aria-label="Notifications"
        (click)="toggleDrawer()"
      >
        <span aria-hidden="true">&#128276;</span>
        <span class="notif-label">Alerts</span>
        @if (unreadCount() > 0) {
          <span class="notif-badge">{{ unreadCount() > 99 ? '99+' : unreadCount() }}</span>
        }
      </button>

      @if (open()) {
        <div class="notif-backdrop" (click)="open.set(false)"></div>
        <aside class="notif-drawer" role="dialog" aria-label="Notifications">
          <div class="notif-head">
            <div>
              <h3>Notifications</h3>
              <span class="muted">{{ unreadCount() }} unread</span>
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <button type="button" class="btn btn-sm" (click)="showPrefs.set(!showPrefs())">
                {{ showPrefs() ? 'Inbox' : 'Settings' }}
              </button>
              <button type="button" class="btn btn-sm" (click)="markAllRead()">Mark all read</button>
              <button type="button" class="btn btn-sm" (click)="open.set(false)" aria-label="Close">&times;</button>
            </div>
          </div>

          @if (showPrefs()) {
            <div class="notif-prefs">
              <h4>Notification Preferences</h4>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().in_app_enabled" (change)="togglePref('in_app_enabled', $event)" />
                <span>In-app notifications</span>
              </label>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().email_enabled" (change)="togglePref('email_enabled', $event)" />
                <span>Email alerts</span>
              </label>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().challenge_alerts" (change)="togglePref('challenge_alerts', $event)" />
                <span>CAPTCHA / login pause alerts</span>
              </label>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().submission_alerts" (change)="togglePref('submission_alerts', $event)" />
                <span>Application queue &amp; submission updates</span>
              </label>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().match_alerts" (change)="togglePref('match_alerts', $event)" />
                <span>Mutual matches &amp; chat messages</span>
              </label>
              <label class="pref-row">
                <input type="checkbox" [checked]="prefs().interview_alerts" (change)="togglePref('interview_alerts', $event)" />
                <span>Interview proposals &amp; calendar invites</span>
              </label>
            </div>
          } @else {
            <div class="notif-list">
              @if (items().length === 0) {
                <div class="notif-empty">No notifications yet. Matches, chat replies, and interview updates will appear here.</div>
              }
              @for (n of items(); track n.id) {
                <button
                  type="button"
                  class="notif-item"
                  [class.unread]="!n.is_read"
                  (click)="openItem(n)"
                >
                  <div class="notif-item-top">
                    <strong>{{ n.title }}</strong>
                    <span class="muted">{{ n.created_at | date:'shortTime' }}</span>
                  </div>
                  <p>{{ n.body }}</p>
                </button>
              }
            </div>
          }
        </aside>
      }
    </div>
  `,
  styles: [`
    .notif-wrap { position: relative; }
    .notif-bell-btn {
      width: 100%;
      min-height: 44px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--border-subtle, #dbe2ec);
      background: var(--surface-card, #ffffff);
      color: var(--brand-navy, #0f172a);
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    .notif-bell-btn:hover { border-color: var(--brand-primary, #0284c7); }
    .notif-label { flex: 1; text-align: left; }
    .notif-badge {
      background: var(--brand-primary, #0284c7);
      color: #ffffff;
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 800;
    }
    .notif-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.35);
      z-index: 900;
    }
    .notif-drawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: min(400px, 100vw);
      background: var(--surface-card, #ffffff);
      border-left: 1px solid var(--border-subtle, #dbe2ec);
      box-shadow: -12px 0 32px rgba(15, 23, 42, 0.14);
      z-index: 910;
      display: flex;
      flex-direction: column;
    }
    .notif-head {
      padding: 16px 18px;
      border-bottom: 1px solid var(--border-subtle, #dbe2ec);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .notif-head h3 { margin: 0; font-size: 16px; color: var(--brand-navy, #0f172a); }
    .notif-list { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .notif-empty { padding: 32px 16px; text-align: center; color: var(--text-muted, #64748b); font-size: 13px; }
    .notif-item {
      text-align: left;
      width: 100%;
      padding: 12px;
      border-radius: 12px;
      border: 1px solid var(--border-subtle, #dbe2ec);
      background: var(--surface-card, #ffffff);
      cursor: pointer;
    }
    .notif-item.unread {
      background: var(--brand-primary-soft, #e0f2fe);
      border-color: var(--brand-primary, #0284c7);
    }
    .notif-item-top { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 13px; color: var(--brand-navy, #0f172a); }
    .notif-item p { margin: 0; font-size: 12.5px; color: var(--text-secondary, #475569); line-height: 1.4; }
    .notif-prefs { padding: 16px 18px; display: flex; flex-direction: column; gap: 12px; }
    .notif-prefs h4 { margin: 0 0 4px; font-size: 14px; color: var(--brand-navy, #0f172a); }
    .pref-row { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--brand-navy, #0f172a); cursor: pointer; }
  `],
})
export class NotificationBellComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  readonly open = signal(false);
  readonly showPrefs = signal(false);
  readonly items = signal<NotifItem[]>([]);
  readonly unreadCount = signal(0);
  readonly prefs = signal<NotifPrefs>({
    in_app_enabled: true,
    email_enabled: true,
    push_enabled: false,
    challenge_alerts: true,
    submission_alerts: true,
    match_alerts: true,
    interview_alerts: true,
  });

  private es: EventSource | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    void this.loadNotifications();
    void this.loadPrefs();
    this.connectSse();
    this.pollTimer = setInterval(() => void this.loadNotifications(), 20_000);
  }

  ngOnDestroy(): void {
    if (this.es) { this.es.close(); this.es = null; }
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
  }

  private connectSse(): void {
    try {
      this.es = new EventSource('/api/v1/notifications/stream', { withCredentials: true });
      this.es.addEventListener('notification', () => {
        void this.loadNotifications();
      });
    } catch { /* fallback to polling */ }
  }

  async loadNotifications(): Promise<void> {
    try {
      const r = await fetch('/api/v1/notifications?limit=30', { credentials: 'include' });
      if (!r.ok) return;
      const d = await r.json();
      this.items.set(Array.isArray(d?.notifications) ? d.notifications : []);
      this.unreadCount.set(Number(d?.unreadCount || 0));
    } catch { /* ignore */ }
  }

  async loadPrefs(): Promise<void> {
    try {
      const r = await fetch('/api/v1/notifications/preferences', { credentials: 'include' });
      if (!r.ok) return;
      const d = await r.json();
      if (d?.preferences) this.prefs.set(d.preferences);
    } catch { /* ignore */ }
  }

  toggleDrawer(): void {
    const next = !this.open();
    this.open.set(next);
    if (next) void this.loadNotifications();
  }

  async openItem(n: NotifItem): Promise<void> {
    if (!n.is_read) {
      await fetch(`/api/v1/notifications/${n.id}/read`, { method: 'POST', credentials: 'include' }).catch(() => {});
      void this.loadNotifications();
    }
    this.open.set(false);
    if (n.action_url && n.action_url.startsWith('/')) {
      void this.router.navigateByUrl(n.action_url);
    }
  }

  async markAllRead(): Promise<void> {
    await fetch('/api/v1/notifications/read-all', { method: 'POST', credentials: 'include' }).catch(() => {});
    void this.loadNotifications();
  }

  async togglePref(key: keyof NotifPrefs, ev: Event): Promise<void> {
    const checked = (ev.target as HTMLInputElement).checked;
    const next = { ...this.prefs(), [key]: checked };
    this.prefs.set(next);
    await fetch('/api/v1/notifications/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(next),
    }).catch(() => {});
  }
}
