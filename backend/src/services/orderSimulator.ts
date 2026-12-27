import { EventEmitter } from 'node:events';
import { CONFIG, ORDER_PROGRESSION, type OrderStatus } from '../config.js';
import { getDb } from '../../../sqlite/schema.js';
import type { OrderDTO } from '../types.js';

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order placed and sent to the restaurant.',
  ACCEPTED: 'Restaurant accepted your order and queued preparation.',
  PREPARING: 'Chef is freshly preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way.',
  DELIVERED: 'Order delivered! Enjoy your meal.',
  CANCELLED: 'Order cancelled at your request.',
};

class OrderSimulator extends EventEmitter {
  private timers = new Map<string, NodeJS.Timeout>();
  private getOrderByIdFn: ((orderId: string) => OrderDTO | null) | null = null;

  public bindOrderReader(fn: (orderId: string) => OrderDTO | null): void {
    this.getOrderByIdFn = fn;
  }

  public scheduleOrder(orderId: string): void {
    if (this.timers.has(orderId)) return;
    const intervalMs = CONFIG.orderSimIntervalMs;
    if (intervalMs <= 0) return;

    const timer = setTimeout(() => {
      this.timers.delete(orderId);
      const advanced = this.advanceOrder(orderId);
      if (advanced && advanced.status !== 'DELIVERED' && advanced.status !== 'CANCELLED') {
        this.scheduleOrder(orderId);
      }
    }, intervalMs);

    // Never keep Node process alive solely for simulator timers (helps test runner exit cleanly).
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.timers.set(orderId, timer);
  }

  public cancelTimer(orderId: string): void {
    const timer = this.timers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(orderId);
    }
  }

  public advanceOrder(orderId: string): OrderDTO | null {
    const db = getDb();
    const row = db
      .prepare('SELECT id, user_id, status FROM orders WHERE id = ?')
      .get(orderId) as { id: string; user_id: string; status: OrderStatus } | undefined;
    if (!row) return null;
    if (row.status === 'DELIVERED' || row.status === 'CANCELLED') {
      this.cancelTimer(orderId);
      return this.getOrderByIdFn ? this.getOrderByIdFn(orderId) : null;
    }

    const idx = ORDER_PROGRESSION.indexOf(row.status);
    if (idx === -1 || idx >= ORDER_PROGRESSION.length - 1) return null;
    const nextStatus = ORDER_PROGRESSION[idx + 1];
    const now = new Date().toISOString();

    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(
      nextStatus,
      now,
      orderId
    );
    db.prepare(
      'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
    ).run(orderId, nextStatus, STATUS_NOTES[nextStatus], now);

    const updated = this.getOrderByIdFn ? this.getOrderByIdFn(orderId) : null;
    if (updated) {
      this.emit('order_update', updated);
      this.emit(`user:${updated.userId}`, updated);
      this.emit(`order:${updated.id}`, updated);
    }
    return updated;
  }

  public notifyStatus(order: OrderDTO): void {
    this.emit('order_update', order);
    this.emit(`user:${order.userId}`, order);
    this.emit(`order:${order.id}`, order);
  }

  public resumeActiveOrders(): void {
    const db = getDb();
    const rows = db
      .prepare(
        "SELECT id FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')"
      )
      .all() as Array<{ id: string }>;
    for (const r of rows) {
      this.scheduleOrder(r.id);
    }
  }
}

export const orderSimulator = new OrderSimulator();
orderSimulator.setMaxListeners(100);

