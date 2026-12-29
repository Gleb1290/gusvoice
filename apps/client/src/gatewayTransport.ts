import {
  CAP_CONV1,
  FEATURE_BIGREACT1,
  FEATURE_DUEL2,
  FEATURE_DUEL21,
  FEATURE_DUEL_SERIES1,
  FEATURE_FEDCALL1,
  FEATURE_GROUPS1,
  FEATURE_PRESENCE4,
  FEATURE_PRESENCE5,
  FEATURE_TYPING2,
  FEATURE_TYPING3,
  type GatewayServerMessage,
  type PresenceServerMessage,
} from '@gusvoice/shared';
import { newSubsState, onDisconnect, type SubsState } from './gatewaySubs';
import { CONNECT_TIMEOUT_MS, PING_MS, socketStale } from './socketHealth';

type Ready = Extract<GatewayServerMessage, { t: 'ready' }>;
type Online = Extract<GatewayServerMessage, { t: 'online.snapshot' }>;
type SelfStatus = Extract<GatewayServerMessage, { t: 'self.status' }>;
type Presence = Extract<PresenceServerMessage, { t: 'presence.snapshot' }>;

// Шлюз договаривается о возможностях один раз, до первого выбора площадки.
export const gatewayCaps = [
  CAP_CONV1, FEATURE_PRESENCE5, FEATURE_TYPING2, FEATURE_TYPING3, FEATURE_FEDCALL1,
  FEATURE_DUEL2, FEATURE_DUEL21, FEATURE_DUEL_SERIES1, FEATURE_GROUPS1, FEATURE_PRESENCE4, FEATURE_BIGREACT1,
];

/** Общий шлюз сразу принимает и фоновые, и активные события без повторной идентификации. */
export function gatewayIdentity(token: string | null, present: boolean) {
  return { t: 'identify', token, caps: gatewayCaps, ...(!present && { hidden: true }) };
}

export function presenceIdentity(token: string | null) {
  return { t: 'identify', token };
}

interface Listener<T> {
  opened?(): void;
  message(msg: T): void;
  closed(): void;
}

/**
 * Физический сокет принадлежит сессии, фокус принадлежит интерфейсу. При переходе меняется
 * только получатель. Рукопожатие, ожидание ready и таймер пинга переживают смену получателя.
 */
export abstract class SessionSocket<T> {
  private listener: Listener<T> | null = null;
  private ping?: ReturnType<typeof setInterval>;
  private handshake: ReturnType<typeof setTimeout>;
  private identified = false;
  private stopped = false;
  lastRecv = 0;

  constructor(
    readonly socket: WebSocket,
    readonly instanceId: string,
    readonly scope: string,
    private readonly identify: () => object | null,
  ) {
    this.handshake = setTimeout(() => this.close(), CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      if (this.identified || this.stopped) return;
      const frame = this.identify();
      if (!frame) return this.close();
      this.identified = true;
      this.lastRecv = Date.now();
      socket.send(JSON.stringify(frame));
      this.ping = setInterval(() => {
        if (socketStale(this.lastRecv, Date.now())) return this.close();
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ t: 'ping' }));
      }, PING_MS);
      this.listener?.opened?.();
    };
    socket.onmessage = (ev) => {
      if (this.stopped || !this.identified) return;
      this.lastRecv = Date.now();
      let msg: T;
      try { msg = JSON.parse(ev.data as string) as T; } catch { return; }
      if (!msg || !this.observe(msg)) return;
      this.listener?.message(msg);
    };
    socket.onclose = () => this.finish();
  }

  protected acknowledged(): void { clearTimeout(this.handshake); }
  protected detached(): void {}
  protected abstract observe(msg: T): boolean;
  protected abstract snapshot(): T[];

  /** Доставка снимка синхронна. Даже при повторном входе в обработчик события получает только текущий владелец. */
  bind(listener: Listener<T>, restore = false): void {
    this.listener = listener;
    if (!restore || !this.identified || this.stopped) return;
    listener.opened?.();
    for (const msg of this.snapshot()) {
      if (listener !== this.listener) break;
      listener.message(msg);
    }
  }

  usable(scope: string): boolean {
    return !this.stopped && this.scope === scope &&
      (this.socket.readyState === this.socket.CONNECTING || this.socket.readyState === this.socket.OPEN) &&
      (!this.identified || !socketStale(this.lastRecv, Date.now()));
  }

  private finish(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.handshake);
    clearInterval(this.ping);
    this.detached();
    const listener = this.listener;
    this.listener = null;
    listener?.closed();
  }

  close(silent = false): void {
    if (this.stopped) return;
    if (silent) this.listener = null;
    this.finish();
    this.socket.close();
  }
}

