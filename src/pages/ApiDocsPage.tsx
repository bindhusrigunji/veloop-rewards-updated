import React, { useState } from 'react';
import { Code, BookOpen, ShieldCheck, Database, Copy, Check } from 'lucide-react';

export const ApiDocsPage: React.FC = () => {
  const [copiedEndpoint, setCopiedEndpoint] = useState<string | null>(null);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedEndpoint(text);
    setTimeout(() => setCopiedEndpoint(null), 2000);
  };

  const endpoints: Array<{
    group: string;
    items: Array<{
      method: string;
      path: string;
      auth: string;
      description: string;
      body?: Record<string, any>;
      response?: Record<string, any>;
    }>;
  }> = [
    {
      group: 'Authentication & Session',
      items: [
        {
          method: 'POST',
          path: '/api/auth/register',
          auth: 'Public',
          description: 'Registers new user, assigns a unique VEL-* referral code, optionally attributes a referrer code (0 auto VEs until business rules approved), and provisions starter balances (+1,000 VEs, +10 Gems, +50 Tokens, +2 Spins).',
          body: { name: 'Alex Smith', email: 'alex@example.com', password: '<your-password>', referralCode: 'VEL-DEMO01' },
          response: {
            success: true,
            message: 'Account registered successfully',
            token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
            user: {
              userId: 'USR-...',
              name: 'Alex Smith',
              email: 'alex@example.com',
              role: 'user',
              accountStatus: 'active',
              referralCode: 'VEL-ALEX01',
              referredByUserId: 'USR-DEMO-001'
            }
          }
        },
        {
          method: 'POST',
          path: '/api/auth/login',
          auth: 'Public',
          description: 'Authenticates user via bcrypt hash comparison and returns a signed JWT token.',
          body: { email: 'user@example.com', password: '<your-password>' },
          response: {
            success: true,
            token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
            user: { userId: 'USR-DEMO-001', name: 'Alex Vance', role: 'user', referralCode: 'VEL-DEMO01' }
          }
        },
        {
          method: 'GET',
          path: '/api/auth/me',
          auth: 'Bearer JWT',
          description: 'Validates current JWT token and returns authenticated user profile.'
        },
        {
          method: 'POST',
          path: '/api/auth/logout',
          auth: 'Bearer JWT',
          description: 'Increments tokenVersion to revoke the active JWT session across devices and logs USER_LOGOUT to AuditLog.'
        },
        {
          method: 'POST',
          path: '/api/auth/change-password',
          auth: 'Bearer JWT',
          description: 'Verifies current password, enforces 8+ mixed-case/digit strength policy, updates bcrypt hash, and increments tokenVersion.',
          body: { currentPassword: '<current-password>', newPassword: '<new-strong-password>' }
        }
      ]
    },
    {
      group: 'Wallet & Ledger Operations',
      items: [
        {
          method: 'GET',
          path: '/api/wallet',
          auth: 'Bearer JWT',
          description: 'Fetches isolated balances for all 5 reward currencies (VEs, SVEs, Gems, Tokens, Spins).',
          response: {
            success: true,
            wallet: { userId: 'USR-DEMO-001', ves: 25000, sves: 5000, gems: 100, tokens: 500, spins: 3 }
          }
        },
        {
          method: 'GET',
          path: '/api/wallet/summary',
          auth: 'Bearer JWT',
          description: 'Returns aggregated wallet metrics including lifetime earned VEs, total withdrawn, and active pending reservations.'
        },
        {
          method: 'GET',
          path: '/api/wallet/transactions?page=1&limit=15&currency=ves&type=CREDIT',
          auth: 'Bearer JWT',
          description: 'Paginated query of immutable transaction ledger with balanceBefore and balanceAfter audit snapshots.'
        },
        {
          method: 'POST',
          path: '/api/wallet/claim-daily',
          auth: 'Bearer JWT',
          description: 'Claims daily login streak bonus (+250 VEs and +1 Spin) with 24-hour cooldown enforcement.'
        },
        {
          method: 'POST',
          path: '/api/wallet/spin',
          auth: 'Bearer JWT',
          description: 'Deducts 1 spin and credits a random simulated prize (VEs, SVEs, Gems, or Tokens) via the fortune wheel endpoint.'
        }
      ]
    },
    {
      group: 'Payout & Withdrawal Disbursements (Sandbox Simulated)',
      items: [
        {
          method: 'GET',
          path: '/api/payout/methods',
          auth: 'Public',
          description: 'Returns grouped active payout method families (UPI, PayPal, Amazon Gift Cards, Google Play Gift Cards).'
        },
        {
          method: 'GET',
          path: '/api/payout/options',
          auth: 'Public',
          description: 'Returns all active payout options (UPI, PayPal, Amazon Gift Card, Google Play). Filterable via /api/payout/options/:method.'
        },
        {
          method: 'POST',
          path: '/api/withdrawals',
          auth: 'Bearer JWT',
          description: 'Initiates a simulated sandbox withdrawal request with atomic balance reservation and idempotency protection. Funds are deducted immediately; zero real money is transferred.',
          body: {
            optionId: 'OPT-UPI-500',
            payoutDetails: 'user@okhdfcbank',
            idempotencyKey: 'REQ-1700000-XYZ'
          },
          response: {
            success: true,
            message: 'Withdrawal request submitted successfully! Your funds are reserved.',
            withdrawal: {
              withdrawalId: 'WTH-...',
              status: 'PENDING',
              currency: 'ves',
              payoutCurrency: 'INR',
              currencyAmount: 5500,
              payoutAmount: 500,
              providerMode: 'SANDBOX_SIMULATED'
            }
          }
        },
        {
          method: 'GET',
          path: '/api/withdrawals',
          auth: 'Bearer JWT',
          description: 'Retrieves user withdrawal requests and status histories.'
        },
        {
          method: 'GET',
          path: '/api/withdrawals/:id',
          auth: 'Bearer JWT',
          description: 'Retrieves a single withdrawal record owned by the authenticated user (or any record for an Admin JWT).'
        }
      ]
    },
    {
      group: 'Administrative Control & DB Sync',
      items: [
        {
          method: 'GET',
          path: '/api/admin/users',
          auth: 'Admin JWT',
          description: 'Lists all registered users alongside their 5-currency wallet balances and referral metadata.'
        },
        {
          method: 'PATCH',
          path: '/api/admin/users/:id/status',
          auth: 'Admin JWT',
          description: 'Updates user accountStatus (active | suspended | locked) and revokes active JWTs via tokenVersion increment on non-active status.',
          body: { accountStatus: 'suspended', reason: 'Manual moderation review' }
        },
        {
          method: 'GET',
          path: '/api/admin/withdrawals?status=PENDING',
          auth: 'Admin JWT',
          description: 'Lists pending withdrawal requests requiring review.'
        },
        {
          method: 'PATCH',
          path: '/api/admin/withdrawals/:id/approve',
          auth: 'Admin JWT',
          description: 'Approves withdrawal request via SandboxPaymentProvider (records SBX-* reference) and updates status to APPROVED.'
        },
        {
          method: 'PATCH',
          path: '/api/admin/withdrawals/:id/reject',
          auth: 'Admin JWT',
          description: 'Rejects withdrawal request with mandatory audit reason and AUTOMATICALLY REFUNDS reserved VEs to the user wallet.',
          body: { rejectionReason: 'Invalid UPI recipient address provided' }
        },
        {
          method: 'POST',
          path: '/api/admin/wallet/credit',
          auth: 'Admin JWT',
          description: 'Executes atomic admin balance credit with audit logging.',
          body: { targetUserId: 'USR-DEMO-001', currency: 'ves', amount: 500, reason: 'Promotional award' }
        },
        {
          method: 'POST',
          path: '/api/admin/wallet/debit',
          auth: 'Admin JWT',
          description: 'Executes atomic admin balance debit with $gte balance protection and audit logging.',
          body: { targetUserId: 'USR-DEMO-001', currency: 'ves', amount: 250, reason: 'Adjustment reversal' }
        },
        {
          method: 'GET',
          path: '/api/admin/payout-options',
          auth: 'Admin JWT',
          description: 'Returns all payout tier options (active and inactive) for administrative catalog configuration.'
        },
        {
          method: 'POST',
          path: '/api/admin/payout-options',
          auth: 'Admin JWT',
          description: 'Creates a new payout tier option with finite amount/currency validation and audit logging.'
        },
        {
          method: 'PATCH',
          path: '/api/admin/payout-options/:id',
          auth: 'Admin JWT',
          description: 'Updates allowlisted payout tier properties (name, type, currency, payoutValue, requiredAmount, active, eligibility, metadata).'
        },
        {
          method: 'GET',
          path: '/api/admin/audit-logs?limit=50',
          auth: 'Admin JWT',
          description: 'Retrieves immutable administrative and system audit log entries sorted newest-first.'
        },
        {
          method: 'GET',
          path: '/api/admin/db-status',
          auth: 'Admin JWT',
          description: 'Returns live MongoDB connection mode, persistence flag, env source, and masked URI diagnostics.'
        },
        {
          method: 'POST',
          path: '/api/admin/db-reconnect',
          auth: 'Admin JWT',
          description: 'Triggers reconnection attempt to MongoDB Atlas cluster if IP whitelist was just updated.'
        },
        {
          method: 'GET',
          path: '/api/admin/analytics?currency=ALL&source=ALL',
          auth: 'Admin JWT',
          description: 'Returns UTC-normalized dashboard KPIs, ledger integrity checks, wallet reconciliation, source breakdowns, and simulated environment notices.'
        },
        {
          method: 'GET',
          path: '/api/admin/referrals',
          auth: 'Admin JWT',
          description: 'Returns referral invites, attribution statuses, conversion rates, and business-rule payout lock summary.'
        },
        {
          method: 'GET',
          path: '/api/admin/user-conflicts',
          auth: 'Admin JWT',
          description: 'Runs non-destructive audit for canonical duplicate emails, users missing wallets, and orphan wallets.'
        }
      ]
    },
    {
      group: 'Referral Program & Platform Health',
      items: [
        {
          method: 'GET',
          path: '/api/referrals/validate/:code',
          auth: 'Public',
          description: 'Validates whether a referral code exists and belongs to an active user account.'
        },
        {
          method: 'GET',
          path: '/api/referrals/me',
          auth: 'Bearer JWT',
          description: 'Returns the authenticated user referral code, invite list, conversion metrics, and PENDING_BUSINESS_RULE notice.'
        },
        {
          method: 'POST',
          path: '/api/referrals/invite',
          auth: 'Bearer JWT',
          description: 'Records an invite for a prospective user email while enforcing self-referral and duplicate-invite blocks (0 automated VEs until approved).',
          body: { refereeEmail: 'friend@example.com' }
        },
        {
          method: 'GET',
          path: '/api/health',
          auth: 'Public',
          description: 'Returns application health, live MongoDB ping latency, persistence status (true for Atlas, false for embedded fallback), and data classification.'
        }
      ]
    }
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="bg-[#172554] rounded-2xl p-6 sm:p-8 text-white shadow-xl border-b border-blue-900">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#800020] text-amber-200 uppercase">
            Developer Documentation
          </span>
          <span className="text-xs text-blue-300">RESTful JSON APIs · Sandbox Simulated</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          VELoop Rewards API Reference & Schema
        </h1>
        <p className="text-sm text-blue-200 mt-1 max-w-2xl">
          Complete endpoint definitions, authentication schemes, double-entry ledger specifications, and administrative management APIs. Wallet, analytics, and payout endpoints currently operate in simulated sandbox mode.
        </p>
      </div>

      {/* Endpoints Breakdown */}
      <div className="space-y-8">
        {endpoints.map((group, gIdx) => (
          <div key={gIdx} className="space-y-4">
            <h2 className="text-lg font-bold text-[#172554] flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-[#800020]" />
              <span>{group.group}</span>
            </h2>

            <div className="space-y-3">
              {group.items.map((ep, eIdx) => (
                <div key={eIdx} className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`px-2.5 py-1 rounded-md text-[11px] font-black font-mono flex-shrink-0 ${
                        ep.method === 'GET'
                          ? 'bg-blue-100 text-blue-800'
                          : ep.method === 'POST'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {ep.method}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-900 break-all">{ep.path}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        ep.auth === 'Public'
                          ? 'bg-slate-100 text-slate-600'
                          : ep.auth === 'Admin JWT'
                          ? 'bg-[#800020] text-amber-200'
                          : 'bg-blue-50 text-blue-700 border border-blue-200'
                      }`}>
                        {ep.auth}
                      </span>
                      <button
                        onClick={() => copyToClipboard(ep.path)}
                        title="Copy endpoint"
                        className="p-1 rounded text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {copiedEndpoint === ep.path ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600">{ep.description}</p>

                  {ep.body && (
                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px]">
                      <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Request Payload (JSON)</span>
                      <pre className="font-mono text-slate-800 overflow-x-auto">{JSON.stringify(ep.body, null, 2)}</pre>
                    </div>
                  )}

                  {ep.response && (
                    <div className="bg-slate-900 text-emerald-400 p-3 rounded-xl text-[11px] overflow-x-auto">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block mb-1">Sample Response</span>
                      <pre className="font-mono">{JSON.stringify(ep.response, null, 2)}</pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
