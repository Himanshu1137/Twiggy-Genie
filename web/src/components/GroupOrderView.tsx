import React, { useEffect, useState } from 'react';
import { Check, Copy, Plus, ShoppingBag, Users } from 'lucide-react';
import { api } from '../api';
import type { Cart, Dish, GroupOrder, Restaurant } from '../types';

interface Props {
  onCartImported: (cart: Cart) => void;
  initialJoinCode?: string | null;
}

export const GroupOrderView: React.FC<Props> = ({ onCartImported, initialJoinCode }) => {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedRestId, setSelectedRestId] = useState('');
  const [title, setTitle] = useState('');
  const [groups, setGroups] = useState<GroupOrder[]>([]);
  const [joinCode, setJoinCode] = useState(initialJoinCode || '');
  const [activeGroup, setActiveGroup] = useState<GroupOrder | null>(null);
  const [groupMenu, setGroupMenu] = useState<Dish[]>([]);
  const [friendName, setFriendName] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void api.searchRestaurants({ include_closed: false, limit: 20 }).then((r) => {
      setRestaurants(r.restaurants);
      if (r.restaurants[0]) setSelectedRestId(r.restaurants[0].id);
    });
    void api.listGroupOrders().then((r) => setGroups(r.groupOrders)).catch(() => {});
    if (initialJoinCode) {
      void loadGroup(initialJoinCode);
    }
  }, [initialJoinCode]);

  const loadGroup = async (code: string) => {
    setMsg('');
    try {
      const res = await api.getGroupOrder(code.trim().toUpperCase());
      setActiveGroup(res.group);
      const menu = await api.getMenu(res.group.restaurantId, false);
      setGroupMenu(menu.dishes.slice(0, 12));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Group order not found');
    }
  };

  const handleCreate = async () => {
    if (!selectedRestId) return;
    setMsg('');
    const res = await api.createGroupOrder(selectedRestId, title || undefined);
    setGroups((prev) => [res.group, ...prev]);
    setActiveGroup(res.group);
    setTitle('');
    const menu = await api.getMenu(res.group.restaurantId, false);
    setGroupMenu(menu.dishes.slice(0, 12));
  };

  const handleAddFriendItem = async (dish: Dish) => {
    if (!activeGroup) return;
    setMsg('');
    try {
      const res = await api.addGroupOrderItem(activeGroup.code, {
        participantName: friendName || 'Friend',
        dishId: dish.id,
        quantity: 1,
      });
      setActiveGroup(res.group);
      setGroups((prev) => prev.map((g) => (g.code === res.group.code ? res.group : g)));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not add item');
    }
  };

  const handleImport = async (code: string) => {
    setMsg('');
    try {
      const res = await api.importGroupOrder(code);
      onCartImported(res.cart);
      setMsg(`Imported ${res.importedCount} item(s) into your live cart!`);
      setActiveGroup(res.group);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not import group order');
    }
  };

  const copyLink = (code: string) => {
    const url = `${window.location.origin}/?group=${code}`;
    void navigator.clipboard.writeText(url);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1800);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#EAE3DA] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-[#FF5200]" />
          <h2 className="font-display text-lg font-semibold">Group Orders (Bonus)</h2>
        </div>
        <p className="text-xs text-[#6B645C]">
          Start a shared link so friends can add their dishes from one restaurant, then import everything into your cart for preview & confirmation.
        </p>

        <div className="grid sm:grid-cols-3 gap-2.5">
          <select
            value={selectedRestId}
            onChange={(e) => setSelectedRestId(e.target.value)}
            className="rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm bg-white"
          >
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.cuisine})
              </option>
            ))}
          </select>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Friday Team Lunch"
            className="rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => void handleCreate()}
            className="rounded-xl bg-[#FF5200] hover:bg-[#E04700] text-white text-xs font-semibold py-2 px-4 cursor-pointer"
          >
            Create Group Link
          </button>
        </div>

        <div className="pt-3 border-t border-[#F2ECE4] flex items-center gap-2">
          <input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="Have a code? e.g. A1B2C3"
            className="rounded-xl border border-[#DFD6CA] px-3 py-1.5 text-xs font-mono flex-1"
          />
          <button
            type="button"
            onClick={() => void loadGroup(joinCode)}
            className="rounded-xl bg-[#181614] text-white text-xs font-semibold px-4 py-1.5 cursor-pointer"
          >
            Open Group
          </button>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl bg-[#EBF7F2] border border-[#B7E4D1] px-4 py-2.5 text-xs text-[#0F8A5F] font-medium">
          {msg}
        </div>
      )}

      {activeGroup && (
        <div className="bg-white border border-[#EAE3DA] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-base">{activeGroup.title}</h3>
              <p className="text-xs text-[#6B645C]">
                {activeGroup.restaurantName} · Code:{' '}
                <span className="font-mono font-bold text-[#FF5200]">{activeGroup.code}</span> ·{' '}
                {activeGroup.status}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyLink(activeGroup.code)}
                className="px-3 py-1.5 rounded-lg border border-[#DFD6CA] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedCode === activeGroup.code ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode === activeGroup.code ? 'Copied link' : 'Share link'}
              </button>
              <button
                type="button"
                onClick={() => void handleImport(activeGroup.code)}
                className="px-3 py-1.5 rounded-lg bg-[#0F8A5F] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" /> Import to Cart (₹{activeGroup.total})
              </button>
            </div>
          </div>

          {activeGroup.items.length > 0 && (
            <div className="rounded-xl bg-[#FAF6F0] p-3 space-y-1.5">
              {activeGroup.items.map((i) => (
                <div key={i.id} className="flex items-center justify-between text-xs">
                  <span>
                    <strong className="text-[#181614]">{i.participantName}</strong> added{' '}
                    {i.quantity}× {i.dishName}
                  </span>
                  <span className="font-semibold">₹{i.lineTotal}</span>
                </div>
              ))}
            </div>
          )}

          {activeGroup.status === 'OPEN' && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  placeholder="Your name (e.g. Priya)"
                  className="rounded-xl border border-[#DFD6CA] px-3 py-1.5 text-xs w-48"
                />
                <span className="text-xs text-[#857C72]">Pick a dish to add to the shared cart:</span>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {groupMenu.map((d) => (
                  <div
                    key={d.id}
                    className="border border-[#EAE3DA] rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{d.name}</div>
                      <div className="text-[11px] text-[#857C72]">₹{d.price}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAddFriendItem(d)}
                      className="px-2.5 py-1 rounded-lg bg-[#FFF1EA] text-[#FF5200] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {groups.length > 0 && (
        <div className="grid sm:grid-cols-2 gap-3">
          {groups.map((g) => (
            <button
              key={g.code}
              type="button"
              onClick={() => void loadGroup(g.code)}
              className="text-left bg-white border border-[#EAE3DA] rounded-xl p-3.5 hover:border-[#FF5200]/50 cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{g.title}</span>
                <span className="font-mono text-[10px] text-[#FF5200]">{g.code}</span>
              </div>
              <div className="text-xs text-[#6B645C] mt-0.5">
                {g.restaurantName} · {g.items.length} item(s) · ₹{g.total}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

