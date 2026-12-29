import { type CustomStatus, has, Permission, permsFromString, type Role, type UserLastSeen } from '@gusvoice/shared';
import { explainCallPrivacy, useCall } from '../callStore';
import { serverCalls } from '../callView';
import { ConnectionQuality, type Participant, type RemoteTrack } from 'livekit-client';
import { type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { MAX_VOLUME, useUserAudio } from '../localUserAudio';
import { useStore } from '../store';
import { toastError } from '../toast';
import { Avatar } from './Avatar';
import { GuestLine, guestHomeLabel, useGuestHome } from './GuestMark';
import { dmBlockText, dmPeerHome, memberAddress, peerPresenceShown, serverFedDm } from '../dmRules';
import { clearEvidence, useEvidence } from '../reportEvidence';
import { toast } from '../toast';
import { AvatarZoom } from './AvatarZoom';
import { customStatusVisible, type DotStatus, effectiveDot, STATUS_LABEL } from '../status';
import { ContextMenu, MenuDivider, MenuHeader, MenuItem, MenuSection, type MenuPos } from './ContextMenu';
import { Icon } from './Icon';
import { PokeComposer } from './PokeModal';
import { ProfileEconomy } from './ProfileEconomy';
import { BotActivityProfile } from './BotActivityLine';
import { SharedMediaRows } from './SharedMedia';
import { useAnimatedAvatarUrl } from '../avatarAnimation';
import { confirmAction } from '../confirm';
import { StatusDot } from './StatusDot';
import { useLastSeen } from '../useLastSeen';
import { dotShown, serverHidesOnline, serverPresence4, useLocalOnline } from '../dmOnline';
import { AWAY_TEXT, lastSeenLabel } from '../lastSeenText';
import { contactLabel, serverContacts } from '../contactRules';
import { useContactList, useContacts } from '../contacts';
import { removeContactAsk } from './ContactEditModal';
import { showUserAudio } from '../userAudioRules';

export type UserMenuTarget = {
  userId: string; // user id == LiveKit participant identity
  name: string;
  avatarUrl?: string | null;
  participant?: Participant | null; // live participant, if they're in voice with you (enables connection info)
  /** Хост живой комнаты при открытии меню. Обычная карточка участника остаётся на просмотренном хосте. */
  voiceInstanceId?: string | null;
  voiceChannelId?: string | null; // the voice channel the target is currently in → enables moderation
  /** Сервер, на котором открыли меню пользователя. */
  activityServerId?: string;
  micMuted?: boolean; // mic-muted hint when there's no live participant (e.g. from the presence list)
  serverMuted?: boolean; // muted by a moderator (from presence) — distinct from self-mute
  /** Логин, если он известен зовущему, а в ростере сервера человека нет (собеседник из ЛС, шапка беседы). */
  username?: string;
  /** Беседа ЛС, из которой открыт профиль (G29, `media1`): карточка показывает её общие медиа. */
  convId?: string;
  /** Это бот (#229, `User.bot`): в карточке профиля — значок «БОТ» у имени. */
  bot?: boolean;
};

/**
 * Wire a user context menu into any surface: spread `open` onto an element's onContextMenu
 * (and optionally a ••• button), and render `menu` somewhere in the same tree.
 */
export function useUserMenu() {
  const epoch = useStore((s) => s.instanceEpoch);
  const currentSite = useStore((s) => s.currentSite);
  const [state, setState] = useState<{ pos: MenuPos; target: UserMenuTarget; view: 'menu' | 'profile'; epoch: number } | null>(null);
  /** `view: 'profile'` — сразу карточка профиля (нажатие на аватар или имя в ленте, #212), иначе меню. */
  const open = (e: ReactMouseEvent, target: UserMenuTarget, view: 'menu' | 'profile' = 'menu') => {
    e.preventDefault();
    e.stopPropagation();
    setState({ pos: { x: e.clientX, y: e.clientY }, target, view, epoch });
  };
  /** То же без события мыши — точка задана зовущим (пункт меню «⋮» шапки беседы, клавиатура); на телефоне — всё равно лист. */
  const openAt = (pos: MenuPos, target: UserMenuTarget, view: 'menu' | 'profile' = 'menu') =>
    setState({ pos, target, view, epoch });
  const menu = !state || state.epoch !== epoch ? null : state.target.voiceInstanceId && state.target.voiceInstanceId !== currentSite?.().id ? (
    <RoomMemberMenu key={state.target.userId} target={state.target} pos={state.pos} onClose={() => setState(null)} />
  ) : (
    <UserContextMenu target={state.target} pos={state.pos} initialView={state.view} onClose={() => setState(null)} />
  );
  const addressOf = (person: Parameters<typeof memberAddress>[0]) => memberAddress(person, currentSite?.().domain);
  return { open, openAt, menu, addressOf };
}

function RoomMemberMenu({ target, pos, onClose }: { target: UserMenuTarget; pos: MenuPos; onClose: () => void }) {
  const { userId, voiceInstanceId, voiceChannelId } = target;
  const audio = useUserAudio(userId, voiceInstanceId);
  const [person, setPerson] = useState<Awaited<ReturnType<typeof import('../memberDirect').voiceMember>> | null>();
  const [connection, setConnection] = useState(false);
  useEffect(() => {
    let active = true;
    if (!voiceInstanceId || !voiceChannelId || target.bot) { setPerson(null); return; }
    void import('../memberDirect').then((m) => m.voiceMember(userId, voiceInstanceId, voiceChannelId))
      .then((result) => { if (active) setPerson(result); })
      .catch(() => { if (active) setPerson(null); });
    return () => { active = false; };
  }, [userId, voiceInstanceId, voiceChannelId, target.bot]);
  return <ContextMenu pos={pos} onClose={onClose} width={300}>
    <MenuItem icon="user" label={person?.name ?? target.name}
      sub={person ? person.address : person === null ? 'Адрес не подтверждён' : 'Проверяем адрес…'} />
    {!target.bot && <MenuItem icon="mail" label="Написать в ЛС" disabled={!person}
      onClick={() => { if (person) { onClose(); void person.open().catch(toastError); } }} />}
    <MenuItem icon={audio.muted ? 'volume' : 'volume-off'} label={audio.muted ? 'Включить звук' : 'Заглушить для себя'}
      onClick={() => audio.toggleMuted()} />
    <input type="range" min={0} max={MAX_VOLUME} step={0.01} value={audio.volume} aria-label="Громкость участника"
      onChange={(e) => audio.setVolume(Number(e.target.value))} />
    {target.participant && <MenuItem icon="activity" label="Инфо о подключении" onClick={() => setConnection(!connection)} />}
    {connection && target.participant && <ConnectionView p={target.participant} name={target.name} avatarUrl={target.avatarUrl} />}
  </ContextMenu>;
}

/**
 * Телефонный профиль собеседника на весь экран (#218, как `ProfileActivity` Telegram Android) — `PhoneProfile.tsx`. Данные считает
 * это меню (присутствие, «был(а)…», звонок, роли — те же, что у карточки), рисует подставленный экран.
 * ⚠️ Подставляется при загрузке (`providePhoneProfile` из `PhoneProfile.tsx`, импорт в `main.tsx`), а не импортом отсюда: экран
 * сам рисует это меню в «⋮» — обратный импорт дал бы кольцо модулей. Не подставлен (тесты, сборка без него) — карточка, как на ПК.
 */
export type PhoneProfileProps = {
  target: UserMenuTarget;
  username?: string;
  isSelf: boolean;
  seen: string | null;
  online: boolean;
  customStatus: CustomStatus | null;
  roles: Role[];
  joinedAt?: string;
  pushMuted: boolean;
  onClose: () => void;
  onDm: () => void;
  onCall?: () => void;
  onEdit: () => void;
  onMute: () => void;
  botListeningChoice?: ReactNode;
  botActivity?: ReactNode;
  /** Меню «⋮» шапки профиля: пункты прежнего «⋯» карточки (контакты, блокировка, громкость, модерация). */
  renderMenu: (pos: MenuPos, close: () => void) => ReactNode;
};
let phoneProfile: { isPhone: () => boolean; render: (p: PhoneProfileProps) => ReactNode } | null = null;
export function providePhoneProfile(v: { isPhone: () => boolean; render: (p: PhoneProfileProps) => ReactNode }): void {
  phoneProfile = v;
}

let renderBotListening: ((target: UserMenuTarget, menu: boolean) => ReactNode) | undefined;
export function provideBotListeningProfile(render: NonNullable<typeof renderBotListening>): void {
  renderBotListening = render;
}

type View = 'menu' | 'connection' | 'profile' | 'roles' | 'move' | 'ban' | 'nickname' | 'poke' | 'mega-poke';

const QUALITY: Record<string, { label: string; cls: string }> = {
  [ConnectionQuality.Excellent]: { label: 'Отличное', cls: 'good' },
  [ConnectionQuality.Good]: { label: 'Хорошее', cls: 'ok' },
  [ConnectionQuality.Poor]: { label: 'Слабое', cls: 'bad' },
  [ConnectionQuality.Lost]: { label: 'Потеряно', cls: 'bad' },
  unknown: { label: '—', cls: 'ok' },
};

/** `0xRRGGBB` role colour → `#rrggbb`; combine with hexRgba() for tinted chip backgrounds. */
export function roleHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}
export function hexRgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** "На сервере с" date — short Russian month + year, no trailing dot ("апр 2024"). */
function monthYear(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('ru-RU', { month: 'short', year: 'numeric' }).replace('.', '');
}

