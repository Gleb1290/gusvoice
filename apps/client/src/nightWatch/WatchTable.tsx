import { GameWindowButton } from '../components/GameWindow';
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react';
import { WHEEL_PICKS, WHEEL_SECTORS, WHEEL_COOLDOWN_MS, WHEEL_BET_WINDOW_MS, WHEEL_SPIN_MS, wheelPayout, type WheelPick, type WheelRoundDto } from '@gusvoice/shared';
import { betsByUser, clockLabel, multiplierLabel, pickSectors, WHEEL_FORCED_TEXT, type WheelView } from '../wheelRules';
import { Cabin } from './Cabin';
import { presentation } from './presentation';
import './watch.css';

const icons={sound:'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8M19 5q7 7 0 14',silent:'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6M22 9l-6 6',spin:'M20 6v6h-6M20 12a8 8 0 1 0-2 5',back:'M15 5l-7 7 7 7',close:'M5 5l14 14M19 5L5 19',book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',clock:'M9 2h6M12 2v3M18 7l2-2M12 9v5l3 2M21 14a9 9 0 1 1-18 0 9 9 0 0 1 18 0',users:'M15 21v-2a6 5 0 0 0-13 0v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4q6 3 0 7M18 15q4 1 4 6'};
const palette = {
  1:['#fff1a4','#ffcb59','#d0781a','#7f3011','#5d280d'],
  3:['#7ffedd','#1fbf99','#06706a','#02394c','#023438'],
  5:['#95ddff','#2f99ec','#274dbe','#212968','#102358'],
  10:['#e8b3ff','#a25de7','#6a36af','#461477','#311248'],
  20:['#ffad78','#fb5340','#c31f38','#71152d','#650d1b']
};
function Glyph({ name }: { name: keyof typeof icons }) {
  return <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg></i>;
}

const fmt = (n: number | null) => n === null ? '—' : n.toLocaleString('ru-RU');
const color = (pick: WheelPick) => ({ '--c': palette[pick][1], '--deep': palette[pick][4] } as CSSProperties);
interface Props {
  loadCast: () => Promise<Record<string, string>>;
  view: WheelView;
  saved: WheelRoundDto | null;
  me: string | null;
  now: number;
  balance: number;
  coin: ReactNode;
  rules: ReactNode;
  nameOf: (id: string) => string;
  avatarOf: (id: string) => string | null;
  close: () => void;
  back: () => void;
  failed: (flag: boolean) => void;
  paused: boolean;
  deaf: boolean;
  volume: number;
  adjust: (value: number) => void;
  canBet: boolean;
  inVoice: boolean;
  busy: boolean;
  cap: number;
  pick: WheelPick | null;
  choose: (p: WheelPick) => void;
  presets: number[];
  amount: number;
  raw: string;
  setRaw: (v: string) => void;
  submit: () => void;
  spin?: { onClick: () => void; disabled: boolean; label: string };
  error: string | null;
}

function VolumeControl({ volume, adjust, deaf }: { volume: number; adjust: (v: number) => void; deaf: boolean }) {
  const [open, setOpen] = useState(false);
  const last = useRef(volume || 100);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (volume) last.current = volume;
  }, [volume]);
  useEffect(() => {
    if (!open) return;
    const doc = box.current!.ownerDocument;
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const close = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    doc.addEventListener('keydown', close, true);
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('focusin', outside, true);
    return () => {
      doc.removeEventListener('keydown', close, true);
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('focusin', outside, true);
    };
  }, [open]);
  const label = 'Громкость колеса · ' + volume + '%';
  return <div className="nw-volume" ref={box}>
    <button ref={button} className="nw-id-sound" title={label} aria-label={label} aria-expanded={open}
      onClick={() => setOpen(v => !v)}><Glyph name={!volume || deaf ? 'silent' : 'sound'} /></button>
    {open && <div className="nw-mixer">
      <button aria-label={volume ? 'Выключить звук колеса' : 'Включить звук колеса'}
        onClick={() => adjust(volume ? 0 : last.current)}><Glyph name={volume ? 'sound' : 'silent'} /></button>
      <input aria-label="Громкость колеса" type="range" min={0} max={100} step={1} value={volume}
        onChange={e => adjust(e.currentTarget.valueAsNumber)} />
      <output>{volume}%</output>
    </div>}
  </div>;
}

