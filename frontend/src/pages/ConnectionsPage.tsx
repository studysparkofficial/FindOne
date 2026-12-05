import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, MessageCircle, UserCheck, Users, X } from 'lucide-react';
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
  const [accepted, setAccepted] = useState<ConnectionItem[]>(cachedConnections.accepted);
  const [loading, setLoading] = useState(
    cachedConnections.accepted.length === 0 &&
      cachedConnections.incoming.length === 0 &&
      cachedConnections.outgoing.length === 0,
  );
  const [error, setError] = useState<string | null>(null);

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
        <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF]">
          Connections
        </h1>
        <p className="mt-1 text-sm text-[#5A5B70] dark:text-[#85869C]">
          Mutual-consent connections built on shared ambitions.
        </p>

        {error && (
          <div className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-8 space-y-4">
            {[1, 2].map((i) => (
              <div key={i} className="glass-panel h-24 animate-pulse rounded-2xl" />
            ))}
          </div>
        ) : (
          <div className="mt-8 space-y-8">
            {/* Incoming */}
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                <UserCheck className="h-4 w-4 text-[#B9A4FA]" />
                Incoming Requests ({incoming.length})
              </h2>
              {incoming.length === 0 ? (
                <p className="text-sm text-[#85869C]">No pending incoming requests.</p>
              ) : (
                <div className="space-y-3">
                  {incoming.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex flex-col justify-between gap-4 rounded-2xl border border-black/10 p-5 dark:border-white/10 sm:flex-row sm:items-center"
                    >
                      <div className="flex items-start gap-3.5">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="md"
                        />
                        <div>
                          <h3 className="font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                            {item.otherUser.displayName}
                          </h3>
                          <p className="mt-0.5 line-clamp-2 text-xs text-[#5A5B70] dark:text-[#85869C]">
                            {item.introMessage || item.otherUser.goalsText}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => handleDecline(item.id)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-black/10 px-4 text-xs font-medium text-[#85869C] hover:text-[#F4EFFF] dark:border-white/10"
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAccept(item.id)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#B9A4FA] px-4 text-xs font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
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
              <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                <Users className="h-4 w-4 text-[#B9A4FA]" />
                Your Connections ({accepted.length})
              </h2>
              {accepted.length === 0 ? (
                <p className="text-sm text-[#85869C]">
                  Once you and someone else connect, they will appear here.
                </p>
              ) : (
                <div className="space-y-3">
                  {accepted.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex items-center justify-between gap-4 rounded-2xl border border-black/10 p-5 dark:border-white/10"
                    >
                      <div className="flex items-center gap-3.5">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="md"
                        />
                        <div>
                          <h3 className="font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                            {item.otherUser.displayName}
                          </h3>
                          <p className="mt-0.5 line-clamp-1 text-xs text-[#5A5B70] dark:text-[#85869C]">
                            {item.otherUser.goalsText}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/messages${item.conversationId ? `?c=${encodeURIComponent(item.conversationId)}` : ''}`,
                          )
                        }
                        className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-full bg-[#B9A4FA]/15 px-4 text-xs font-semibold text-[#7C5DFA] hover:bg-[#B9A4FA]/25 dark:text-[#B9A4FA]"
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
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                  Sent Requests ({outgoing.length})
                </h2>
                <div className="space-y-3">
                  {outgoing.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel flex items-center justify-between gap-4 rounded-2xl border border-black/10 p-4 dark:border-white/10"
                    >
                      <div className="flex items-center gap-3">
                        <GeneratedAvatar
                          name={item.otherUser.displayName}
                          avatarUrl={item.otherUser.avatarUrl}
                          size="sm"
                        />
                        <span className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                          {item.otherUser.displayName}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleWithdraw(item.id)}
                        className="min-h-[38px] rounded-full border border-black/10 px-3.5 text-xs text-[#85869C] hover:text-rose-300 dark:border-white/10"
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