/** A stable per-user banner gradient (honey for yourself, a hashed hue for everyone else). */
export function bannerStyle(seed: string, self: boolean): string {
  if (self) return 'linear-gradient(120deg, #c9763f, #9c5a2f)';
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(120deg, hsl(${hue} 42% 46%), hsl(${hue} 44% 32%))`;
}

// ---- connection info -------------------------------------------------------

interface InboundAudioStat {
  kind?: string;
  bytesReceived?: number;
  packetsLost?: number;
  packetsReceived?: number;
  jitter?: number;
  codecId?: string;
  timestamp: number;
}
interface CandidatePairStat {
  currentRoundTripTime?: number;
  nominated?: boolean;
  state?: string;
}
interface CodecStat {
  id: string;
  mimeType?: string;
  clockRate?: number;
  channels?: number;
}

interface ConnStats {
  quality: string;
  codec?: string;
  clockRate?: number;
  channels?: number;
  bitrate?: number;
  loss?: number;
  jitter?: number;
  rtt?: number;
}

const SPARK_W = 260;
const SPARK_H = 30;

/** Build a sparkline (line + closed area) from an RTT history; null if too few samples. */
function sparkline(vals: number[]): { line: string; area: string } | null {
  if (vals.length < 2) return null;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * SPARK_W;
    const y = SPARK_H - 3 - ((v - min) / range) * (SPARK_H - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = pts.join(' ');
  return { line, area: `${line} ${SPARK_W},${SPARK_H} 0,${SPARK_H}` };
}

function ConnectionView({
  p,
  name,
  avatarUrl,
}: {
  p: Participant;
  name: string;
  avatarUrl?: string | null;
}) {
  const [s, setS] = useState<ConnStats>({ quality: 'unknown' });
  const [hist, setHist] = useState<number[]>([]);

  useEffect(() => {
    let prevBytes = 0;
    let prevTs = 0;
    let stopped = false;

    const tick = async () => {
      try {
        const pub = [...p.audioTrackPublications.values()][0];
        const track = pub?.track as RemoteTrack | undefined;
        const next: ConnStats = { quality: p.connectionQuality || 'unknown' };
        const report = track ? await track.getRTCStatsReport() : undefined;
        if (report) {
          let codecId: string | undefined;
          report.forEach((raw) => {
            const type = (raw as { type?: string }).type;
            if (type === 'inbound-rtp') {
              const st = raw as unknown as InboundAudioStat;
              if (st.kind !== 'audio') return;
              if (st.bytesReceived != null && prevTs) {
                const dt = (st.timestamp - prevTs) / 1000;
                if (dt > 0) next.bitrate = Math.max(0, ((st.bytesReceived - prevBytes) * 8) / dt / 1000);
              }
              prevBytes = st.bytesReceived ?? prevBytes;
              prevTs = st.timestamp;
              if (st.packetsLost != null && st.packetsReceived != null) {
                const total = st.packetsLost + st.packetsReceived;
                next.loss = total > 0 ? (st.packetsLost / total) * 100 : 0;
              }
              if (st.jitter != null) next.jitter = st.jitter * 1000;
              codecId = st.codecId;
            } else if (type === 'candidate-pair') {
              const st = raw as unknown as CandidatePairStat;
              if (st.currentRoundTripTime != null && (st.nominated || st.state === 'succeeded')) {
                next.rtt = st.currentRoundTripTime * 1000;
              }
            }
          });
          if (codecId) {
            report.forEach((raw) => {
              const st = raw as unknown as CodecStat;
              if (st.id === codecId) {
                if (st.mimeType) next.codec = st.mimeType.split('/')[1];
                if (st.clockRate) next.clockRate = st.clockRate;
                if (st.channels) next.channels = st.channels;
              }
            });
          }
        }
        if (!stopped) {
          setS(next);
          if (next.rtt != null) setHist((h) => [...h.slice(-39), next.rtt as number]);
        }
      } catch {
        /* track may be unsubscribed momentarily */
      }
    };

    void tick();
    const iv = setInterval(() => void tick(), 1000);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
  }, [p]);

  const q = QUALITY[s.quality] ?? QUALITY.unknown;
  const codecLine = s.codec
    ? `${s.codec}${s.clockRate ? ` · ${Math.round(s.clockRate / 1000)} кГц` : ''}${
        s.channels === 2 ? ' стерео' : s.channels === 1 ? ' моно' : ''
      }`
    : 'аудио';
  const sp = sparkline(hist);
  const rttColor = s.rtt == null ? undefined : s.rtt < 60 ? 'var(--green)' : s.rtt < 150 ? 'var(--accent)' : 'var(--danger)';
  const lossColor = s.loss == null ? undefined : s.loss < 1 ? 'var(--green)' : s.loss < 5 ? 'var(--accent)' : 'var(--danger)';

  const cell = (label: string, value: string, color?: string) => (
    <div className="ci2-cell">
      <div className="ci2-val" style={color ? { color } : undefined}>
        {value}
      </div>
      <div className="ci2-lbl">{label}</div>
    </div>
  );

  return (
    <div className="ccard">
      <div className="ccard-head">
        <Avatar url={avatarUrl ?? null} name={name} size={34} fallback="icon" />
        <div className="ccard-id">
          <div className="ccard-name">{name}</div>
          <div className="ccard-codec">{codecLine}</div>
        </div>
        <span className={`ci-pill ${q.cls}`}>
          <span className="ci-dot" />
          {q.label.toLowerCase()}
        </span>
      </div>
      {sp && (
        <div className="ccard-spark">
          <svg width="100%" height="30" viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none">
            <defs>
              <linearGradient id="ccg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polyline points={sp.area} fill="url(#ccg)" opacity="0.18" stroke="none" />
            <polyline points={sp.line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="ccard-spark-lbl">RTT</span>
        </div>
      )}
      <div className="ci2-grid">
        {cell('Пинг / RTT', s.rtt != null ? `${s.rtt.toFixed(0)} мс` : '—', rttColor)}
        {cell('Потери', s.loss != null ? `${s.loss.toFixed(1)}%` : '—', lossColor)}
        {cell('Джиттер', s.jitter != null ? `${s.jitter.toFixed(0)} мс` : '—')}
        {cell('Битрейт ↓', s.bitrate != null ? `${Math.round(s.bitrate)}к` : '—')}
        {cell('Битрейт ↑', '—', 'var(--muted-2)')}
        {cell('Кодек', s.codec ?? '—')}
      </div>
    </div>
  );
}

// ---- profile card ----------------------------------------------------------

function ProfileCard({
  target,
  username,
  isSelf,
  status,
  lastSeen,
  customStatus,
  roles,
  joinedAt,
  onBack,
  onDm,
  onCall,
  onEdit,
  onReopen,
  onSharedMedia,
  botActivity,
}: {
  target: UserMenuTarget;
  username?: string;
  isSelf: boolean;
  status: DotStatus;
  lastSeen: UserLastSeen | null;
  customStatus: CustomStatus | null;
  roles: Role[];
  joinedAt?: string;
  onBack: () => void;
  onDm: () => void;
  /** «Позвонить» (С5, `calls1`): только когда сервер умеет звонки; нет пропа — кнопки нет. */
  onCall?: () => void;
  onEdit: () => void;
  onReopen: () => void;
  /** Нажали строку общих медиа (G29): карточка закрывается, окно медиа открывается поверх. */
  onSharedMedia?: () => void;
  botActivity?: ReactNode;
}) {
  const joined = monthYear(joinedAt);
  // Game activity (#40) — read live from the store so it updates while the card is open.
  const game = useStore((s) => s.userActivities[target.userId]);
  /**
   * Анимация берётся из ОБЩЕГО ростера, а не приходит в `target`.
   *
   * ⚠️ `target` собирают полдюжины мест — плитка сцены, список канала, автор сообщения, — и добавь
   * мы поле туда, где-нибудь его забыли бы передать; анимация тогда исчезала бы при открытии
   * карточки из «неправильного» места, и объяснить это было бы нечем.
   */
  const animatedAvatarUrl = useAnimatedAvatarUrl()(target.userId) ?? null;
  // Откуда человек — из того же общего ростера и по той же причине, что и анимация.
  const guestHome = useGuestHome()(target.userId);
  const dmHome = useStore((s) => dmPeerHome(s.dms, target.userId));
  const lineHome = guestHome ?? dmHome; // Э4: у человека из ЛС инстанс — из записи беседы
  const seen = lastSeen ? lastSeenLabel(lastSeen, new Date(), true, status) : null;
  const domain = useStore((s) => s.currentSite?.().domain);
  const blocked = useStore((s) => s.blockedUsers.some((u) => u.id === target.userId));
  const route = dmBlockText(useStore((s) => s.user?.homeInstance), lineHome, useStore((s) => serverFedDm(s.serverFeatures)), true);
  const dmBlocked = blocked ? 'Сначала разблокируйте участника.' : route;
  // Кружок обрезает картинку, а прийти в профиль могут именно ради неё. Открываем ровно то, что
  // человек тут видит: анимацию, когда она показана, иначе обычный аватар. Выключивший анимацию
  // не должен получить её через просмотрщик — выключатель бережёт трафик, а не только глаза.
  const fullAvatarUrl = animatedAvatarUrl ?? target.avatarUrl ?? null;
  return (
    <div className="pcard">
      <div className="pcard-banner" style={{ background: bannerStyle(target.userId, isSelf) }}>
        <button type="button" className="pcard-back" title="Назад" onClick={onBack}>
          <Icon name="chevron-right" size={16} />
        </button>
      </div>
      <div className="pcard-body">
        <div className="pcard-ava">
          {/* Карточка профиля — одно из двух мест, где анимация вообще показывается: сюда
              приходят СМОТРЕТЬ на человека, а не пробегать список глазами. */}
          <AvatarZoom url={fullAvatarUrl} name={target.name}>
            <Avatar
              url={target.avatarUrl ?? null}
              animatedUrl={animatedAvatarUrl}
              name={target.name}
              size={64}
              fallback="icon"
            />
          </AvatarZoom>
          <span className="pcard-dot-wrap">
            <StatusDot status={status} size={16} ringColor="var(--bg-2)" />
          </span>
        </div>
        <div className="pcard-name-row">
          <span className="pcard-name">{target.name}</span>
          {isSelf && <span className="pcard-badge">это вы</span>}
          {target.bot && (
            <span className="bot-tag" title="Это бот: им управляет программа его владельца">
              БОТ
            </span>
          )}
        </div>
        {username && <div className="pcard-handle">{memberAddress({ username, homeInstance: lineHome }, domain)}</div>}
        {/* «В сети» / «был(а) вчера в 21:05» (С1, `lastseen1`) — полная форма, как в профиле Telegram Desktop (`OnlineTextFull`). */}
        {seen && <div className="pcard-handle pcard-seen">{seen}</div>}
        {/* Откуда человек — сразу под @ником: в карточку приходят смотреть на человека, и «он с
            другого инстанса» здесь такая же часть ответа, как его роли. */}
        <GuestLine home={lineHome} />
        {customStatus && (
          <div className="pcard-custom">
            {customStatus.emoji && <span className="pcard-custom-emoji">{customStatus.emoji}</span>}
            {customStatus.text}
          </div>
        )}
        {game && (
          <div className="pcard-game" title={`Играет в ${game.name}`}>
            <Icon name="gamepad" size={14} />
            <span className="pcard-game-name">{game.name}</span>
          </div>
        )}

        {roles.length > 0 && (
          <div className="pcard-section">
            <div className="pcard-sec-label">Роли</div>
            <div className="pcard-roles">
              {roles.map((r) => {
                const hex = r.color ? roleHex(r.color) : null;
                return (
                  <span
                    key={r.id}
                    className="pcard-role"
                    style={hex ? { background: hexRgba(hex, 0.16), color: hex } : undefined}
                  >
                    <span className="pcard-role-dot" style={hex ? { background: hex } : undefined} />
                    {r.name}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {botActivity}
        {!target.bot && <ProfileEconomy userId={target.userId} name={target.name} isSelf={isSelf} />}
        {target.bot && !isSelf && renderBotListening?.(target, false)}

        {joined && (
          <div className="pcard-joined">
            На сервере с <span className="pcard-mono">{joined}</span>
          </div>
        )}

        {target.convId && <SharedMediaRows convId={target.convId} onOpen={onSharedMedia} />}

        <div className="pcard-actions">
          {isSelf ? (
            <button type="button" className="pcard-cta" onClick={onEdit}>
              <Icon name="edit" size={16} /> Изменить профиль
            </button>
          ) : dmBlocked ? (
            /* 🔴 Личка с людьми других инстансов выключена до #141 (§5.8). Молча убирать кнопку
               нельзя: человек ищет её глазами и решит, что промахнулся. Объясняем словами. */
            <div className="pcard-dm-off">{dmBlocked}</div>
          ) : (
            <>
              <button type="button" className="pcard-cta" onClick={onDm}>
                <Icon name="mail" size={16} /> Написать в ЛС
              </button>
              {onCall && (
                <button type="button" className="pcard-more" title="Позвонить" aria-label="Позвонить" onClick={onCall}>
                  <Icon name="phone" size={18} />
                </button>
              )}
              <button type="button" className="pcard-more" title="Ещё" onClick={onReopen}>
                <Icon name="more" size={18} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- the menu --------------------------------------------------------------

export function UserContextMenu({
  target: targetIn,
  pos,
  onClose,
  initialView = 'menu',
  fromProfile = false,
}: {
  target: UserMenuTarget;
  pos: MenuPos;
  onClose: () => void;
  initialView?: 'menu' | 'profile';
  /** Меню «⋮» телефонного профиля (#218): без «Профиль», «Написать в ЛС» и пушей (они — кнопки профиля), с блокировкой. */
  fromProfile?: boolean;
}) {
  // Бот в голосе (#232): метка могла не прийти зовущему (меню из ростера) — досматриваем по presence; тогда и значок «БОТ», и
  // отказ от звонка/тычка/чаевых/покупки те же, что у бота из списка голоса.
  const botInVoice = useStore((s) => Object.values(s.presence).some((l) => l.some((v) => v.userId === targetIn.userId && v.bot === true)));
  const target = botInVoice && !targetIn.bot ? { ...targetIn, bot: true } : targetIn;
  const bootstrap = useStore((s) => s.bootstrap);
  const me = useStore((s) => s.user);
  const members = useStore((s) => s.members);
  const loadMembers = useStore((s) => s.loadMembers);
  const applyMemberNickname = useStore((s) => s.applyMemberNickname);
  const onlineUsers = useStore((s) => s.onlineUsers);
  const userStatuses = useStore((s) => s.userStatuses);
  const openDmWith = useStore((s) => s.openDmWith);
  const callsOn = useStore((s) => s.convActive && serverCalls(s.serverFeatures) && !s.blockedUsers.some((u) => u.id === target.userId));
  const requestMention = useStore((s) => s.requestMention);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const [editingProfile, setEditingProfile] = useState(false);
  useEffect(() => {
    if (!settingsOpen) setEditingProfile(false);
  }, [settingsOpen]);
  const pushMutedDmUsers = useStore((s) => s.pushMutedDmUsers);
  const setPushMuted = useStore((s) => s.setPushMuted);
  const audio = useUserAudio(target.userId, target.voiceInstanceId);
  // Громкость и «Заглушить для себя» — только для того, кто сейчас в голосе (C3): в текстовой группе им делать нечего.
  const inVoicePresence = useStore((s) => Object.values(s.presence).some((l) => l.some((v) => v.userId === target.userId)));
  // Гость ли человек — из общего ростера; по этому же полю решается, предлагать ли ему личку.
  const domain = useStore((s) => s.currentSite?.().domain);
  const dmHome = useStore((s) => dmPeerHome(s.dms, target.userId));
  const menuGuestHome = useGuestHome()(target.userId) ?? dmHome;
  // Э1 (`fedm1`): человеку другого инстанса — «Написать в ЛС» через его дом (отказ скажет сервер словами).
  const menuFedDm = useStore((s) => serverFedDm(s.serverFeatures));
  // Контакты (08.10, `contacts1`): только между своими людьми инстанса — гостю и с гостем пунктов нет (сервер ответит 400/403).
  const contactsOn = useStore((s) => serverContacts(s.serverFeatures)) && !me?.homeInstance && !menuGuestHome && target.userId !== me?.id;
  const contacts = useContactList(contactsOn);
  const targetContact = contacts?.find((c) => c.id === target.userId) ?? null;
  // Галочка «Пожаловаться» и корзина приложенных сообщений живут рядом с окном бана (§5.11).
  const [banReport, setBanReport] = useState(false);
  const banEvidence = useEvidence(target.userId);
  const [view, setView] = useState<View>(initialView);
  const [RolePicker, setRolePicker] = useState<typeof import('./RolePeopleEditor').MemberRolePicker>();

  async function openRolePicker() {
    try {
      if (!RolePicker) {
        const { MemberRolePicker } = await import('./RolePeopleEditor');
        setRolePicker(() => MemberRolePicker);
      }
      setView('roles');
    } catch (error) {
      toastError(error);
    }
  }
  const [nickDraft, setNickDraft] = useState('');
  // Свой выключатель приёма тычков на этом сервере (#122). Грузим ТОЛЬКО для себя и отдельным
  // запросом: в общем списке участников такому полю не место — иначе видно, кто отключил приём.
  const [pokesOptOut, setPokesOptOut] = useState<boolean | null>(null);
  const [nickBusy, setNickBusy] = useState(false);
  const [banReason, setBanReason] = useState('');

  const isSelf = !!me && me.id === target.userId;
  /* `presence4` (решения владельца 08.10): карточка из ЛС — «в сети» по присутствию всегда (и «Невидимый», `dmOnlineUsers`, и
     «Никто»); карточка на сервере — только точка шлюза (невидимый не в сети, «Время захода» не влияет). Без `presence4` — Р-2
     (`lastseen2`): скрытое время прячет и точку. */
  const p4 = useStore((s) => serverPresence4(s.serverFeatures));
  /* Карточка, открытая из шапки беседы (`target.convId`), — по правилам ЛС, как сама шапка (`DmChatView`: `dmPresent` + «в сети» после
     действия), и тогда, когда вид уже не «ЛС» (приёмка 15.10: в шапке «в сети», в профиле того же человека «был(а) сегодня в 15:56»). */
  const inDm = useStore((s) => s.view === 'dm' || !!target.convId);
  const [activityServerId] = useState(() => target.activityServerId ?? (inDm ? undefined : bootstrap?.server.id));
  const dmOnlineHere = useStore((s) => p4 && inDm && s.dmOnlineUsers.includes(target.userId));
  // `presence5` (D4, решение 42): карточка из ЛС — свёрнутое или простаивающее приложение не в сети; на сервере — как раньше.
  const dmAwayHere = useStore((s) => inDm && !!s.dmAwayUsers?.includes(target.userId));
  const rawOnline = (onlineUsers.includes(target.userId) || dmOnlineHere) && !dmAwayHere;
  const hidesOnline = useStore((s) => serverHidesOnline(s.serverFeatures));
  /* Э4 (#141, `fedm4`): в ЛС с человеком другого инстанса без признака сервера «был(а) …» и «в сети» врут (теневой пользователь) — не спрашиваем и не показываем. */
  const menuDmHome = useStore((s) => dmPeerHome(s.dms, target.userId));
  const peerShown = peerPresenceShown(!!menuDmHome, useStore((s) => s.serverFeatures));
  const presenceOff = inDm && !peerShown;
  // Решение 48 (08.10): карточка из сервера — по серверным правилам («в сети» при открытом сокете), из ЛС — по правилам ЛС.
  // Э4: гейт «был(а)» человека соседа без `fedm4` — на результате, вызов прежний (его выражение исполняет `presenceClient.test`).
  const profileSeen = useLastSeen(isSelf ? null : target.userId, inDm ? 'dm' : 'server');
  const shownSeen = presenceOff ? null : profileSeen;
  const localOnline = useLocalOnline(isSelf ? null : target.userId);
  const online = isSelf
    ? rawOnline
    : presenceOff
      ? false
      : p4
        ? rawOnline || (inDm && localOnline)
        : dotShown(rawOnline, shownSeen?.exact, hidesOnline, localOnline);
  const p = target.participant ?? null;
  /**
   * Аватар в шапке меню — и он же открывается по клику.
   *
   * 🔴 **Было «в меню статичный намеренно, это список действий, а не смотрины» — и это оказалось
   * неверно** (05.09, на первых двух купленных анимациях). Довод рассыпается о факт: у
   * купившего анимацию `avatar_url` и `animated_avatar_url` — РАЗНЫЕ картинки, и статичной там
   * лежит прежняя. То есть шапка показывала не «спокойную версию того же лица», а СТАРОЕ лицо —
   * единственное место в приложении, где человек выглядел иначе, чем везде. Плюс клик по нему
   * открывал анимацию, то есть меню само себе противоречило.
   * ⚠️ Довод «список действий, а не смотрины» не выдерживает и сравнения: строка сайдбара — тоже
   * не смотрины, а анимацию показывает, и она там 22 px.
   */
  const headerAnimatedUrl = useAnimatedAvatarUrl()(target.userId);
  const headerAvatarUrl = headerAnimatedUrl ?? target.avatarUrl ?? null;

  // Presence dot + custom status (self sees their true state; others' invisible reads as offline).
  const st = userStatuses[target.userId];
  const rawStatus = (isSelf ? me?.status : st?.status) ?? st?.status ?? 'online';
  const dot = effectiveDot(rawStatus, online, isSelf);
  const liveCustom = (isSelf ? me?.customStatus : st?.customStatus) ?? st?.customStatus ?? null;
  const customStatus =
    liveCustom && (liveCustom.emoji || liveCustom.text) && customStatusVisible(rawStatus, rawOnline, isSelf) ? liveCustom : null;

  // Enrich the target from the cached member roster: @username, roles, join date.
  const member = members.find((m) => m.user.id === target.userId);
  const memberOf = (id: string) => members.find((m) => m.user.id === id);

  async function saveNickname() {
    if (!bootstrap) return;
    setNickBusy(true);
    try {
      // Применяем ОТВЕТ, а не ждём только `member.update` по сокету: если гейтвей в этот момент
      // переподключается, кадр теряется и ник «не сохранился» на глазах у автора (тот же урок, что
      // в #70). Сервер отдаёт уже обрезанный ник — берём его, а не черновик из поля.
      const { nickname } = await api.setNickname(bootstrap.server.id, nickDraft);
      applyMemberNickname(bootstrap.server.id, target.userId, nickname);
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setNickBusy(false);
    }
  }
  useEffect(() => {
    if (!isSelf || !bootstrap) return;
    let alive = true;
    api
      .getMyMember(bootstrap.server.id)
      .then((m) => {
        if (alive) setPokesOptOut(m.pokesOptOut);
      })
      .catch(() => {
        // Защита от травли — не украшение, но и не повод рушить меню: просто не показываем строку.
        if (alive) setPokesOptOut(null);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSelf, bootstrap?.server.id]);

  // Roster is best-effort and may be empty (cold open / race) — fetch it on demand so the
  // header's role chips and join date populate even if openServer's load hadn't landed.
  useEffect(() => {
    if (!member && bootstrap) void loadMembers(bootstrap.server.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrap?.server.id]);
  const username = member?.user.username ?? (isSelf ? me?.username : undefined) ?? target.username;
  const roles = useMemo(() => {
    if (!bootstrap || !member) return [] as Role[];
    const set = new Set(member.roleIds);
    return bootstrap.roles
      .filter((r) => set.has(r.id) && !r.isEveryone)
      .sort((a, b) => b.position - a.position)
      .slice(0, 6);
  }, [bootstrap, member]);

  const perms = bootstrap ? permsFromString(bootstrap.permissions) : 0n;
  const canMute = !isSelf && has(perms, Permission.MUTE_MEMBERS) && !!target.voiceChannelId;
  const canMove = !isSelf && has(perms, Permission.MOVE_MEMBERS) && !!target.voiceChannelId;
  // Боту не тычут и не покупают тычок/чаевые: сервер ответит 400 (`bots don't accept this`), пункта не показываем.
  const canPoke = !isSelf && has(perms, Permission.POKE_MEMBERS) && !!target.voiceChannelId && !target.bot;
  /**
   * Цена МЕГА пока и мой баланс — из общего кэша экономики, без своего запроса.
   *
   * `null` = показывать пункт нечего: экономика выключена, позиция снята с продажи, либо витрина
   * ещё не доехала. Показать «Сильно ткнуть» без цены нельзя — это и есть то самое «сломалось».
   */
  const economyView = useStore((s) => (bootstrap ? s.economy[bootstrap.server.id] : undefined));
  const megaEntry = economyView?.enabled ? economyView.shop?.find((e) => e.item === 'mega-poke') : undefined;
  const megaPrice = megaEntry?.enabled && megaEntry.priceCoins > 0 ? megaEntry.priceCoins : null;
  const myBalance = economyView?.wallet.balance ?? 0;
  /**
   * «Вызвать на дуэль» (ГусКоины 2, этап 3): оба в ОДНОМ голосовом канале, игры сервера включены и не выключены мне
   * (как `gamesView` из `economy.ts` — условие повторено здесь, чтобы не тянуть в меню новый модуль), цель — не я и не бот.
   * Остальное (цель выключила игры, занята, лимиты) — отказом сервера в форме вызова: меню не выдаёт чужие настройки.
   */
  const myVoiceChannelId = useStore((s) => s.voice?.channelId ?? null);
  const openActivities = useStore((s) => s.openActivities);
  const gamesOn = !!economyView?.wallet.games && (economyView.gamesEnabled ?? economyView.settings?.gamesEnabled) === true;
  const canDuel =
    !isSelf && !target.bot && !!bootstrap && gamesOn && !!target.voiceChannelId && target.voiceChannelId === myVoiceChannelId;
  // ⚠️ Название валюты берём из настроек сервера, а не пишем «монет»: владелец её переименовывает,
  // и вшитое слово рассогласовалось бы с кошельком, где имя подставляется (аудит текстов 03.09).
  const currencyName = economyView?.currencyName ?? 'монет';
  const canKick = !isSelf && has(perms, Permission.KICK_MEMBERS) && !!bootstrap;
  const canBan = !isSelf && has(perms, Permission.BAN_MEMBERS) && !!bootstrap;
  const canManageRoles = !isSelf && has(perms, Permission.MANAGE_ROLES) && !!bootstrap;
  // Ник меняется ТОЛЬКО свой: переименовывать другого человека без спроса — не то, что нужно
  // дружескому серверу, поэтому нет ни пункта, ни права.
  const canRename = !!bootstrap && isSelf;
  const canDelegateRoles = !!bootstrap?.roles.some((role) =>
    !role.isEveryone && !role.isGuests && !role.managedBotId
    && role.membersCanAssign && bootstrap.member.roleIds.includes(role.id));
  const pushMuted = pushMutedDmUsers.includes(target.userId);
  const peerBlocked = useStore((s) => s.blockedUsers.some((u) => u.id === target.userId));
  const dmReason = peerBlocked ? 'Сначала разблокируйте участника.' : dmBlockText(me?.homeInstance, menuGuestHome, menuFedDm, true);
  async function switchBlock() {
    const user = {
      id: target.userId,
      username: username ?? target.name,
      displayName: member?.user.displayName ?? target.name,
      avatarUrl: target.avatarUrl ?? null,
    };
    if (!peerBlocked) {
      const ok = await confirmAction({
        title: `Заблокировать ${target.name}?`,
        body: `${target.name} не узнает об этом. Новые сообщения и «печатает» из этой беседы до вас не дойдут — даже после разблокировки. Чтобы написать самим, разблокируйте.`,
        tone: 'danger',
        confirmLabel: 'Заблокировать',
      });
      if (!ok) return;
    }
    await useStore.getState().setBlocked(user, !peerBlocked);
  }
  // PTT idle (mic off between key-presses) is not "muted" — read the ptt attribute like the roster does.
  const micMuted = p ? !p.isMicrophoneEnabled && p.attributes?.ptt !== '1' : (target.micMuted ?? false);
  // Server-mute is reported by presence; fall back to the mic-muted proxy where it's unknown.
  const serverMuted = target.serverMuted ?? micMuted;
  const moveTargets =
    canMove && bootstrap
      ? bootstrap.channels.filter((c) => c.type === 'voice' && c.id !== target.voiceChannelId)
      : [];

  const run = (fn: () => Promise<void> | void) => {
    onClose();
    try {
      const r = fn();
      if (r instanceof Promise) r.catch((e) => toastError(e));
    } catch (e) {
      toastError(e);
    }
  };

  const volPct = Math.round(audio.volume * 100);
  // Fraction of the 0..MAX range (0..1). Drives the CSS fill anchored to the thumb CENTRE (--p),
  // exactly like the stream slider — the 100% neutral point is the separate `.ctx-vol2-detent` tick.
  const volFrac = audio.muted ? 0 : audio.volume / MAX_VOLUME;

  function editProfile() {
    setView('profile');
    setEditingProfile(true);
    setSettingsOpen(true, 'profile');
  }

  // Убираем карточку вместе с её обработчиками Esc/«Назад» на время редактирования.
  if (editingProfile && settingsOpen) return null;

  if (view === 'connection' && p) {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={300}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <ConnectionView p={p} name={target.name} avatarUrl={target.avatarUrl} />
      </ContextMenu>
    );
  }

  // Звонок из профиля — общий для карточки и телефонного экрана. Боту (#229, 26.10) не звонят — как в шапке беседы.
  const profileCall =
    callsOn && !isSelf && !target.bot
      ? shownSeen?.canCall === false
        ? // Запрет звонков (`presence4`, п.25): кнопка остаётся, нажатие объясняет (как Telegram), звонка нет.
          () => explainCallPrivacy(target.name)
        : () =>
            run(async () => {
              // Звонок живёт в беседе: открыть (или завести) беседу 1:1 и позвонить из неё, как «Позвонить» в профиле Telegram.
              const id = await useStore.getState().convOpenWith(target.userId);
              await useStore.getState().selectDm(id);
              await useCall.getState().start(id);
            })
      : undefined;
  // `presence4`: в сети — строка «в сети», а не «был(а) недавно» из ответа сервера (он считает «недавно» для скрытого времени).
  // Бот (#229, 26.10): «был(а) в сети» у него нет — строки нет (значок «БОТ» у имени уже говорит, кто это).
  const profileLastSeen = target.bot
    ? null
    : shownSeen && online && !isSelf && !shownSeen.online ? { ...shownSeen, online: true, at: null, approx: null } : shownSeen;
  const botActivity = (target.bot || member?.user.bot) && !menuGuestHome &&
    (!activityServerId || activityServerId === bootstrap?.server.id) ? (
      <BotActivityProfile botId={target.userId} serverId={activityServerId}
        voiceChannels={activityServerId ? bootstrap?.channels?.filter((c) => c.type === 'voice') ?? [] : []} />
    ) : undefined;

  if (view === 'profile' && phoneProfile?.isPhone()) {
    return phoneProfile.render({
      target,
      username,
      isSelf,
      seen: isSelf && dot !== 'offline' ? STATUS_LABEL[dot].toLowerCase()
        : profileLastSeen ? lastSeenLabel(profileLastSeen, new Date(), true, dot) : null,
      online: isSelf ? dot === 'online' : !!profileLastSeen?.online && dot !== 'away',
      customStatus,
      roles,
      joinedAt: member?.joinedAt,
      pushMuted,
      onClose,
      onDm: () => run(() => openDmWith(target.userId)),
      onCall: profileCall,
      onEdit: editProfile,
      onMute: () => setPushMuted('dm_user', target.userId, !pushMuted).catch(toastError),
      botListeningChoice: target.bot && !isSelf ? renderBotListening?.(target, false) : undefined,
      botActivity,
      renderMenu: (at, close) => <UserContextMenu target={target} pos={at} onClose={close} fromProfile />,
    });
  }

  if (view === 'profile') {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={320} bare>
        <ProfileCard
          target={target}
          username={username}
          isSelf={isSelf}
          status={dot}
          lastSeen={profileLastSeen}
          customStatus={customStatus}
          roles={roles}
          joinedAt={member?.joinedAt}
          onBack={() => setView('menu')}
          onDm={() => run(() => openDmWith(target.userId))}
          onCall={profileCall}
          onEdit={editProfile}
          onReopen={() => setView('menu')}
          onSharedMedia={onClose}
          botActivity={botActivity}
        />
      </ContextMenu>
    );
  }

  if (view === 'ban' && bootstrap) {
    const serverId = bootstrap.server.id;
    return (
      <ContextMenu pos={pos} onClose={onClose} width={264}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <div className="ctx-ban">
          <div className="ctx-ban-head">
            <span className="ctx-ban-ico">
              <Icon name="ban" size={18} />
            </span>
            <div>
              <div className="ctx-ban-title">Забанить {target.name}?</div>
              <div className="ctx-ban-sub">Удалит с сервера и заблокирует повторный вход по инвайту.</div>
            </div>
          </div>
          <input
            className="ctx-ban-reason"
            value={banReason}
            onChange={(e) => setBanReason(e.target.value)}
            placeholder="Причина (необязательно)"
            maxLength={512}
            autoFocus
          />
          {/* 🔴 Жалоба держателю ЧУЖОГО инстанса (§5.11) — только у гостя и только если тот инстанс
              её примет. Бан работает в любом случае: он целиком на нашей стороне. */}
          {menuGuestHome && (
            <label className={`ctx-ban-report${menuGuestHome.reports === false ? ' off' : ''}`}>
              <input
                type="checkbox"
                checked={banReport}
                disabled={menuGuestHome.reports === false}
                onChange={(e) => setBanReport(e.target.checked)}
              />
              <span>
                Пожаловаться держателю «{guestHomeLabel(menuGuestHome)}»
                {menuGuestHome.reports === false ? (
                  <em> — этот инстанс жалоб пока не принимает</em>
                ) : (
                  <em>
                    {' '}
                    — уйдут ник, причина, сервер и время
                    {banEvidence.length > 0 ? `, а также ${banEvidence.length} прил. сообщ.` : ''}
                  </em>
                )}
              </span>
            </label>
          )}
          <div className="ctx-ban-actions">
            <button type="button" className="ctx-ban-cancel" onClick={() => setView('menu')}>
              Отмена
            </button>
            <button
              type="button"
              className="ctx-ban-confirm"
              onClick={() =>
                run(async () => {
                  const res = await api.banMemberWithReport(serverId, target.userId, {
                    reason: banReason.trim() || undefined,
                    report: banReport || undefined,
                    evidence: banReport && banEvidence.length ? banEvidence.map(({ text, at, channel }) => ({ text, at, channel })) : undefined,
                  });
                  clearEvidence(target.userId);
                  // Жалоба могла не уйти (сосед лежит, суточный предел) — говорим об этом отдельно:
                  // бан уже случился, и молчать про половину действия нельзя.
                  const report = res && typeof res === 'object' ? res.report : undefined;
                  if (banReport && report && !report.sent) {
                    toast('error', 'Жалоба не ушла', 'Забанить получилось. Жалобу попробуйте отправить позже.');
                  }
                  await loadMembers(serverId);
                })
              }
            >
              Забанить
            </button>
          </div>
        </div>
      </ContextMenu>
    );
  }

  if (view === 'mega-poke' && target.voiceChannelId && megaPrice !== null) {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={248}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <PokeComposer
          channelId={target.voiceChannelId}
          userId={target.userId}
          name={target.name}
          price={megaPrice}
          onClose={onClose}
        />
      </ContextMenu>
    );
  }

  if (view === 'poke' && target.voiceChannelId) {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={248}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <PokeComposer
          channelId={target.voiceChannelId}
          userId={target.userId}
          name={target.name}
          onClose={onClose}
        />
      </ContextMenu>
    );
  }

  if (view === 'move') {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={248}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <div className="pcard-sec-label" style={{ padding: '4px 12px 6px' }}>
          Переместить · {target.name}
        </div>
        <div className="ctx-move-list">
          {moveTargets.length === 0 ? (
            <div className="muted" style={{ padding: '4px 12px 8px', fontSize: 13 }}>
              Нет других голосовых каналов.
            </div>
          ) : (
            moveTargets.map((c) => (
              <MenuItem
                key={c.id}
                icon="volume"
                label={c.name}
                onClick={() => run(() => api.voiceMove(target.voiceChannelId!, target.userId, c.id))}
              />
            ))
          )}
        </div>
      </ContextMenu>
    );
  }

  if (view === 'nickname' && bootstrap) {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={260}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        <form
          className="ctx-nick"
          onSubmit={(e) => {
            e.preventDefault();
            void saveNickname();
          }}
        >
          <div className="pcard-sec-label">Ник на сервере · {target.name}</div>
          <input
            autoFocus
            value={nickDraft}
            maxLength={32}
            placeholder={memberOf(target.userId)?.user.displayName ?? 'Обычное имя'}
            onChange={(e) => setNickDraft(e.target.value)}
          />
          <div className="muted ctx-nick-hint">
            Действует только на этом сервере. Пустое поле — вернуть обычное имя.
          </div>
          <div className="ctx-nick-row">
            <button type="button" className="link" onClick={() => setView('menu')}>
              Отмена
            </button>
            <button type="submit" disabled={nickBusy}>
              {nickBusy ? '…' : 'Сохранить'}
            </button>
          </div>
        </form>
      </ContextMenu>
    );
  }

  if (view === 'roles' && bootstrap) {
    return (
      <ContextMenu pos={pos} onClose={onClose} width={260}>
        <button type="button" className="ctx-back" onClick={() => setView('menu')}>
          <Icon name="chevron-right" size={14} /> Назад
        </button>
        {member && me && RolePicker && (
          <RolePicker
            key={JSON.stringify([bootstrap.server.id, target.userId, me.id])}
            serverId={bootstrap.server.id}
            roles={bootstrap.roles}
            members={members}
            member={member}
            selfId={me.id}
            ownerId={bootstrap.server.ownerId}
            canManageRoles={canManageRoles}
            actor={{
              roleIds: bootstrap.member.roleIds,
              guest: !!me.homeInstance,
              bot: !!me.bot,
              admin: has(perms, Permission.ADMINISTRATOR),
            }}
            onChanged={async () => {
              const serverId = bootstrap.server.id;
              const before = useStore.getState().members;
              await loadMembers(serverId);
              const after = useStore.getState();
              if (after.currentServerId === serverId && after.members === before) {
                throw new Error('Не удалось загрузить участников.');
              }
            }}
            onClose={() => setView('menu')}
          />
        )}
      </ContextMenu>
    );
  }

  return (
    <ContextMenu pos={pos} onClose={onClose} width={248}>
      <MenuHeader
        avatar={
          /* Клик по аватару в шапке меню открывает картинку — тот же жест, что и в карточке. */
          <AvatarZoom url={headerAvatarUrl} name={target.name}>
            <Avatar
              url={target.avatarUrl ?? null}
              animatedUrl={headerAnimatedUrl}
              name={target.name}
              size={36}
              fallback="icon"
            />
          </AvatarZoom>
        }
        status={dot}
        name={target.name}
        sub={username ? memberAddress({ username, homeInstance: menuGuestHome }, domain)
          : isSelf ? 'это вы' : dot === 'away' ? AWAY_TEXT : online ? 'в сети' : 'не в сети'}
      />

      {customStatus && (
        <div className="ctx-custom-status">
          {customStatus.emoji && <span className="ctx-custom-emoji">{customStatus.emoji}</span>}
          {customStatus.text}
        </div>
      )}

      {roles.length > 0 && (
        <div className="ctx-roles">
          {roles.map((r) => {
            const hex = r.color ? roleHex(r.color) : null;
            return (
              <span
                key={r.id}
                className="ctx-role-chip"
                style={hex ? { background: hexRgba(hex, 0.16), color: hex } : undefined}
              >
                <span className="ctx-role-dot" style={hex ? { background: hex } : undefined} />
                {r.name}
              </span>
            );
          })}
        </div>
      )}

      {!isSelf && (
        <>
          {/* На телефонном экране профиля громкость — строка самого экрана (`PhoneProfile.tsx`), в «⋮» второй копии нет. */}
          {!(fromProfile && phoneProfile?.isPhone()) &&
            showUserAudio({ isSelf, hasParticipant: !!target.participant, voiceChannelId: target.voiceChannelId, inPresence: inVoicePresence }) && (
            <>
            {/* Personal, client-only audio — persisted across sessions, applies in voice. */}
            <div className="ctx-vol2">
              <div className="ctx-vol2-head">
                <button
                  type="button"
                  className={`ctx-vol2-spk ${audio.muted ? 'on' : ''}`}
                  title={audio.muted ? 'Включить звук' : 'Заглушить для себя'}
                  onClick={() => audio.toggleMuted()}
                >
                  <Icon name={audio.muted || volPct === 0 ? 'volume-off' : 'volume'} size={16} />
                </button>
                <span className="ctx-vol2-label">Громкость</span>
                <button
                  type="button"
                  className={`ctx-vol2-pct ${audio.muted ? 'muted' : volPct > 100 ? 'boost' : ''}`}
                  title="Сбросить к 100%"
                  onClick={() => audio.reset()}
                >
                  {audio.muted ? 'выкл' : `${volPct}%`}
                </button>
                <button type="button" className="ctx-vol2-reset" title="Сбросить к 100%" onClick={() => audio.reset()}>
                  <Icon name="reset" size={13} />
                </button>
              </div>
              <div className="ctx-vol2-track">
                <input
                  className="ctx-vol-range"
                  type="range"
                  min={0}
                  max={MAX_VOLUME}
                  step={0.01}
                  value={audio.muted ? 0 : audio.volume}
                  onChange={(e) => {
                    if (audio.muted) audio.setMuted(false);
                    audio.setVolume(parseFloat(e.target.value));
                  }}
                  onDoubleClick={() => audio.reset()}
                  title="Громкость (только для вас)"
                  style={{ ['--p']: volFrac } as CSSProperties}
                />
                <div className="ctx-vol2-detent" />
              </div>
            </div>
            <MenuItem
              icon={audio.muted ? 'volume-off' : 'mic-off'}
              label={audio.muted ? 'Включить звук' : 'Заглушить для себя'}
              sub="только для вас"
              active={audio.muted}
              onClick={() => audio.toggleMuted()}
            />
            </>
          )}

          <MenuDivider />
          {p && <MenuItem icon="activity" label="Инфо о подключении" onClick={() => setView('connection')} />}
          {!fromProfile && <MenuItem icon="user" label="Профиль" onClick={() => setView('profile')} />}
          {/* Гостю открываем диалог через его дом. В меню оставляем причину отказа у самой кнопки. */}
          {!fromProfile && (
            <MenuItem icon="mail" label="Написать в ЛС" disabled={!!dmReason} sub={dmReason}
              onClick={() => !dmReason && run(() => openDmWith(target.userId))} />
          )}
          {target.bot && renderBotListening?.(target, true)}
          {/* Контакты (`contacts1`), как меню профиля Telegram: «Добавить в контакты» или «Изменить» / «Удалить контакт». */}
          {contactsOn && contacts && (() => {
            const person = {
              id: target.userId,
              username: username ?? target.name,
              // Настоящее имя, не подпись (в ЛС `target.name` — подпись контакта, `peerName.ts`): его ждёт окно «Изменить контакт».
              displayName: member?.user.displayName ?? targetContact?.displayName ?? target.name,
              avatarUrl: target.avatarUrl ?? null,
            };
            return targetContact ? (
              <>
                <MenuItem icon="edit" label="Изменить контакт" onClick={() => run(() => useContacts.getState().openEdit(person, 'edit'))} />
                <MenuItem icon="trash" label="Удалить контакт" onClick={() => run(() => removeContactAsk(person, contactLabel(targetContact)))} />
              </>
            ) : (
              <MenuItem icon="user-plus" label="Добавить в контакты" onClick={() => run(() => useContacts.getState().openEdit(person, 'add'))} />
            );
          })()}
          {/* Вставляем ИМЯ ПОЛЬЗОВАТЕЛЯ, а не отображаемое: упоминание ловится по username
              (`shared/mentions.ts`), и `@Маша` не разбудил бы никого — пункт меню делал вид, что
              сработал, а человек упоминания не получал. */}
          <MenuItem
            icon="at"
            label="Упомянуть"
            onClick={() => run(() => requestMention(menuGuestHome?.domain && username ? `${username}@${menuGuestHome.domain}` : username ?? target.name))}
          />
          {!fromProfile && !me?.homeInstance && (
            <MenuItem
              icon={pushMuted ? 'bell' : 'bell-off'}
              label={pushMuted ? 'Включить пуши от него' : 'Отключить пуши от него'}
              sub={pushMuted ? undefined : 'не будить телефон на его ЛС'}
              active={pushMuted}
              onClick={() => run(() => setPushMuted('dm_user', target.userId, !pushMuted))}
            />
          )}
          {/* «Заблокировать» — в «⋮» профиля, как у Telegram (`ProfileActivity`, пункт `block_contact`); то же окно и тот же вызов,
              что у шапки беседы (`DmChatView.switchDmBlock` — отсюда не импортируется: беседа сама импортирует это меню). */}
          {fromProfile && (!me?.homeInstance || peerBlocked) && (
            <MenuItem
              icon="ban"
              label={peerBlocked ? 'Разблокировать' : 'Заблокировать'}
              danger={!peerBlocked}
              onClick={() => run(() => switchBlock())}
            />
          )}
        </>
      )}

      {isSelf && (
        <>
          {!fromProfile && (
            <>
              <MenuItem icon="user" label="Профиль" onClick={() => setView('profile')} />
              <MenuItem icon="edit" label="Изменить профиль" onClick={editProfile} />
            </>
          )}
          {/* Свой ник — ТОЛЬКО в ветке isSelf (#19/#72). Раньше пункт лежал внутри блока `!isSelf`,
              а `canRename` требует `isSelf` — взаимоисключающе, поэтому не показывался вообще. */}
          {canRename && (
            <MenuItem
              icon="edit"
              label="Изменить ник на сервере"
              onClick={() => {
                setNickDraft(member?.nickname ?? '');
                setView('nickname');
              }}
            />
          )}
          {/* 🔴 Решение ЧЕЛОВЕКА, а не владельца: право тыкать выдаёт сервер, а достаётся конкретному
              человеку (#122). Живёт здесь, а не в кошельке: защита не должна зависеть от того,
              включена ли на сервере экономика. */}
          {pokesOptOut !== null && bootstrap && (
            <MenuItem
              icon="bell-off"
              label={pokesOptOut ? 'Принимать тычки и щипки' : 'Не принимать тычки и щипки'}
              // ⚠️ Один выключатель на оба: тот же флаг закрывает и ПЛАТНЫЙ щипок (аудит 03.09).
              sub="и бесплатные, и платные — только на этом сервере"
              onClick={() => {
                const next = !pokesOptOut;
                setPokesOptOut(next);
                api.setPokesOptOut(bootstrap.server.id, next).catch((e: Error) => {
                  setPokesOptOut(!next); // не сложилось — возвращаем переключатель, а не врём
                  toastError(e);
                });
              }}
            />
          )}
        </>
      )}

      {/* Тык — НЕ модерация: он бытовой («зайди в канал»), поэтому стоит отдельно от блока
          «Модерация» ниже и доступен всем, у кого есть право. Показываем только когда человек
          реально сидит в голосе — иначе тыкать некуда, и бэкенд всё равно откажет. */}
      {canPoke && (
        <MenuItem icon="bell" label="Ткнуть" sub="всплывёт окно со звуком" onClick={() => setView('poke')} />
      )}
      {canDuel && bootstrap && (
        <MenuItem
          icon="gamepad"
          label="Вызвать на дуэль"
          sub="кубики на монеты"
          onClick={() => {
            openActivities({ serverId: bootstrap.server.id, view: 'duel-new', targetId: target.userId });
            onClose();
          }}
        />
      )}

      {/* 🔴 Цена показывается ВСЕГДА, а не только когда хватает монет. Серый пункт без числа человек
          прочитает как «сломалось», а с ценой он объясняет экономику лучше любой справки: видно, что
          есть, сколько стоит и сколько не хватает.
          ⚠️ Причину недоступности здесь НЕ раскрываем дальше «не хватает монет». Отказы про
          получателя (отключил приём, «не беспокоить», уже натыкали за сутки) приходят с сервера
          текстом при попытке — иначе меню превратилось бы в способ выяснять чужие настройки (#122). */}
      {canPoke && megaPrice !== null && (
        <MenuItem
          icon="bell"
          label="Ущипнуть"
          sub={
            myBalance < megaPrice
              ? `${megaPrice} ${currencyName} · не хватает ${megaPrice - myBalance}`
              : `${megaPrice} ${currencyName} · перья, тряска и звук`
          }
          disabled={myBalance < megaPrice}
          onClick={() => setView('mega-poke')}
        />
      )}

      {member && me && (canManageRoles || canDelegateRoles) && (
        <>
          <MenuDivider />
          <MenuItem icon="users" label="Роли" onClick={() => void openRolePicker()} />
        </>
      )}

      {(canMute || canMove || canKick || canBan) && (
        <>
          <MenuDivider />
          <MenuSection>Модерация</MenuSection>
          {canMute && (
            <MenuItem
              icon={serverMuted ? 'mic' : 'mic-off'}
              label={serverMuted ? 'Снять серверный мьют' : 'Заглушить на сервере'}
              onClick={() => run(() => api.voiceMute(target.voiceChannelId!, target.userId, !serverMuted))}
            />
          )}
          {moveTargets.length > 0 && (
            <MenuItem icon="volume" label="Переместить в…" submenu onClick={() => setView('move')} />
          )}
          {canMove && (
            <MenuItem
              icon="leave"
              label="Отключить от голоса"
              danger
              onClick={() => run(() => api.voiceDisconnect(target.voiceChannelId!, target.userId))}
            />
          )}
          {canKick && bootstrap && (
            <MenuItem
              icon="logout"
              label="Кикнуть с сервера"
              danger
              onClick={() =>
                run(async () => {
                  const ok = await confirmAction({
                    title: `Кикнуть ${target.name} с сервера?`,
                    body: 'Сообщения останутся. Вернуться можно по новому приглашению.',
                    tone: 'danger',
                    confirmLabel: 'Кикнуть',
                  });
                  if (ok) await api.kickMember(bootstrap.server.id, target.userId);
                })
              }
            />
          )}
          {canBan && bootstrap && (
            <MenuItem
              icon="ban"
              label="Забанить"
              danger
              onClick={() => {
                setBanReason('');
                setView('ban');
              }}
            />
          )}
        </>
      )}
    </ContextMenu>
  );
}
