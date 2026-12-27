import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FastForward,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { Cart, Order, OrderPreview, OrderStatus } from '../types';

const STATUS_STEPS: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

interface Props {
  cart: Cart | null;
  pendingPreview: OrderPreview | null;
  activeOrder: Order | null;
  busy: boolean;
  onUpdateQty: (dishId: string, qty: number) => void;
  onRemoveItem: (dishId: string) => void;
  onClearCart: () => void;
  onPreviewOrder: () => void;
  onConfirmOrder: (confirmationId: string, highValue: boolean) => void;
  onCancelOrder: (orderId: string) => void;
  onAdvanceOrder: (orderId: string) => void;
}

export const CartOrderPanel: React.FC<Props> = ({
  cart,
  pendingPreview,
  activeOrder,
  busy,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onConfirmOrder,
  onCancelOrder,
  onAdvanceOrder,
}) => {
  const confId = pendingPreview?.confirmation_id ?? pendingPreview?.confirmationId;
  const requiresHighVal = Boolean(
    pendingPreview?.requires_high_value_confirmation ??
      pendingPreview?.requiresHighValueConfirmation ??
      cart?.requiresHighValueConfirmation
  );

  const activeIdx = activeOrder ? STATUS_STEPS.indexOf(activeOrder.status) : -1;

  return (
    <aside className="flex flex-col gap-4 h-full overflow-y-auto pb-4">
      {/* Live Cart Card */}
      <div className="bg-white border border-[#EAE3DA] rounded-2xl p-4 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#FF5200]" />
            <h2 className="font-semibold text-sm">Live Cart</h2>
            {cart && cart.itemCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#FFF1EA] text-[#FF5200] text-[10px] font-bold">
                {cart.itemCount}
              </span>
            )}
          </div>
          {cart && cart.itemCount > 0 && (
            <button
              type="button"
              onClick={onClearCart}
              className="text-[11px] font-medium text-[#857C72] hover:text-[#C9362C] inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Clear
            </button>
          )}
        </div>

        {!cart || cart.items.length === 0 ? (
          <div className="py-8 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#FAF6F0] flex items-center justify-center mx-auto mb-2.5">
              <ShoppingBag className="w-5 h-5 text-[#BDB4AA]" />
            </div>
            <p className="text-xs font-medium text-[#6B645C]">Your cart is empty</p>
            <p className="text-[11px] text-[#9A9186] mt-0.5">
              Ask Genie or browse menus to add safe dishes.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs pb-2 border-b border-[#F2ECE4]">
              <span className="font-semibold text-[#181614] truncate">{cart.restaurantName}</span>
              {cart.etaMinutes && (
                <span className="inline-flex items-center gap-1 text-[#0F8A5F] font-medium shrink-0">
                  <Clock className="w-3 h-3" /> ~{cart.etaMinutes}m
                </span>
              )}
            </div>

            <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
              {cart.items.map((item) => (
                <div key={item.dishId} className="flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          item.vegType === 'veg'
                            ? 'bg-[#0F8A5F]'
                            : item.vegType === 'egg'
                              ? 'bg-[#D97706]'
                              : 'bg-[#C9362C]'
                        }`}
                      />
                      <span className="font-medium text-[#181614] truncate">{item.dishName}</span>
                    </div>
                    <div className="text-[11px] text-[#857C72] mt-0.5 pl-3.5">
                      ₹{item.unitPrice} each · spice {item.spiceLevel}/5
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-[#EAE3DA] bg-[#FAF6F0]">
                      <button
                        type="button"
                        onClick={() =>
                          item.quantity > 1
                            ? onUpdateQty(item.dishId, item.quantity - 1)
                            : onRemoveItem(item.dishId)
                        }
                        className="p-1 hover:bg-[#EFE8DF] rounded-l-lg cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="px-2 font-semibold tabular-nums">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(item.dishId, item.quantity + 1)}
                        className="p-1 hover:bg-[#EFE8DF] rounded-r-lg cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="font-semibold tabular-nums w-12 text-right">
                      ₹{item.lineTotal}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[#F2ECE4] pt-2.5 space-y-1 text-xs text-[#6B645C]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">₹{cart.pricing.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span className="tabular-nums">
                  {cart.pricing.deliveryFee === 0 ? (
                    <span className="text-[#0F8A5F] font-semibold">FREE</span>
                  ) : (
                    `₹${cart.pricing.deliveryFee}`
                  )}
                </span>
              </div>
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span className="tabular-nums">₹{cart.pricing.taxes}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-[#181614] pt-1.5 border-t border-[#F2ECE4]">
                <span>Total</span>
                <span className="tabular-nums">₹{cart.pricing.total}</span>
              </div>
            </div>

            {cart.warnings.length > 0 && (
              <div className="space-y-1.5">
                {cart.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="rounded-lg bg-[#FEF6E6] border border-[#F5D79E] px-2.5 py-2 text-[11px] text-[#92400E] flex items-start gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {confId ? (
              <div className="space-y-2 pt-1">
                <div className="rounded-lg bg-[#FAF6F0] border border-[#EAE3DA] px-2.5 py-1.5 flex items-center justify-between text-[10px]">
                  <span className="text-[#6B645C] font-medium">Confirmation ID</span>
                  <span className="font-mono font-semibold text-[#181614]">{confId}</span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirmOrder(confId, requiresHighVal)}
                  className={`w-full py-2.5 rounded-xl font-semibold text-xs text-white transition-colors cursor-pointer disabled:opacity-60 ${
                    requiresHighVal
                      ? 'bg-[#B45309] hover:bg-[#92400E]'
                      : 'bg-[#0F8A5F] hover:bg-[#0B6F4C]'
                  }`}
                >
                  {requiresHighVal
                    ? `Confirm High-Value Order (₹${cart.pricing.total})`
                    : `Confirm & Place Order · ₹${cart.pricing.total}`}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onPreviewOrder}
                className="w-full py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#E04700] text-white font-semibold text-xs transition-colors cursor-pointer disabled:opacity-60"
              >
                Preview Order & Get Confirmation ID
              </button>
            )}
          </div>
        )}
      </div>

      {/* Live Order Tracker Card (G3 SSE) */}
      {activeOrder && (
        <div className="bg-white border border-[#EAE3DA] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    activeOrder.status === 'CANCELLED'
                      ? 'bg-[#C9362C]'
                      : activeOrder.status === 'DELIVERED'
                        ? 'bg-[#0F8A5F]'
                        : 'bg-[#FF5200] animate-pulse-soft'
                  }`}
                />
                <span className="text-xs font-semibold text-[#181614]">Live Order</span>
              </div>
              <div className="font-mono text-[10px] text-[#857C72] mt-0.5">{activeOrder.id}</div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeOrder.status === 'CANCELLED'
                  ? 'bg-[#FDEEEE] text-[#C9362C]'
                  : activeOrder.status === 'DELIVERED'
                    ? 'bg-[#EBF7F2] text-[#0F8A5F]'
                    : 'bg-[#FFF1EA] text-[#FF5200]'
              }`}
            >
              {STATUS_LABELS[activeOrder.status]}
            </span>
          </div>

          <div className="text-xs font-medium text-[#181614] mb-1">
            {activeOrder.restaurantName} · ₹{activeOrder.pricing.total}
          </div>
          <div className="text-[11px] text-[#6B645C] mb-3">
            {activeOrder.items.map((i) => `${i.quantity}× ${i.dishName}`).join(', ')}
          </div>

          {activeOrder.status === 'CANCELLED' ? (
            <div className="rounded-xl bg-[#FDEEEE] px-3 py-2 text-xs text-[#C9362C] flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              Order cancelled.
            </div>
          ) : (
            <div className="space-y-1.5 mb-3">
              {STATUS_STEPS.map((step, idx) => {
                const done = idx <= activeIdx;
                const current = idx === activeIdx;
                return (
                  <div key={step} className="flex items-center gap-2 text-xs">
                    <div
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        done
                          ? 'bg-[#0F8A5F] text-white'
                          : 'border border-[#DFD6CA] bg-[#FAF6F0]'
                      }`}
                    >
                      {done && <CheckCircle2 className="w-3 h-3" />}
                    </div>
                    <span
                      className={`${
                        current
                          ? 'font-semibold text-[#181614]'
                          : done
                            ? 'text-[#3C3630]'
                            : 'text-[#A59B90]'
                      }`}
                    >
                      {STATUS_LABELS[step]}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED' && (
            <div className="flex items-center gap-2 pt-2 border-t border-[#F2ECE4]">
              <button
                type="button"
                onClick={() => onAdvanceOrder(activeOrder.id)}
                className="flex-1 py-1.5 rounded-lg bg-[#FAF6F0] hover:bg-[#EFE8DF] border border-[#EAE3DA] text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <FastForward className="w-3 h-3" /> Step Status
              </button>
              {activeOrder.canCancel && (
                <button
                  type="button"
                  onClick={() => onCancelOrder(activeOrder.id)}
                  className="px-3 py-1.5 rounded-lg border border-[#F2C3C0] text-[#C9362C] hover:bg-[#FDEEEE] text-[11px] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

