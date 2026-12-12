import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, MessageCircle, ShieldCheck, Sparkles, UserCheck, Users, X } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import {
  acceptConnectionRequest,
  declineConnectionRequest,
  fetchConnections,
  withdrawConnectionRequest,
} from '../services/api';
import type { ConnectionItem } from '../types';

export function ConnectionsPage() {
  const navigate = useNavigate();
  const { cachedConnections, setCachedConnections } = useAuth();
  const { refreshConnectionsCount } = useNotifications();
  const [incoming, setIncoming] = useState<ConnectionItem[]>(cachedConnections.incoming);
  const [outgoing, setOutgoing] = useState<ConnectionItem[]>(cachedConnections.outgoing);
  const [search,setSearch]=useState('');
  const [allAccepted, setAccepted] = useState<ConnectionItem[]>(cachedConnections.accepted);
  const [loading, setLoading] = useState(
    cachedConnections.accepted.length === 0 &&
      cachedConnections.incoming.length === 0 &&
      cachedConnections.outgoing.length === 0,
  );
  const [error, setError] = useState<string | null>(null);

  const accepted = allAccepted.filter(item=>[item.otherUser.displayName,item.otherUser.goalsText,
    item.sharedGoal?.title,...(item.sharedInterests??[])].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const load = useCallback(async () => {
    try {
      const data = await fetchConnections();
      setIncoming(data.incoming);
      setOutgoing(data.outgoing);
      setAccepted(data.accepted);
      setCachedConnections(data);
      void refreshConnectionsCount();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load connections');
    } finally {
      setLoading(false);
    }
  }, [refreshConnectionsCount, setCachedConnections]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAccept = async (id: string) => {
    setError(null);
    try {
      const res = await acceptConnectionRequest(id);
      await load();
      if (res.conversationId) {
        navigate(`/messages?c=${encodeURIComponent(res.conversationId)}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept request');
    }
  };

  const handleDecline = async (id: string) => {
    setError(null);
    try {
      await declineConnectionRequest(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decline request');
    }
  };

  const handleWithdraw = async (id: string) => {
    setError(null);
    try {
      await withdrawConnectionRequest(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw request');
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="page-title">
          Connections
        </h1>
        <p className="mt-1 text-sm text-[#595551] dark:text-[#C2C9D0]">
          Manage requests and pick up where you left off.
        </p>

        {error && (
          <div className="mt-4 rounded-2xl border border-[#C94A5A]/35 bg-[#C94A5A]/12 p-4 text-xs text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-8 space-y-4">
            {[1, 2].map((i) => (
              <div key={i} className="glass-panel h-24 animate-pulse rounded-2xl border border-[#924329]/12 dark:border-[#DED2C7]/12" />
            ))}
          </div>
        ) : (
          <div className="mt-8 space-y-8">
            {/* Incoming */}
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                <UserCheck className="h-4 w-4 text-[#A13B22] dark:text-[#FF997C]" />
                Incoming Requests ({incoming.length})
              </h2>
              {incoming.length === 0 ? (
                <p className="text-sm text-[#595551] dark:text-[#C2C9D0]">
                  No pending incoming requests.
                </p>
              ) : (
                <div className="space-y-3">
                  {incoming.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex flex-col justify-between gap-4 rounded-2xl border border-[#924329]/15 p-5 dark:border-[#DED2C7]/14 sm:flex-row sm:items-center"
                    >
                      <div className="flex min-w-0 items-start gap-3.5">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-[#202527] dark:text-[#FFF7EA]">
                              {item.otherUser.displayName}
                            </h3>
                            {item.otherUser.activeToday && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-[#7ED4B4]">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                Active today
                              </span>
                            )}
                            {(item.otherUser.state || item.otherUser.country) && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[#595551] dark:text-[#C2C9D0]">
                                {[item.otherUser.state, item.otherUser.country].filter(Boolean).join(', ')}
                                {item.otherUser.regionVerified && (
                                  <ShieldCheck
                                    className="h-3 w-3 text-emerald-600 dark:text-[#7ED4B4]"
                                    aria-label="Region verified"
                                  />
                                )}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-xs text-[#595551] dark:text-[#C2C9D0]">
                            {item.introMessage || item.otherUser.goalsText}
                          </p>
                          {item.matchReason && (
                            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-[#924329] dark:text-[#FF997C]">
                              <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{item.matchReason}</span>
                            </p>
                          )}
                          {item.sharedInterests && item.sharedInterests.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.sharedInterests.slice(0, 3).map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full border border-[#924329]/12 bg-[#FFFBF5]/85 px-2.5 py-0.5 text-[11px] font-medium text-[#202527] dark:border-[#DED2C7]/12 dark:bg-white/10 dark:text-[#FFF7EA]"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => handleDecline(item.id)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[#924329]/18 px-4 text-xs font-medium text-[#595551] hover:text-[#202527] dark:border-[#DED2C7]/15 dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAccept(item.id)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#D74729] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#BD3920]"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Accept
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Accepted */}
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                <Users className="h-4 w-4 text-[#924329] dark:text-[#7ED4B4]" />
                Your Connections ({accepted.length})
              </h2>
              {allAccepted.length>0 && <input type="search" aria-label="Search connections" value={search}
                placeholder="Search people, interests or goals" onChange={e=>setSearch(e.target.value)}
                className="paper mb-4 w-full rounded-xl px-4 py-3 text-sm"/>}
              {accepted.length === 0 ? (
                <p className="text-sm text-[#595551] dark:text-[#C2C9D0]">
                                    {search ? 'No connections found. Try a different search.' : 'Your new connections will appear here.'}
                  {!search && <button className="ml-2 underline" onClick={()=>navigate('/discover')}>Discover people</button>}
                </p>
              ) : (
                <div className="space-y-3">
                  {accepted.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex flex-col justify-between gap-4 rounded-2xl border border-[#924329]/15 p-5 dark:border-[#DED2C7]/14 sm:flex-row sm:items-center"
                    >
                      <div className="flex min-w-0 items-start gap-3.5">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-[#202527] dark:text-[#FFF7EA]">
                              {item.otherUser.displayName}
                            </h3>
                            {item.otherUser.activeToday && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-[#7ED4B4]">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                Active today
                              </span>
                            )}
                            {(item.otherUser.state || item.otherUser.country) && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[#595551] dark:text-[#C2C9D0]">
                                {[item.otherUser.state, item.otherUser.country].filter(Boolean).join(', ')}
                                {item.otherUser.regionVerified && (
                                  <ShieldCheck
                                    className="h-3 w-3 text-emerald-600 dark:text-[#7ED4B4]"
                                    aria-label="Region verified"
                                  />
                                )}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-[#595551] dark:text-[#C2C9D0]">
                            {item.otherUser.goalsText}
                          </p>
                          {item.sharedGoal && <p className="mt-2 font-medium text-sm">
                            {item.sharedGoal.status==='completed'?'✓ Completed':'Weekly goal'} · {item.sharedGoal.title}
                          </p>}
                          {item.matchReason && (
                            <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-[#924329] dark:text-[#FF997C]">
                              <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{item.matchReason}</span>
                            </p>
                          )}
                          {item.sharedInterests && item.sharedInterests.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {item.sharedInterests.slice(0, 3).map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full border border-[#924329]/12 bg-[#FFFBF5]/85 px-2.5 py-0.5 text-[11px] font-medium text-[#202527] dark:border-[#DED2C7]/12 dark:bg-white/10 dark:text-[#FFF7EA]"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/messages${item.conversationId ? `?c=${encodeURIComponent(item.conversationId)}` : ''}`,
                          )
                        }
                        className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-full border border-[#924329]/25 bg-[#924329]/12 px-4 text-xs font-semibold text-[#924329] transition hover:bg-[#924329]/20 dark:border-[#FF997C]/35 dark:bg-[#FF997C]/15 dark:text-[#FF997C]"
                      >
                        <MessageCircle className="h-4 w-4" />
                        Message
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Outgoing */}
            {outgoing.length > 0 && (
              <section>
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                  Sent Requests ({outgoing.length})
                </h2>
                <div className="space-y-3">
                  {outgoing.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex items-center justify-between gap-4 rounded-2xl border border-[#924329]/15 p-4 dark:border-[#DED2C7]/14"
                    >
                      <div className="flex items-center gap-3">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <span className="block text-sm font-medium text-[#202527] dark:text-[#FFF7EA]">
                            {item.otherUser.displayName}
                          </span>
                          {(item.otherUser.state || item.otherUser.country) && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#595551] dark:text-[#C2C9D0]">
                              {[item.otherUser.state, item.otherUser.country].filter(Boolean).join(', ')}
                              {item.otherUser.regionVerified && (
                                <ShieldCheck
                                  className="h-3 w-3 text-emerald-600 dark:text-[#7ED4B4]"
                                  aria-label="Region verified"
                                />
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleWithdraw(item.id)}
                        className="min-h-[38px] rounded-full border border-[#924329]/18 px-3.5 text-xs text-[#595551] hover:text-[#C94A5A] dark:border-[#DED2C7]/15 dark:text-[#C2C9D0] dark:hover:text-rose-300"
                      >
                        Withdraw
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
