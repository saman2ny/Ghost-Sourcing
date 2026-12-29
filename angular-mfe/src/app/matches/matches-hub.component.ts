import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { InstituteStore } from '@mfe/shared-api';

interface RecruiterCard {
  matchId: string;
  candidateUserId: string;
  anonymousLabel: string;
  jobId: string;
  jobTitle: string;
  targetRole: string;
  experienceYears: number;
  skills: string[];
  cityHub: string;
  noticePeriodDays: number;
  atsScore: number;
  l1Verified: boolean;
}

interface ProposalItem {
  id: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  meeting_mode: 'video' | 'phone' | 'onsite';
  meeting_location_or_url: string | null;
  notes: string | null;
  status: string;
  proposed_by_role: string;
}

interface MatchItem {
  id: string;
  jobId: string;
  status: string;
  matchedAt: string;
  companyName: string;
  companyCity: string;
  candidate: {
    userId: string;
    fullName: string;
    email: string;
    targetRole: string;
    city: string;
    experienceYears: number;
    skills: string[];
  };
  proposals: ProposalItem[];
}

interface ChatMessage {
  id: string;
  sender_role: 'candidate' | 'recruiter';
  body: string;
  created_at: string;
}

@Component({
  selector: 'js-matches-hub',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="matches-shell">
      <div class="matches-header">
        <div>
          <span class="badge badge-blue">{{ isEmployer() ? 'RECRUITER MATCHING' : 'CANDIDATE MATCHES' }}</span>
          <h1>{{ isEmployer() ? 'Recruiter Swipe Deck & Match Chat' : 'Mutual Matches & Interview Booking' }}</h1>
          <p class="muted">
            {{ isEmployer()
              ? 'Candidate identity stays anonymized until both sides match. Once matched, chat and book interviews with .ics calendar invites.'
              : 'Chat directly with matched recruiters and confirm interview slots with instant .ics calendar downloads.' }}
          </p>
        </div>

        @if (isEmployer()) {
          <div class="tab-row">
            <button type="button" class="btn" [class.btn-accent]="tab() === 'deck'" (click)="tab.set('deck')">
              Candidate Deck ({{ deck().length }})
            </button>
            <button type="button" class="btn" [class.btn-accent]="tab() === 'matches'" (click)="tab.set('matches')">
              Mutual Matches ({{ matches().length }})
            </button>
          </div>
        }
      </div>

      @if (notice()) {
        <div class="notice-banner">{{ notice() }}</div>
      }

      @if (isEmployer() && tab() === 'deck') {
        <div class="deck-wrap">
          @if (deck().length === 0) {
            <div class="saas-card empty-card">
              <h3>No pending anonymized candidates right now</h3>
              <p class="muted">When candidates right-swipe your open roles, anonymized cards appear here.</p>
            </div>
          } @else {
            @for (card of deck().slice(0, 1); track card.matchId) {
              <div class="saas-card anon-card">
                <div class="anon-top">
                  <span class="badge badge-slate">{{ card.anonymousLabel }} &middot; Identity Hidden</span>
                  @if (card.l1Verified) {
                    <span class="badge badge-green">L1 Verified</span>
                  }
                </div>
                <h2>{{ card.targetRole }}</h2>
                <p class="muted">Applied for <strong>{{ card.jobTitle }}</strong> &middot; {{ card.cityHub }} &middot; {{ card.experienceYears }} yrs exp &middot; Notice: {{ card.noticePeriodDays }}d</p>

                <div class="skill-row">
                  @for (s of card.skills; track s) {
                    <span class="skill-chip">{{ s }}</span>
                  }
                </div>

                <div class="action-row">
                  <button type="button" class="btn action-btn" (click)="swipeEmployer(card, 'decline')">
                    &#10005; Pass
                  </button>
                  <button type="button" class="btn btn-accent action-btn" (click)="swipeEmployer(card, 'match')">
                    &#10003; Match &amp; Unlock Contact
                  </button>
                </div>
              </div>
            }
          }
        </div>
      } @else {
        <div class="matches-grid">
          <div class="saas-card match-list">
            <h3>Mutual Matches ({{ matches().length }})</h3>
            @if (matches().length === 0) {
              <p class="muted" style="margin-top:10px">No mutual matches yet.</p>
            }
            @for (m of matches(); track m.id) {
              <button
                type="button"
                class="match-row"
                [class.selected]="selectedMatch()?.id === m.id"
                (click)="selectMatch(m)"
              >
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <strong>{{ isEmployer() ? m.candidate.fullName : m.companyName }}</strong>
                  <span class="badge" [class.badge-green]="m.status === 'scheduled'" [class.badge-blue]="m.status === 'matched'">
                    {{ m.status }}
                  </span>
                </div>
                <div class="muted">{{ isEmployer() ? m.candidate.email : m.jobId }}</div>
              </button>
            }
          </div>

          <div class="saas-card match-detail">
            @if (selectedMatch(); as m) {
              <div class="detail-head">
                <div>
                  <h2>{{ isEmployer() ? m.candidate.fullName : m.companyName }}</h2>
                  <p class="muted">
                    {{ isEmployer() ? (m.candidate.targetRole + ' · ' + m.candidate.email) : ('Job: ' + m.jobId) }}
                  </p>
                </div>
                <span class="badge badge-green">Identity Unlocked</span>
              </div>

              <!-- Interview Proposals & .ics Booking -->
              <div class="section-box">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                  <h4>Interview Slots &amp; Calendar (.ics)</h4>
                  <button type="button" class="btn btn-sm btn-accent" (click)="showPropose.set(!showPropose())">
                    {{ showPropose() ? 'Cancel' : '+ Propose Slot' }}
                  </button>
                </div>

                @if (showPropose()) {
                  <form class="propose-form" (ngSubmit)="submitProposal()">
                    <div class="form-grid">
                      <label class="field">
                        <span>Start Time</span>
                        <input type="datetime-local" name="startsAt" [(ngModel)]="slotStart" required />
                      </label>
                      <label class="field">
                        <span>End Time</span>
                        <input type="datetime-local" name="endsAt" [(ngModel)]="slotEnd" required />
                      </label>
                      <label class="field">
                        <span>Mode</span>
                        <select name="meetingMode" [(ngModel)]="meetingMode">
                          <option value="video">Video Call (https://)</option>
                          <option value="phone">Phone</option>
                          <option value="onsite">Onsite</option>
                        </select>
                      </label>
                      <label class="field">
                        <span>{{ meetingMode === 'video' ? 'Meeting URL (https://...)' : 'Location / Phone' }}</span>
                        <input type="text" name="meetingLocation" [(ngModel)]="meetingLocation" placeholder="https://meet.google.com/..." />
                      </label>
                    </div>
                    <button type="submit" class="btn btn-accent" style="min-height:44px;margin-top:8px">Send Interview Proposal</button>
                  </form>
                }

                @for (p of proposals(); track p.id) {
                  <div class="proposal-card">
                    <div>
                      <strong>{{ p.starts_at | date:'medium' }}</strong>
                      <span class="badge badge-slate" style="margin-left:8px">{{ p.meeting_mode }} &middot; {{ p.status }}</span>
                      @if (p.meeting_location_or_url) {
                        <div class="muted" style="margin-top:2px">{{ p.meeting_location_or_url }}</div>
                      }
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      @if (p.status === 'proposed') {
                        <button type="button" class="btn btn-sm btn-accent" (click)="respondProposal(p.id, 'accept')">Accept</button>
                        <button type="button" class="btn btn-sm" (click)="respondProposal(p.id, 'decline')">Decline</button>
                      }
                      @if (p.status === 'accepted') {
                        <a
                          class="btn btn-sm btn-accent"
                          [href]="'/api/v1/matches/' + m.id + '/interviews/' + p.id + '/calendar.ics'"
                          download="jobscout-interview.ics"
                        >
                          Download .ics
                        </a>
                        <button type="button" class="btn btn-sm" (click)="respondProposal(p.id, 'cancel')">Cancel</button>
                      }
                    </div>
                  </div>
                }
              </div>

              <!-- Escaped Plain-Text Match Chat -->
              <div class="section-box">
                <h4>Match Chat</h4>
                <div class="chat-feed">
                  @if (messages().length === 0) {
                    <p class="muted">Say hello to coordinate next steps.</p>
                  }
                  @for (msg of messages(); track msg.id) {
                    <div class="chat-bubble" [class.mine]="(isEmployer() && msg.sender_role === 'recruiter') || (!isEmployer() && msg.sender_role === 'candidate')">
                      <div class="chat-meta">{{ msg.sender_role }} &middot; {{ msg.created_at | date:'shortTime' }}</div>
                      <div>{{ msg.body }}</div>
                    </div>
                  }
                </div>
                <form class="chat-form" (ngSubmit)="sendMessage()">
                  <input
                    type="text"
                    name="chatInput"
                    [(ngModel)]="chatDraft"
                    placeholder="Type a message (plain text, up to 2000 chars)..."
                    maxlength="2000"
                    required
                  />
                  <button type="submit" class="btn btn-accent" style="min-height:44px">Send</button>
                </form>
              </div>
            } @else {
              <div class="empty-card">
                <p class="muted">Select a mutual match on the left to open chat and interview booking.</p>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .matches-shell { padding: 8px 0 32px; display: flex; flex-direction: column; gap: 18px; }
    .matches-header { display: flex; justify-content: space-between; align-items: flex-end; gap: 14px; flex-wrap: wrap; }
    .matches-header h1 { margin: 6px 0 4px; font-size: 24px; color: var(--brand-navy, #0f172a); }
    .tab-row { display: flex; gap: 8px; }
    .notice-banner { background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #075985); padding: 10px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; }
    .deck-wrap { max-width: 620px; }
    .anon-card { display: flex; flex-direction: column; gap: 12px; border-top: 5px solid var(--brand-primary, #0284c7); }
    .anon-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .skill-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .skill-chip { background: var(--brand-primary-soft, #e0f2fe); color: var(--brand-primary-ink, #075985); padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .action-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 8px; }
    .action-btn { min-height: 46px; justify-content: center; font-size: 14px; }
    .matches-grid { display: grid; grid-template-columns: 300px 1fr; gap: 16px; align-items: start; }
    @media (max-width: 860px) { .matches-grid { grid-template-columns: 1fr; } }
    .match-list { display: flex; flex-direction: column; gap: 8px; }
    .match-row { text-align: left; padding: 11px 12px; border-radius: 10px; border: 1px solid var(--border-subtle, #dbe2ec); background: var(--surface-card, #fff); cursor: pointer; }
    .match-row.selected { background: var(--brand-primary-soft, #e0f2fe); border-color: var(--brand-primary, #0284c7); }
    .detail-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    .detail-head h2 { margin: 0; font-size: 20px; color: var(--brand-navy, #0f172a); }
    .section-box { border-top: 1px solid var(--border-subtle, #dbe2ec); padding-top: 14px; margin-top: 14px; }
    .section-box h4 { margin: 0 0 8px; font-size: 14px; color: var(--brand-navy, #0f172a); }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; }
    .proposal-card { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border: 1px solid var(--border-subtle, #dbe2ec); border-radius: 10px; margin-top: 8px; background: #f8fafc; }
    .chat-feed { max-height: 260px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 10px; background: #f8fafc; border-radius: 10px; border: 1px solid var(--border-subtle, #dbe2ec); margin-bottom: 10px; }
    .chat-bubble { max-width: 82%; padding: 9px 12px; border-radius: 12px; background: #ffffff; border: 1px solid var(--border-subtle, #dbe2ec); font-size: 13px; align-self: flex-start; }
    .chat-bubble.mine { background: var(--brand-primary-soft, #e0f2fe); border-color: var(--brand-primary, #0284c7); color: var(--brand-navy, #0f172a); align-self: flex-end; }
    .chat-meta { font-size: 10.5px; color: var(--text-muted, #64748b); margin-bottom: 2px; text-transform: uppercase; }
    .chat-form { display: flex; gap: 8px; }
    .chat-form input { flex: 1; }
    .empty-card { text-align: center; padding: 28px; }
  `],
})
export class MatchesHubComponent implements OnInit {
  private readonly store = inject(InstituteStore);
  private readonly route = inject(ActivatedRoute);

  readonly isEmployer = signal(false);
  readonly tab = signal<'deck' | 'matches'>('matches');
  readonly deck = signal<RecruiterCard[]>([]);
  readonly matches = signal<MatchItem[]>([]);
  readonly selectedMatch = signal<MatchItem | null>(null);
  readonly messages = signal<ChatMessage[]>([]);
  readonly proposals = signal<ProposalItem[]>([]);
  readonly notice = signal<string | null>(null);
  readonly showPropose = signal(false);

  chatDraft = '';
  slotStart = '';
  slotEnd = '';
  meetingMode: 'video' | 'phone' | 'onsite' = 'video';
  meetingLocation = '';

  ngOnInit(): void {
    const emp = this.store.isEmployerUser();
    this.isEmployer.set(emp);
    if (emp) {
      this.tab.set('deck');
      void this.loadDeck();
    }
    void this.loadMatches();
  }

  async loadDeck(): Promise<void> {
    const r = await fetch('/api/v1/matches/recruiter-deck', { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    this.deck.set(Array.isArray(d?.cards) ? d.cards : []);
  }

  async loadMatches(): Promise<void> {
    const r = await fetch('/api/v1/matches', { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    const list: MatchItem[] = Array.isArray(d?.matches) ? d.matches : [];
    this.matches.set(list);
    const qMatchId = this.route.snapshot.queryParamMap.get('matchId');
    const target = (qMatchId ? list.find((m) => m.id === qMatchId) : null) || list[0] || null;
    if (target) {
      if (qMatchId) this.tab.set('matches');
      await this.selectMatch(target);
    }
  }

  async selectMatch(m: MatchItem): Promise<void> {
    this.selectedMatch.set(m);
    await Promise.all([this.loadMessages(m.id), this.loadProposals(m.id)]);
  }

  async loadMessages(matchId: string): Promise<void> {
    const r = await fetch(`/api/v1/matches/${matchId}/messages`, { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    this.messages.set(Array.isArray(d?.messages) ? d.messages : []);
  }

  async loadProposals(matchId: string): Promise<void> {
    const r = await fetch(`/api/v1/matches/${matchId}/interviews`, { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();
    this.proposals.set(Array.isArray(d?.proposals) ? d.proposals : []);
  }

  async swipeEmployer(card: RecruiterCard, decision: 'match' | 'decline'): Promise<void> {
    this.notice.set(null);
    const r = await fetch('/api/v1/matches/employer-swipe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ candidateUserId: card.candidateUserId, jobId: card.jobId, decision }),
    });
    if (!r.ok) return;
    this.deck.set(this.deck().filter((c) => c.matchId !== card.matchId));
    if (decision === 'match') {
      this.notice.set('Mutual match unlocked! Candidate contact details and Match Chat are ready.');
      await this.loadMatches();
      this.tab.set('matches');
    }
  }

  async sendMessage(): Promise<void> {
    const m = this.selectedMatch();
    const body = this.chatDraft.trim();
    if (!m || !body) return;
    const r = await fetch(`/api/v1/matches/${m.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ body }),
    });
    if (!r.ok) return;
    this.chatDraft = '';
    await this.loadMessages(m.id);
  }

  async submitProposal(): Promise<void> {
    const m = this.selectedMatch();
    if (!m || !this.slotStart || !this.slotEnd) return;
    this.notice.set(null);
    const r = await fetch(`/api/v1/matches/${m.id}/interviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        startsAt: new Date(this.slotStart).toISOString(),
        endsAt: new Date(this.slotEnd).toISOString(),
        meetingMode: this.meetingMode,
        meetingLocationOrUrl: this.meetingLocation || undefined,
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      this.notice.set(d.error || 'Could not send proposal.');
      return;
    }
    this.showPropose.set(false);
    this.slotStart = '';
    this.slotEnd = '';
    this.meetingLocation = '';
    await this.loadProposals(m.id);
  }

  async respondProposal(proposalId: string, action: 'accept' | 'decline' | 'cancel'): Promise<void> {
    const m = this.selectedMatch();
    if (!m) return;
    const r = await fetch(`/api/v1/matches/${m.id}/interviews/${proposalId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action }),
    });
    if (r.ok) {
      await Promise.all([this.loadProposals(m.id), this.loadMatches()]);
    }
  }
}