/** Храним только последний фильтрованный онлайн. Историю, тексты и сами дельты не копируем. */
export class GatewayTransport extends SessionSocket<GatewayServerMessage> {
  readonly subs: SubsState = newSubsState();
  ready?: Ready;
  /** Один запрос состояния звонка на рукопожатие, даже если сокет несколько раз сменил панель. */
  callsChecked = false;
  private status?: SelfStatus;
  private users = new Set<string>();
  private dmOnly = new Set<string>();
  private dmAway = new Set<string>();
  private statuses = new Map<string, 'online' | 'away' | 'dnd'>();
  private hasOnline = false;

  constructor(socket: WebSocket, instanceId: string, scope: string, identify: () => object | null, private userId?: string) {
    super(socket, instanceId, scope, identify);
  }

  protected observe(msg: GatewayServerMessage): boolean {
    switch (msg.t) {
      case 'ready':
        if (!msg.userId || (this.userId && this.userId !== msg.userId)) {
          this.close();
          return false;
        }
        if (this.ready) return false;
        this.acknowledged();
        this.ready = msg;
        break;
      case 'self.serverCreation':
        if (msg.userId === this.ready?.userId) this.ready = { t: 'ready', userId: msg.userId, canCreateServers: msg.canCreateServers };
        break;
      case 'server.access_closed':
        this.subs.want.delete(msg.serverId);
        this.subs.sent.delete(msg.serverId);
        this.subs.retries.delete(msg.serverId);
        break;
      case 'self.status':
        this.status = msg;
        break;
      case 'online.snapshot':
        this.hasOnline = true;
        this.users = new Set(msg.users);
        this.dmOnly = new Set(msg.dmOnly);
        this.dmAway = new Set(msg.dmAway);
        this.statuses = new Map(msg.statuses);
        break;
      case 'online.update':
        if (msg.online) {
          this.users.add(msg.userId);
          this.statuses.set(msg.userId, msg.status ?? 'online');
        } else {
          this.users.delete(msg.userId);
          this.statuses.delete(msg.userId);
        }
        break;
      case 'user.status':
        if (this.users.has(msg.userId) && (msg.status === 'online' || msg.status === 'away' || msg.status === 'dnd')) {
          this.statuses.set(msg.userId, msg.status);
        } else this.statuses.delete(msg.userId);
        break;
      case 'online.dm':
        if (msg.online) this.dmOnly.add(msg.userId);
        else this.dmOnly.delete(msg.userId);
        break;
      case 'online.away':
        if (msg.away) this.dmAway.add(msg.userId);
        else this.dmAway.delete(msg.userId);
        break;
    }
    return true;
  }

  protected snapshot(): GatewayServerMessage[] {
    const out: GatewayServerMessage[] = [];
    if (this.ready) out.push(this.ready);
    if (this.status) out.push(this.status);
    if (this.hasOnline) {
      const current: Online = {
        t: 'online.snapshot', users: [...this.users], dmOnly: [...this.dmOnly],
        dmAway: [...this.dmAway], statuses: [...this.statuses],
      };
      out.push(current);
    }
    return out;
  }

  protected override detached(): void {
    onDisconnect(this.subs);
  }
}

/** В фоне держим только уже открытый presence. Таймер занятости не обнуляется при возвращении. */
export class PresenceTransport extends SessionSocket<PresenceServerMessage> {
  private channels?: Presence['channels'];
  private starts = new Map<string, number>();

  protected observe(msg: PresenceServerMessage): boolean {
    if (msg.t === 'presence.snapshot') {
      this.acknowledged();
      this.channels = { ...msg.channels };
      const now = performance.now();
      this.starts = new Map(Object.entries(msg.occupied).map(([id, ms]) => [id, now - ms]));
    } else if (msg.t === 'presence.channel' && this.channels) {
      if (msg.participants.length) this.channels[msg.channelId] = msg.participants;
      else delete this.channels[msg.channelId];
      if (msg.occupiedMs == null) this.starts.delete(msg.channelId);
      else this.starts.set(msg.channelId, performance.now() - msg.occupiedMs);
    }
    return true;
  }

  protected snapshot(): PresenceServerMessage[] {
    if (!this.channels) return [];
    const now = performance.now();
    const occupied = Object.fromEntries([...this.starts].map(([id, start]) => [id, Math.max(0, now - start)]));
    return [{ t: 'presence.snapshot', channels: { ...this.channels }, occupied }];
  }
}
