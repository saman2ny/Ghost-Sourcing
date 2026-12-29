/**
 * ============================================================================
 * Phase 2 & Phase 3: RealPay Swipe Deck & Safe Co-Pilot Dispatch Queue
 * (`swipe-deck.component.ts`)
 * ============================================================================
 * - RealPay-enriched job cards showing live monthly net surplus (FY 2025-26).
 * - Keyboard shortcuts: ArrowLeft (Skip), ArrowRight (Right-Swipe), ArrowUp (Super).
 * - Live Phase 4 Daily Right-Swipe Quota meter (`X / 15` on Free, `Unlimited` Pro).
 * - Phase 3 Dispatch Mode selector (defaults to Co-Pilot `review_before_send`
 *   on paid plans, `save_only` on Free) + live Queue with 1-click Approve & Send.
 * ============================================================================
 */

import { Component, HostListener, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InstituteStore } from '@mfe/shared-api';

interface SwipeCard {
  jobId: string;
  kind: string;
  portal?: string;
  applyUrl?: string;
  employerOrgId?: string;
  company: string;
  title: string;
  location: string;
  workMode: string;
  skills: string[];
  ctcLabel: string;
  realpay: {
    countryCode?: string;
    currency?: string;
    locale?: string;
    payListed?: boolean;
    monthlyInHand?: number | null;
    monthlyRent?: number | null;
    monthlyCommute?: number;
    monthlyNetSurplus?: number | null;
    monthlyInHandInr: number;
    monthlyRentInr: number;
    monthlyNetSurplusInr: number;
    savingsRatePct: number | null;
    city: string;
    area: string;
    rentAvailable?: boolean;
    rentSourceLabel?: string;
  };
}