export function WatchTable(p: Props) {
  const { view, me, saved, now, coin, pick, amount, raw, cap } = p;
  const { round, last } = view;
  const frame = presentation(view, saved, me, now);
  const { result, phase, stake, net, pay, share, hit, mode } = frame;
  const groups = betsByUser((round ?? saved)?.bets ?? []);
  const mine = groups.find(g => g.userId === me);
  const details = useRef<HTMLDialogElement>(null);
  const history = !round && !result && last;
  const rolled = result && WHEEL_SECTORS[result.sector];
  // The chest bursts 2.57 s into the shot. Leave the wallet authoritative throughout.
  const reveal = result && (!result.jackpotHit || matchMedia('(prefers-reduced-motion: reduce)').matches ||
    now + view.skewMs >= Date.parse(result.settledAt) + 2570);
  const spinning = phase.kind === 'spinning';
  const open = !spinning && !result;
  const left = phase.kind === 'idle' ? WHEEL_BET_WINDOW_MS : phase.leftMs;
  const span = spinning ? WHEEL_SPIN_MS : result ? WHEEL_COOLDOWN_MS : WHEEL_BET_WINDOW_MS;
  const label = !view.enabled ? 'Игры выключены' : result ? 'Новый раунд через' : spinning
    ? left ? 'Вращение' : 'Ждём итог' : phase.kind === 'idle' ? 'Первая ставка' : left ? 'Приём ставок' : 'Ставки закрыты';
  const timer = { '--progress': Math.min(100, Math.ceil(left / span * 30) * 100 / 30) + '%', '--hot': result ? '#8ac1ff' : left < 5000 ? '#ffae69' : undefined } as CSSProperties;
  const verdict = !result ? 'Идёт вращение' : result.jackpotHit ? 'Джекпот!' : !stake ? 'Итог раунда'
    : (net ?? 0) > 0 ? 'Победа!' : net === 0 ? 'Без потерь' : hit ? 'Возврат' : 'Мимо!';
  const over = Number(raw) > cap;
  const valid = p.canBet && pick && amount > 0 && !over && !round?.bets.some(b => b.userId === me && b.pick === pick);
  const action = p.busy ? 'Отправляем…' : !view.enabled || !left ? 'Ставки закрыты' : !p.inVoice ? 'Нужен голосовой канал'
    : !cap ? 'Нет доступной суммы' : !pick ? 'Выбери число' : over ? 'Максимум ' + fmt(cap) : !amount ? 'Укажи сумму'
    : 'Поставить ' + fmt(amount) + ' на «' + pick + '»';
  const hint = !p.inVoice ? 'Для ставки зайди в голосовой канал этого сервера' : !cap ? (p.balance ? 'Дневной лимит исчерпан' : 'В кошельке нет монет')
    : valid && pick ? <>При выигрыше <b>{fmt(wheelPayout(pick, amount, WHEEL_SECTORS.indexOf(pick)))}</b>{coin}</>
    : round && stake ? 'Твои ставки · ' + fmt(stake) : history ? 'Прошлый раунд · выпало ' + WHEEL_SECTORS[history.sector] : '30 секунд с первой ставки';
  const breakdown = result ? (result.jackpotHit && (share || stake) ? 'За число ' + fmt(hit) + ' · Из сундука ' + fmt(share)
    : hit ? 'Выигрыш за число · ' + fmt(hit) : stake === null ? 'Нет снимка ставок' : stake ? 'В этот раз мимо' : 'В этом раунде ты зритель') : 'Ставки закрыты';
  const title = history ? 'Прошлые ставки' : 'Ставки раунда';
  return <div className="nw-shell" role="dialog" aria-modal="true" aria-label="Колесо гусей-пиратов" onClick={e => e.stopPropagation()}>
    <div className="nw-table">
      <header>
        <button className="back" aria-label="К выбору игр" onClick={p.back}><Glyph name="back" /><span>К играм</span></button>
        <strong>Колесо гусей-пиратов</strong><span className="space" />
        <b className="cash" title="В кошельке">{coin}{fmt(p.balance)}</b>
        <div className="help"><Glyph name="book" />{p.rules}</div>
        <GameWindowButton />
        <VolumeControl volume={p.volume} adjust={p.adjust} deaf={p.deaf} />
        <button onClick={p.close} aria-label="Закрыть"><Glyph name="close" /></button>
      </header>
      <section className="stage">
        <Cabin frame={frame} loadCast={p.loadCast} paused={p.paused} silent={!p.volume || p.deaf} onFail={p.failed} />
        <div className="prize"><span>{reveal && result?.jackpotHit ? 'РАЗДАНО' : 'ДЖЕКПОТ'}</span><strong>{coin}<b>{fmt(result?.jackpotHit ? result.jackpotPaid : view.jackpot)}</b></strong></div>
      </section>
      <aside>
        <div className="timer" style={timer}><div className="clock"><Glyph name="clock" />{label}<b>{clockLabel(left).padStart(5, '0')}</b></div><div className="gauge" /></div>
        <section className="bets">
          <div className="label">{result ? 'Результат раунда' : spinning ? 'Ставки приняты' : 'Выбери число'}</div>
          <div className="numbers">{WHEEL_PICKS.map(n => {
            const bet = (round || result) && mine?.bets.find(b => b.pick === n);
            return <button key={n} style={color(n)} disabled={!p.canBet || !!bet || !cap} aria-pressed={!!bet || (open && pick === n)}
              title={bet ? 'Поставлено ' + fmt(bet.amount) : pickSectors(n) + ' из 25 секторов'}
              className={[(open && pick === n) ? 'selected' : '', bet ? 'mine' : '', rolled === n ? 'lit' : ''].join(' ')}
              onClick={() => p.choose(n)}><b>{n}</b><span>{multiplierLabel(n)}</span></button>;
          })}</div>
          {open ? <div className="field">
            <div className="label">Сумма ставки<small>до {fmt(cap)}</small></div>
            <div className="values">
              {p.presets.map(n => <button key={n} className={amount === n && !over ? 'selected' : ''} disabled={!p.canBet} onClick={() => p.setRaw(String(n))}>{n}</button>)}
              <label>{coin}<input className="nw-id-amount" inputMode="numeric" aria-label="Сумма ставки" value={raw}
                placeholder={String(amount)} disabled={!p.canBet || !cap} maxLength={10} onChange={e => p.setRaw(e.target.value.replace(/\D/g, ''))} /></label>
            </div>
          </div> : <div className="nw-id-summary">
            <span>Ставки<strong>{fmt(stake)}</strong></span>
            <span>Выплата<strong>{fmt(reveal ? pay : null)}</strong></span>
            <span>Итог<strong className={!net || !reveal ? '' : net > 0 ? 'positive' : 'negative'}>{reveal && net && net > 0 ? '+' : ''}{fmt(reveal ? net : null)}</strong></span>
          </div>}
          <div className="submit">
            <div className="actions">
              {open ? <>
                <button className="nw-id-submit" disabled={!valid} hidden={!!p.spin && (!pick || !cap)} onClick={p.submit}>{action}</button>
                {p.spin && <button className="nw-id-spin" disabled={p.spin.disabled} onClick={p.spin.onClick}><Glyph name="spin" />{p.spin.label}</button>}
              </> : <div className={'nw-id-verdict ' + (reveal ? mode : result ? '' : 'rolling')} role="status">
                {(!result || reveal) && <span>{verdict}</span>}{result && <b>Выпало {rolled}</b>}
              </div>}
            </div>
            <div className={'profit' + (p.error && open ? ' error' : '')} aria-live="polite">{open ? p.error || hint : result?.forced ? WHEEL_FORCED_TEXT : result && !reveal ? null : breakdown}</div>
          </div>
        </section>
        <section className="players">
          <div className="label"><Glyph name="users" />{title} <small>{!round && last && !saved ? '—' : groups.length}</small>
            {!!groups.length && <button className="nw-id-more" onClick={() => details.current?.showModal()}>Подробнее ›</button>}
          </div>
          <div className="list">
            {!groups.length && <div className="empty">{last && !round ? 'Ставки этого раунда не сохранены' : 'Пока никто не поставил'}</div>}
            {groups.slice(0, 4).map(({userId, bets, total}, i) => {
              const name = p.nameOf(userId), avatar = p.avatarOf(userId);
              return <div key={userId} className={'row' + (userId === me ? ' me' : '')}>
                <em style={{background: ['#953548','#365a91','#2a7878','#995d16'][i]}}>{avatar ? <img alt="" src={avatar} /> : name[0]}</em>
                <span title={name}>{name}</span><div className="tags"><b style={color(bets[0].pick)}>{bets.length > 1 ? bets.length + '×' : bets[0].pick}</b></div>
                <strong>{fmt(total)}{coin}</strong>
              </div>;
            })}
          </div>
          <dialog key={round?.id ?? last?.id} ref={details} aria-label={title} onKeyDown={e => e.stopPropagation()}>
            <div className="dhead"><h2>{title}</h2><button className="x" aria-label="Закрыть ставки" onClick={() => details.current?.close()}>×</button></div>
            {groups.map(g => <div key={g.userId} className="person"><b>{fmt(g.total)} монет</b>{p.nameOf(g.userId)}
              <div>{g.bets.map(b => 'На ' + b.pick + ' — ' + fmt(b.amount)).join(' · ')}</div></div>)}
          </dialog>
        </section>
      </aside>
    </div>
  </div>;
}
