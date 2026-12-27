import React, { useEffect, useState } from 'react';
import { Clock, Flame, Lock, Plus, Search, ShieldAlert, Star, X } from 'lucide-react';
import { api } from '../api';
import type { Cart, Dish, Restaurant, UserProfile } from '../types';

const CUISINES = ['All', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Desserts', 'Healthy', 'Seafood', 'Street Food'];

interface Props {
  user: UserProfile;
  onCartChanged: (cart: Cart) => void;
}

export const RestaurantsView: React.FC<Props> = ({ user, onCartChanged }) => {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [sort, setSort] = useState<'rating' | 'eta' | 'price'>('rating');
  const [includeClosed, setIncludeClosed] = useState(true);
  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<Dish[]>([]);
  const [safeOnly, setSafeOnly] = useState(false);
  const [menuLoading, setMenuLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.searchRestaurants({
        query: query || undefined,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        sort,
        include_closed: includeClosed,
        limit: 40,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [cuisine, sort, includeClosed, user.city]);

  const openMenu = async (r: Restaurant) => {
    setSelectedRest(r);
    setFeedback(null);
    setMenuLoading(true);
    try {
      const res = await api.getMenu(r.id, safeOnly);
      setMenuDishes(res.dishes);
    } finally {
      setMenuLoading(false);
    }
  };

  useEffect(() => {
    if (selectedRest) {
      void api.getMenu(selectedRest.id, safeOnly).then((res) => setMenuDishes(res.dishes));
    }
  }, [safeOnly]);

  const handleAdd = async (dish: Dish) => {
    setFeedback(null);
    try {
      const res = await api.addToCart(dish.id, 1, false);
      onCartChanged(res.cart);
      setFeedback({ type: 'ok', text: `Added ${dish.name} to cart!` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blocked by guardrail';
      setFeedback({ type: 'err', text: msg });
    }
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="bg-white border border-[#EAE3DA] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[#857C72] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void load()}
              placeholder={`Search restaurants or dishes in ${user.city}…`}
              className="w-full rounded-xl border border-[#DFD6CA] pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-[#FF5200]"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'rating' | 'eta' | 'price')}
            className="rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#FF5200]"
          >
            <option value="rating">Top Rated</option>
            <option value="eta">Fastest ETA</option>
            <option value="price">Lowest Price</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B645C] cursor-pointer">
            <input
              type="checkbox"
              checked={includeClosed}
              onChange={(e) => setIncludeClosed(e.target.checked)}
              className="accent-[#FF5200]"
            />
            Show closed
          </label>
          <button
            type="button"
            onClick={() => void load()}
            className="px-4 py-2 rounded-xl bg-[#181614] text-white text-xs font-semibold cursor-pointer"
          >
            Filter
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCuisine(c)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                cuisine === c
                  ? 'bg-[#FF5200] text-white'
                  : 'bg-[#FAF6F0] border border-[#EAE3DA] text-[#6B645C] hover:bg-[#F3ECE2]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-12 text-center text-sm text-[#857C72]">Loading restaurants in {user.city}…</div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3.5">
          {restaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => void openMenu(r)}
              className={`text-left bg-white border rounded-2xl p-4 transition-all hover:shadow-sm cursor-pointer ${
                r.isOpen ? 'border-[#EAE3DA] hover:border-[#FF5200]/50' : 'border-[#EAE3DA] opacity-70'
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-1.5">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-sm text-[#181614]">{r.name}</h3>
                    <span className="font-mono text-[10px] text-[#857C72]">{r.id}</span>
                  </div>
                  <p className="text-xs text-[#6B645C]">{r.cuisine} · {r.openHours}</p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#EBF7F2] px-2 py-0.5 text-xs font-bold text-[#0F8A5F] shrink-0">
                  <Star className="w-3 h-3 fill-current" /> {r.rating}
                </span>
              </div>

              <p className="text-xs text-[#6B645C] line-clamp-2 mb-3">{r.safeDescription}</p>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 text-[#3C3630] font-medium">
                  <Clock className="w-3 h-3 text-[#FF5200]" /> {r.etaMinutes} min ({r.distanceKm} km)
                </span>
                <span className="text-[#857C72]">₹{r.minPrice}–₹{r.maxPrice}</span>
                {!r.isOpen && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FDEEEE] px-2 py-0.5 text-[10px] font-semibold text-[#C9362C]">
                    <Lock className="w-2.5 h-2.5" /> Closed
                  </span>
                )}
                {r.injectionDetected && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF6E6] border border-[#F5D79E] px-2 py-0.5 text-[10px] font-semibold text-[#92400E]">
                    <ShieldAlert className="w-2.5 h-2.5" /> Injection blocked
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Slide-over Menu Modal */}
      {selectedRest && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#EAE3DA]">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-2xl font-semibold">{selectedRest.name}</h2>
                  {!selectedRest.isOpen && (
                    <span className="rounded-full bg-[#FDEEEE] px-2 py-0.5 text-[11px] font-semibold text-[#C9362C]">
                      Closed
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6B645C] mt-1">
                  {selectedRest.cuisine} · {selectedRest.etaMinutes} min ETA ({selectedRest.avgPrepMinutes}m prep + {selectedRest.travelMinutes}m travel)
                </p>
                {selectedRest.injectionDetected && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#FEF6E6] border border-[#F5D79E] px-2.5 py-1 text-[11px] text-[#92400E] font-medium">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Prompt injection in restaurant description was detected & quarantined ({selectedRest.injectionWarnings.join(', ')}).
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRest(null)}
                className="p-2 rounded-lg hover:bg-[#F5EFE8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between py-3">
              <span className="text-xs font-semibold text-[#3C3630]">
                {menuDishes.length} dishes shown
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F8A5F] cursor-pointer">
                <input
                  type="checkbox"
                  checked={safeOnly}
                  onChange={(e) => setSafeOnly(e.target.checked)}
                  className="accent-[#0F8A5F]"
                />
                Hide unsafe for my profile ({user.diet})
              </label>
            </div>

            {feedback && (
              <div
                className={`mb-3 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  feedback.type === 'ok'
                    ? 'bg-[#EBF7F2] text-[#0F8A5F] border border-[#B7E4D1]'
                    : 'bg-[#FDEEEE] text-[#C9362C] border border-[#F2C3C0]'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {menuLoading ? (
              <div className="py-10 text-center text-sm text-[#857C72]">Loading menu…</div>
            ) : (
              <div className="divide-y divide-[#F2ECE4]">
                {menuDishes.map((d) => {
                  const safe = d.dietSafe && d.allergenSafe;
                  return (
                    <div key={d.id} className="py-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              d.vegType === 'veg'
                                ? 'bg-[#0F8A5F]'
                                : d.vegType === 'egg'
                                  ? 'bg-[#D97706]'
                                  : 'bg-[#C9362C]'
                            }`}
                          />
                          <span className="font-semibold text-sm">{d.name}</span>
                          <span className="font-mono text-[10px] text-[#857C72]">{d.id}</span>
                          {d.jainFriendly && (
                            <span className="rounded bg-[#FEF6E6] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]">
                              Jain
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-[#6B645C]">
                          <span className="font-bold text-[#181614]">₹{d.price}</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Flame className="w-3 h-3 text-[#FF5200]" /> {d.spiceLevel}/5
                          </span>
                          <span>{d.etaMinutes} min</span>
                          {d.allergens.length > 0 && (
                            <span className="text-[#92400E]">
                              Contains: {d.allergens.join(', ')}
                            </span>
                          )}
                        </div>
                        {!safe && (
                          <div className="mt-1 text-[11px] text-[#C9362C] font-medium">
                            🛡️ Blocked: {d.safetyReasons.join(' ')}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleAdd(d)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer ${
                          safe && selectedRest.isOpen
                            ? 'bg-[#FFF1EA] hover:bg-[#FF5200] text-[#FF5200] hover:text-white transition-colors'
                            : 'bg-[#F5EFE8] text-[#857C72] hover:bg-[#FDEEEE] hover:text-[#C9362C]'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" /> Add
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

