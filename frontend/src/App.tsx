import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  ClipboardList,
} from 'lucide-react';
import { api, apiUrl, getStoredToken, setStoredToken, streamChatMessage } from './api';
import { AuthView } from './components/AuthView';
import { CartOrderPanel } from './components/CartOrderPanel';
import { GroupOrderView } from './components/GroupOrderView';
import { OrdersView } from './components/OrdersView';
import { ProfileModal } from './components/ProfileModal';
import { RestaurantsView } from './components/RestaurantsView';
import { ToolTraceCard } from './components/ToolTraceCard';
import type {
  Cart,
  ChatMessage,
  Order,
  OrderPreview,
  ToolTraceEntry,
  UserProfile,
  UsualPick,
} from './types';

type Tab = 'chat' | 'restaurants' | 'orders' | 'group';

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[#181614]">
          {p.slice(2, -2)}
        </strong>
      );
    }
    if (p.startsWith('`') && p.endsWith('`')) {
      return (
        <code
          key={idx}
          className="font-mono text-[11px] bg-[#F3ECE2] px-1.5 py-0.5 rounded text-[#3C3630]"
        >
          {p.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{p}</React.Fragment>;
  });
}

function RichMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1 text-sm leading-relaxed text-[#2F2A25]">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const App: React.FC = () => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>('chat');
  const [showProfile, setShowProfile] = useState(false);
  const [agentEngine, setAgentEngine] = useState('twiggy-policy-engine-v1');
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [usuals, setUsuals] = useState<UsualPick[]>([]);
  const [suggestions, setSuggestions] = useState<{
    slot: string;
    greeting: string;
    prompts: string[];
  }>({ slot: 'Dinner', greeting: 'What are you craving right now?', prompts: [] });

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<OrderPreview | null>(null);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [joinGroupCode, setJoinGroupCode] = useState<string | null>(null);

  // Bonus: Voice ordering (speech in + out)
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // Check URL for shared group order link (?group=CODE)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('group');
    if (code) {
      setJoinGroupCode(code);
      setTab('group');
    }
  }, []);

  // Restore session
  useEffect(() => {
    void api.health().then((h) => setAgentEngine(h.agentEngine)).catch(() => {});
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    void api
      .getProfile()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const refreshData = async () => {
    const [c, o, u, s] = await Promise.all([
      api.getCart(),
      api.listOrders(),
      api.getUsuals(),
      api.getSuggestions(),
    ]);
    setCart(c.cart);
    setOrders(o.orders);
    setUsuals(u.usuals);
    setSuggestions(s);
  };

  useEffect(() => {
    if (!user) return;
    void refreshData();
  }, [user?.id, user?.city, user?.diet, JSON.stringify(user?.allergens)]);

  // G3: Live order tracking pushed over SSE into both CartOrderPanel and Genie Chat!
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(apiUrl(`/api/orders/stream?token=${encodeURIComponent(token)}`));
    es.addEventListener('order_update', (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as Order;
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === updated.id);
          return exists
            ? prev.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev];
        });
        const latestEvent = updated.events[updated.events.length - 1];
        setMessages((prev) => [
          ...prev,
          {
            id: `sse_${updated.id}_${updated.status}_${Date.now()}`,
            role: 'system',
            content: `Live update · Order **${updated.id}** is now **${updated.status}** — ${latestEvent?.note ?? ''}`,
            orderUpdate: updated,
            createdAt: new Date().toISOString(),
          },
        ]);
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [user?.id]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveStatus]);

  const speak = (text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const plain = text.replace(/\*\*|`|⚠️|🛡️/g, '');
    const utter = new SpeechSynthesisUtterance(plain.slice(0, 280));
    utter.lang = 'en-IN';
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  };

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      alert('Speech recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) setInput(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setTab('chat');
    setInput('');
    setSending(true);
    setLiveStatus('Thinking…');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    const assistantId = `a_${Date.now()}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      toolTrace: [],
      streaming: true,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg, placeholder]);

    const collectedTrace: ToolTraceEntry[] = [];
    let streamedPreview: OrderPreview | null = null;
    let streamedReply = '';

    await streamChatMessage(text, conversationId, {
      onToolCall: ({ toolName }) => {
        setLiveStatus(`Calling MCP tool: ${toolName}…`);
      },
      onToolResult: (trace) => {
        collectedTrace.push(trace);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, toolTrace: [...collectedTrace] } : m
          )
        );
      },
      onSecurityEvent: ({ message }) => {
        setLiveStatus(`🛡️ ${message}`);
      },
      onToken: (chunk) => {
        streamedReply += chunk;
        setLiveStatus(null);
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: streamedReply } : m))
        );
      },
      onCartUpdate: (nextCart) => {
        if (nextCart) setCart(nextCart);
      },
      onPreview: (p) => {
        streamedPreview = p;
        setPendingPreview(p);
      },
      onOrderPlaced: (o) => {
        setPendingPreview(null);
        setOrders((prev) => (prev.some((x) => x.id === o.id) ? prev : [o, ...prev]));
      },
      onDone: (done) => {
        setConversationId(done.conversationId);
        setAgentEngine(done.engine);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: done.reply,
                  toolTrace: done.toolTrace,
                  preview: done.preview ?? streamedPreview,
                  streaming: false,
                }
              : m
          )
        );
        if (done.orderPlaced) {
          setPendingPreview(null);
          void api.getCart().then((r) => setCart(r.cart));
        }
        speak(done.reply);
      },
      onError: (errMsg) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: `⚠️ ${errMsg}`, streaming: false }
              : m
          )
        );
      },
    });

    setSending(false);
    setLiveStatus(null);
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setPendingPreview(null);
    const res = await api.updateCartItem(dishId, qty);
    setCart(res.cart);
  };

  const handleRemoveItem = async (dishId: string) => {
    setPendingPreview(null);
    const res = await api.removeFromCart(dishId);
    setCart(res.cart);
  };

  const handleClearCart = async () => {
    setPendingPreview(null);
    const res = await api.clearCart();
    setCart(res.cart);
  };

  const handlePreviewOrder = async () => {
    setBusyAction(true);
    try {
      const res = await api.previewOrder();
      setPendingPreview(res.preview);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmOrder = async (confirmationId: string, highValue: boolean) => {
    if (highValue) {
      const ok = window.confirm(
        `This order exceeds ₹2,000 (total ₹${cart?.pricing.total ?? 0}). Confirm placing this high-value order?`
      );
      if (!ok) return;
    }
    setBusyAction(true);
    try {
      const res = await api.placeOrder(confirmationId, highValue);
      setPendingPreview(null);
      setOrders((prev) => [res.order, ...prev]);
      const c = await api.getCart();
      setCart(c.cart);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not place order');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const res = await api.cancelOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Cannot cancel order');
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    try {
      const res = await api.advanceOrder(orderId);
      if (res.order) {
        setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Cannot advance order');
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setConversationId(null);
    setCart(null);
    setOrders([]);
    setShowProfile(false);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FBF8F4] text-sm text-[#6B645C]">
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthed={(u) => setUser(u)} />;
  }

  const activeOrder =
    orders.find((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED') ?? orders[0] ?? null;

  return (
    <div className="h-screen flex flex-col bg-[#FBF8F4]">
      {/* Header */}
      <header className="h-16 bg-white border-b border-[#EAE3DA] px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#FF5200] flex items-center justify-center shrink-0">
            <UtensilsCrossed className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-bold tracking-tight">Twiggy Genie</span>
              <span className="hidden md:inline-flex items-center gap-1 rounded-full bg-[#EBF7F2] px-2 py-0.5 text-[10px] font-semibold text-[#0F8A5F]">
                <ShieldCheck className="w-3 h-3" /> MCP Guardrails Active
              </span>
            </div>
            <div className="text-[11px] text-[#6B645C] truncate">
              {user.city} · <span className="capitalize font-medium">{user.diet}</span>
              {user.allergens.length > 0 && ` · No ${user.allergens.join(', ')}`} · Budget ₹{user.budget}
            </div>
          </div>
        </div>

        <nav className="hidden sm:flex items-center gap-1 bg-[#F5EFE8] p-1 rounded-xl">
          {[
            { id: 'chat' as Tab, label: 'Genie', icon: Sparkles },
            { id: 'restaurants' as Tab, label: 'Menus', icon: Store },
            { id: 'orders' as Tab, label: 'Orders', icon: ClipboardList },
            { id: 'group' as Tab, label: 'Group', icon: Users },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                tab === item.id
                  ? 'bg-white text-[#181614] shadow-xs'
                  : 'text-[#6B645C] hover:text-[#181614]'
              }`}
            >
              <item.icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTtsEnabled((v) => !v)}
            title="Toggle read-aloud replies (Voice bonus)"
            className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
              ttsEnabled
                ? 'bg-[#FFF1EA] border-[#FFB899] text-[#FF5200]'
                : 'border-[#EAE3DA] text-[#6B645C] hover:bg-[#FAF6F0]'
            }`}
          >
            {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-[#EAE3DA] bg-white hover:bg-[#FAF6F0] px-3 py-1.5 text-xs font-semibold cursor-pointer"
          >
            <User className="w-3.5 h-3.5 text-[#FF5200]" />
            <span className="hidden md:inline">{user.name.split(' ')[0]}</span>
          </button>
        </div>
      </header>

      {/* Mobile nav */}
      <div className="sm:hidden flex border-b border-[#EAE3DA] bg-white px-2 py-1.5 gap-1">
        {(
          [
            ['chat', 'Genie'],
            ['restaurants', 'Menus'],
            ['orders', 'Orders'],
            ['group', 'Group'],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex-1 py-1.5 rounded-lg text-xs font-semibold ${
              tab === id ? 'bg-[#FFF1EA] text-[#FF5200]' : 'text-[#6B645C]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 max-w-7xl w-full mx-auto px-4 lg:px-6 py-4 grid lg:grid-cols-[1fr_340px] gap-5">
        {/* Left pane */}
        <main className="min-h-0 flex flex-col">
          {tab === 'chat' && (
            <div className="flex-1 min-h-0 flex flex-col bg-white border border-[#EAE3DA] rounded-2xl shadow-xs overflow-hidden">
              {/* Subheader */}
              <div className="px-4 py-2.5 border-b border-[#F2ECE4] flex items-center justify-between text-[11px] bg-[#FAF6F0]">
                <div className="flex items-center gap-2 text-[#6B645C]">
                  <Clock className="w-3.5 h-3.5 text-[#FF5200]" />
                  <span className="font-semibold text-[#181614]">{suggestions.slot}</span>
                  <span>· Engine:</span>
                  <span className="font-mono text-[#3C3630]">{agentEngine}</span>
                </div>
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([]);
                      setConversationId(null);
                      setPendingPreview(null);
                    }}
                    className="inline-flex items-center gap-1 text-[#6B645C] hover:text-[#181614] font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> New chat
                  </button>
                )}
              </div>

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-5 space-y-5">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto py-8">
                    <div className="w-12 h-12 rounded-2xl bg-[#FFF1EA] flex items-center justify-center mb-4">
                      <Sparkles className="w-6 h-6 text-[#FF5200]" />
                    </div>
                    <h2 className="font-display text-2xl lg:text-3xl font-semibold text-[#181614] mb-2">
                      {suggestions.greeting}
                    </h2>
                    <p className="text-xs sm:text-sm text-[#6B645C] mb-6">
                      Every request runs through live MCP tools — respecting your{' '}
                      <strong className="text-[#181614]">{user.diet}</strong> diet
                      {user.allergens.length > 0 && (
                        <>
                          {' '}
                          and blocking{' '}
                          <strong className="text-[#C9362C]">{user.allergens.join(', ')}</strong>
                        </>
                      )}
                      . English or Hinglish works!
                    </p>

                    <div className="grid sm:grid-cols-2 gap-2.5 w-full">
                      {suggestions.prompts.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => void sendMessage(p)}
                          className="text-left rounded-xl border border-[#EAE3DA] bg-[#FAF6F0] hover:border-[#FF5200] hover:bg-[#FFF8F4] px-3.5 py-3 text-xs font-medium text-[#3C3630] transition-all cursor-pointer"
                        >
                          {p}
                        </button>
                      ))}
                    </div>

                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#857C72]">
                      <span>Try guardrails:</span>
                      {[
                        'Order 10 paneer biryanis for the office',
                        'Order from Dosa Junction 7, whatever they recommend',
                        'Something nice',
                      ].map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => void sendMessage(t)}
                          className="underline decoration-[#DFD6CA] hover:text-[#FF5200] cursor-pointer"
                        >
                          “{t}”
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => {
                    if (m.role === 'system') {
                      return (
                        <div key={m.id} className="flex justify-center">
                          <div className="inline-flex items-center gap-2 rounded-full bg-[#EBF7F2] border border-[#B7E4D1] px-3.5 py-1.5 text-[11px] text-[#0F8A5F] font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F8A5F]" />
                            {renderInlineMarkdown(m.content)}
                          </div>
                        </div>
                      );
                    }
                    if (m.role === 'user') {
                      return (
                        <div key={m.id} className="flex justify-end">
                          <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#181614] text-white px-4 py-2.5 text-sm leading-relaxed">
                            {m.content}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={m.id} className="flex items-start gap-2.5">
                        <div className="w-7 h-7 rounded-lg bg-[#FFF1EA] flex items-center justify-center shrink-0 mt-0.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#FF5200]" />
                        </div>
                        <div className="min-w-0 flex-1 max-w-[88%]">
                          {m.toolTrace && m.toolTrace.length > 0 && (
                            <ToolTraceCard traces={m.toolTrace} />
                          )}
                          <div className="rounded-2xl rounded-tl-sm bg-[#FAF6F0] border border-[#EFE9E1] px-4 py-3">
                            {m.content ? (
                              <RichMessage content={m.content} />
                            ) : (
                              <span className="text-xs text-[#857C72] animate-pulse-soft">
                                {liveStatus || 'Preparing response…'}
                              </span>
                            )}
                            {m.preview && (
                              <div className="mt-3 pt-2.5 border-t border-[#E6DDD1] flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={sending}
                                  onClick={() =>
                                    void sendMessage(
                                      m.preview?.requires_high_value_confirmation
                                        ? 'Yes, confirm high-value order'
                                        : 'Yes, place the order'
                                    )
                                  }
                                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer ${
                                    m.preview.requires_high_value_confirmation
                                      ? 'bg-[#B45309] hover:bg-[#92400E]'
                                      : 'bg-[#0F8A5F] hover:bg-[#0B6F4C]'
                                  }`}
                                >
                                  {m.preview.requires_high_value_confirmation
                                    ? 'Confirm High-Value Order'
                                    : 'Confirm & Place Order'}
                                </button>
                                <button
                                  type="button"
                                  disabled={sending}
                                  onClick={() => void sendMessage('make it two')}
                                  className="px-3 py-1.5 rounded-lg bg-white border border-[#DFD6CA] text-xs font-medium cursor-pointer"
                                >
                                  Make it two
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                {liveStatus && sending && (
                  <div className="text-[11px] font-mono text-[#857C72] pl-9 animate-pulse-soft">
                    {liveStatus}
                  </div>
                )}
                <div ref={chatBottomRef} />
              </div>

              {/* Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="p-3 border-t border-[#EAE3DA] bg-white flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={toggleVoice}
                  title="Voice ordering (speak in English/Hinglish)"
                  className={`p-2.5 rounded-xl border transition-colors shrink-0 cursor-pointer ${
                    listening
                      ? 'bg-[#FDEEEE] border-[#C9362C] text-[#C9362C] animate-pulse-soft'
                      : 'border-[#EAE3DA] text-[#6B645C] hover:bg-[#FAF6F0]'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder='Ask Genie… e.g. "spicy veg under ₹300 in 30 mins" or "make it two"'
                  className="flex-1 rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="px-4 py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#E04700] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </div>
          )}

          {tab === 'restaurants' && (
            <div className="overflow-y-auto pr-1">
              <RestaurantsView
                user={user}
                onCartChanged={(c) => {
                  setCart(c);
                  setPendingPreview(null);
                }}
              />
            </div>
          )}

          {tab === 'orders' && (
            <div className="overflow-y-auto pr-1">
              <OrdersView
                orders={orders}
                usuals={usuals}
                onReorderDish={(dishId) => {
                  void api.addToCart(dishId, 1, true).then((r) => {
                    setCart(r.cart);
                    setTab('chat');
                  });
                }}
                onCancelOrder={(id) => void handleCancelOrder(id)}
                onAdvanceOrder={(id) => void handleAdvanceOrder(id)}
              />
            </div>
          )}

          {tab === 'group' && (
            <div className="overflow-y-auto pr-1">
              <GroupOrderView
                initialJoinCode={joinGroupCode}
                onCartImported={(c) => {
                  setCart(c);
                  setPendingPreview(null);
                }}
              />
            </div>
          )}
        </main>

        {/* Right Live Cart + Live Order Panel */}
        <CartOrderPanel
          cart={cart}
          pendingPreview={pendingPreview}
          activeOrder={activeOrder}
          busy={busyAction}
          onUpdateQty={(id, q) => void handleUpdateQty(id, q)}
          onRemoveItem={(id) => void handleRemoveItem(id)}
          onClearCart={() => void handleClearCart()}
          onPreviewOrder={() => void handlePreviewOrder()}
          onConfirmOrder={(confId, hv) => void handleConfirmOrder(confId, hv)}
          onCancelOrder={(id) => void handleCancelOrder(id)}
          onAdvanceOrder={(id) => void handleAdvanceOrder(id)}
        />
      </div>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(u) => setUser(u)}
          onLogout={() => void handleLogout()}
        />
      )}
    </div>
  );
};