@Component({
  selector: 'as-swipe-deck',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="sw-wrap">
      <section class="saas-card sw-head">
        <div>
          <h2 style="margin:0;font-size:18px">Sort jobs by money you keep</h2>
          <p class="muted" style="margin:3px 0 0;font-size:12.5px">
            Local currency rent &amp; honest take-home math. Shortcuts: &larr; Skip &middot; &rarr; Save/Queue &middot; &uarr; Customize &amp; Apply
          </p>
        </div>
        <div class="sw-controls">
          <span class="badge badge-blue">
            {{ entitlement()?.displayName || 'Free' }} &middot;
            {{ (swipeUsage()?.rightSwipes || 0) + (swipeUsage()?.superApplies || 0) }} /
            {{ swipeUsage()?.dailyLimit != null ? swipeUsage()!.dailyLimit : 'Unlimited' }} today
          </span>
          <select [ngModel]="dispatchMode()" (ngModelChange)="dispatchMode.set($event)" aria-label="Dispatch Mode">
            <option value="save_only">Save Only</option>
            <option value="review_before_send">Let me check before sending (Default)</option>
            <option value="auto_apply">Auto-Apply (Pro / Institute)</option>
          </select>
          <label class="l1-chk">
            <input type="checkbox" [ngModel]="remoteHighSurplus()" (ngModelChange)="remoteHighSurplus.set($event); loadDeck()" />
            <span>Remote / High Surplus</span>
          </label>
        </div>
      </section>

      <div class="sw-grid">
        <!-- LEFT: ACTIVE SWIPE CARD -->
        <section class="saas-card sw-stage">
          @if (loading()) {
            <div class="muted" style="padding:40px;text-align:center">Loading RealPay-ranked jobs...</div>
          } @else if (cards().length > 0) {
            @let c = cards()[0];
            <div class="sw-card">
              <div class="sw-card-top">
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <span class="badge badge-slate">{{ c.workMode | uppercase }}</span>
                  @if (c.portal) {
                    <span class="badge badge-blue">{{ c.portal === 'linkedin_copilot' ? 'LinkedIn Co-Pilot (Manual)' : c.portal }}</span>
                  }
                  @if (c.realpay.rentSourceLabel) {
                    <span class="badge badge-slate">{{ c.realpay.rentSourceLabel }}</span>
                  }
                </div>
                @if (c.realpay.payListed && c.realpay.savingsRatePct != null) {
                  <span class="badge badge-green">
                    {{ c.realpay.savingsRatePct }}% KEPT
                  </span>
                } @else {
                  <span class="badge badge-slate">Pay not listed</span>
                }
              </div>
              <h3 style="margin:6px 0 2px;font-size:20px">{{ c.title }}</h3>
              <div class="muted" style="font-size:13px">{{ c.company }} &middot; {{ c.location }} &middot; {{ c.ctcLabel }}</div>

              <div class="rp-strip" style="grid-template-columns: repeat(auto-fit, minmax(120px, 1fr))">
                <div>
                  <span class="rp-l">LIKELY IN-HAND / MO</span>
                  <strong>{{ c.realpay.payListed && c.realpay.monthlyInHand != null ? fmtCard(c.realpay.monthlyInHand, c.realpay) : 'Pay not listed' }}</strong>
                </div>
                <div>
                  <span class="rp-l">LOCAL RENT ({{ c.realpay.area }})</span>
                  <strong>{{ c.realpay.rentAvailable && c.realpay.monthlyRent != null ? ('-' + fmtCard(c.realpay.monthlyRent, c.realpay)) : 'Rent data unavailable' }}</strong>
                </div>
                @if ((c.realpay.monthlyCommute || 0) > 0) {
                  <div>
                    <span class="rp-l">LOCAL COMMUTE</span>
                    <strong>-{{ fmtCard(c.realpay.monthlyCommute || 0, c.realpay) }}</strong>
                  </div>
                }
                @if (c.realpay.payListed && c.realpay.monthlyNetSurplus != null) {
                  <div>
                    <span class="rp-l">MONEY YOU KEEP</span>
                    <strong style="color:#065f46">{{ fmtCard(c.realpay.monthlyNetSurplus, c.realpay) }}</strong>
                  </div>
                }
              </div>

              @if (c.skills.length) {
                <div class="chips">
                  @for (sk of c.skills.slice(0, 8); track sk) { <span class="chip">{{ sk }}</span> }
                </div>
              }

              <div class="sw-actions">
                <button type="button" class="btn" style="min-height:44px" (click)="swipe('left', 'low_surplus')" [disabled]="acting()">&#10005; Skip</button>
                <button type="button" class="btn btn-accent" style="min-height:44px" (click)="swipe('right')" [disabled]="acting()">
                  {{ c.portal === 'linkedin_copilot' ? 'Open & Apply Manually' : (entitlement()?.autoApplyEnabled ? '✓ Apply / Queue' : '✓ Save Job') }}
                </button>
                <button type="button" class="btn btn-super" style="min-height:44px" (click)="swipe('super')" [disabled]="acting()">&#9733; Customize &amp; Apply</button>
                <button type="button" class="btn" style="min-height:44px" (click)="undoLast()" [disabled]="acting()">&#8617; Undo</button>
              </div>
            </div>
          } @else {
            <div class="muted" style="padding:40px;text-align:center">
              All caught up! <button type="button" class="btn btn-sm" (click)="loadDeck()">Reload Deck</button>
            </div>
          }
        </section>

        <!-- RIGHT: PHASE 3 DISPATCH QUEUE (CO-PILOT REVIEW & BULLMQ STATUS) -->
        <section class="saas-card sw-queue">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <h3 style="margin:0;font-size:15px">Swipe Dispatch Queue ({{ queue().length }})</h3>
            <button type="button" class="btn btn-sm" (click)="loadQueue()">Refresh</button>
          </div>
          <div class="q-list">
            @for (q of queue(); track q.id) {
              <div class="q-row">
                <div>
                  <strong style="font-size:13px">{{ q.screening_preview?.company || q.job_id }}</strong>
                  <div class="muted" style="font-size:11.5px">
                    Mode: <code>{{ q.mode }}</code> &middot; Status: <strong>{{ q.status }}</strong>
                  </div>
                </div>
                @if (q.status === 'awaiting_review' || q.status === 'saved') {
                  <button type="button" class="btn btn-sm btn-accent" (click)="approveQueued(q.id)">Approve &amp; Queue</button>
                } @else {
                  <span class="badge badge-green">{{ q.status }}</span>
                }
              </div>
            } @empty {
              <div class="muted" style="font-size:12.5px;padding:18px;text-align:center">Right-swipe roles to build your Co-Pilot / Auto-Apply queue.</div>
            }
          </div>
        </section>
      </div>
    </div>
  `,
  styles: [`
    .sw-wrap { display: flex; flex-direction: column; gap: 14px; }
    .sw-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .sw-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .sw-controls select { height: 34px; font-size: 12.5px; }
    .l1-chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; padding: 6px 10px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; cursor: pointer; }
    .sw-grid { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 14px; align-items: start; }
    @media (max-width: 900px) { .sw-grid { grid-template-columns: 1fr; } }
    .sw-card { display: flex; flex-direction: column; gap: 12px; }
    .sw-card-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
    .rp-strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
    .rp-l { display: block; font-size: 10px; font-weight: 700; color: #64748b; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip { font-size: 11px; font-weight: 600; background: #f1f5f9; color: #334155; padding: 2px 8px; border-radius: 999px; }
    .sw-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin-top: 6px; }
    .btn-super { background: #0f172a; color: #38bdf8; border-color: #0f172a; }
    .q-list { display: flex; flex-direction: column; gap: 8px; max-height: 440px; overflow-y: auto; }
    .q-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; background: #fff; }
  `],
})
export class SwipeDeckComponent implements OnInit {
  readonly store = inject(InstituteStore);

  readonly loading = signal(false);

  fmtCard(amount: number, rp: SwipeCard['realpay']): string {
    if (!rp.currency || !rp.locale) return '—';
    try {
      return new Intl.NumberFormat(rp.locale, {
        style: 'currency',
        currency: rp.currency,
        currencyDisplay: 'symbol',
        maximumFractionDigits: 0,
      }).format(Math.round(amount));
    } catch {
      return `${rp.currency} ${Math.round(amount).toLocaleString()}`;
    }
  }
  readonly acting = signal(false);
  readonly cards = signal<SwipeCard[]>([]);
  readonly queue = signal<Array<any>>([]);
  readonly entitlement = signal<{ planCode: string; displayName: string; autoApplyEnabled: boolean } | null>(null);
  readonly swipeUsage = signal<{ rightSwipes: number; superApplies: number; dailyLimit: number | null } | null>(null);
  readonly dispatchMode = signal<'save_only' | 'review_before_send' | 'auto_apply'>('review_before_send');
  readonly remoteHighSurplus = signal(false);

  ngOnInit(): void {
    void this.loadDeck();
    void this.loadQueue();
  }

  @HostListener('window:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if (this.acting() || !this.cards().length) return;
    if ((ev.target as HTMLElement)?.tagName === 'INPUT' || (ev.target as HTMLElement)?.tagName === 'SELECT') return;
    if (ev.key === 'ArrowLeft') void this.swipe('left', 'keyboard_skip');
    else if (ev.key === 'ArrowRight') void this.swipe('right');
    else if (ev.key === 'ArrowUp') void this.swipe('super');
  }

  async loadDeck(): Promise<void> {
    this.loading.set(true);
    try {
      const qs = this.remoteHighSurplus() ? '?remoteHighSurplus=true' : '';
      const res = await this.store.api<{ entitlement: any; swipeUsage: any; cards: SwipeCard[] }>(`/api/swipe/deck${qs}`);
      this.entitlement.set(res.entitlement || null);
      this.swipeUsage.set(res.swipeUsage || null);
      if (res.entitlement && !res.entitlement.autoApplyEnabled) {
        this.dispatchMode.set('save_only');
      }
      this.cards.set(res.cards || []);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Failed to load swipe deck');
      if (this.remoteHighSurplus()) this.remoteHighSurplus.set(false);
    } finally {
      this.loading.set(false);
    }
  }

  async loadQueue(): Promise<void> {
    try {
      const res = await this.store.api<{ items: Array<any> }>('/api/swipe/queue');
      this.queue.set(res.items || []);
    } catch { /* non-fatal */ }
  }

  async swipe(direction: 'left' | 'right' | 'super', skipReason?: string): Promise<void> {
    const current = this.cards()[0];
    if (!current) return;
    this.acting.set(true);
    try {
      const mode = direction === 'super' ? 'super_tailor_apply' : this.dispatchMode();
      const res = await this.store.api<{ swipeUsage: any }>('/api/swipe/action', {
        method: 'POST',
        body: JSON.stringify({
          jobId: current.jobId,
          direction,
          skipReason,
          company: current.company,
          employerOrgId: current.employerOrgId || null,
          estMonthlySurplusInr: current.realpay.monthlyNetSurplusInr,
          mode,
        }),
      });
      this.swipeUsage.set(res.swipeUsage || this.swipeUsage());
      this.cards.set(this.cards().slice(1));
      if (direction !== 'left') void this.loadQueue();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Swipe action blocked');
    } finally {
      this.acting.set(false);
    }
  }

  async approveQueued(id: string): Promise<void> {
    try {
      await this.store.api(`/api/v1/swipe/queue/${id}/confirm`, { method: 'POST' });
      this.store.showToast('Confirmed and queued safely into auto-apply!');
      await this.loadQueue();
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Approval failed');
    }
  }

  async undoLast(): Promise<void> {
    try {
      await this.store.api('/api/v1/swipe/undo', { method: 'POST' });
      this.store.showToast('Last swipe undone.');
      await Promise.all([this.loadDeck(), this.loadQueue()]);
    } catch (err) {
      this.store.showToast(err instanceof Error ? err.message : 'Nothing to undo');
    }
  }
}
