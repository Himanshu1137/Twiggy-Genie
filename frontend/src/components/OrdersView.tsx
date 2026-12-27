import React from 'react';
import { Clock, RotateCcw, Sparkles } from 'lucide-react';
import type { Order, UsualPick } from '../types';

interface Props {
  orders: Order[];
  usuals: UsualPick[];
  onReorderDish: (dishId: string) => void;
  onCancelOrder: (orderId: string) => void;
  onAdvanceOrder: (orderId: string) => void;
}

export const OrdersView: React.FC<Props> = ({
  orders,
  usuals,
  onReorderDish,
  onCancelOrder,
  onAdvanceOrder,
}) => {
  return (
    <div className="space-y-6">
      {usuals.length > 0 && (
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Sparkles className="w-4 h-4 text-[#FF5200]" />
            <h2 className="font-display text-lg font-semibold">Your Usual Picks</h2>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {usuals.map((u) => (
              <div
                key={u.dishId}
                className="bg-white border border-[#EAE3DA] rounded-2xl p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{u.dishName}</div>
                  <div className="text-xs text-[#6B645C] truncate">
                    {u.restaurantName} · ₹{u.price} · Ordered {u.orderCount}×
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onReorderDish(u.dishId)}
                  className="px-3 py-1.5 rounded-xl bg-[#FFF1EA] hover:bg-[#FF5200] text-[#FF5200] hover:text-white text-xs font-semibold shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Add
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="font-display text-lg font-semibold mb-3">Order History</h2>
        {orders.length === 0 ? (
          <div className="bg-white border border-[#EAE3DA] rounded-2xl p-10 text-center text-sm text-[#6B645C]">
            No orders yet. Ask Genie to place your first safe order!
          </div>
        ) : (
          <div className="space-y-3">
            {orders.map((o) => (
              <div key={o.id} className="bg-white border border-[#EAE3DA] rounded-2xl p-4">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{o.restaurantName}</span>
                      <span className="font-mono text-[10px] text-[#857C72]">{o.id}</span>
                    </div>
                    <div className="text-xs text-[#6B645C] mt-0.5 inline-flex items-center gap-2">
                      <Clock className="w-3 h-3" />
                      {new Date(o.createdAt).toLocaleString()} · ETA {o.etaMinutes} min
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      o.status === 'DELIVERED'
                        ? 'bg-[#EBF7F2] text-[#0F8A5F]'
                        : o.status === 'CANCELLED'
                          ? 'bg-[#FDEEEE] text-[#C9362C]'
                          : 'bg-[#FFF1EA] text-[#FF5200]'
                    }`}
                  >
                    {o.status}
                  </span>
                </div>

                <div className="text-xs text-[#3C3630] mb-3">
                  {o.items.map((i) => `${i.quantity}× ${i.dishName}`).join(' · ')} —{' '}
                  <span className="font-bold">₹{o.pricing.total}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {o.status !== 'DELIVERED' && o.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => onAdvanceOrder(o.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#EAE3DA] text-[11px] font-semibold cursor-pointer"
                    >
                      Advance Status
                    </button>
                  )}
                  {o.canCancel && (
                    <button
                      type="button"
                      onClick={() => onCancelOrder(o.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#F2C3C0] text-[#C9362C] text-[11px] font-semibold cursor-pointer"
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

