import { useEffect, useState } from 'react';
import { api } from '../api';
import { isMockEconomy, mockUserCard } from '../benchMock';
import coinDefaultIcon from '../assets/guscoin.svg';
import { economyNumber, gamesView, type UserEconomyCard } from '../economy';
import { ensureEconomy } from '../economyClient';
import { ensureGameTitles } from '../gameBoardClient';
import { useStore } from '../store';
import { toast, toastError } from '../toast';
import { titlesOf } from './GameBoard';
import { GameTitleChip } from './GameTitleChip';

/** Общий экономический блок для карточек профиля. Чужие данные определяет ответ API. */
export function ProfileEconomy({
  userId,
  name,
  isSelf = false,
  onDone,
}: {
  userId: string;
  name: string;
  isSelf?: boolean;
  /** Дать хозяину карточки закрыться после удачного жеста; необязательно. */
  onDone?: () => void;
}) {
  const serverId = useStore((s) => s.bootstrap?.server.id);
  const economy = useStore((s) => (serverId ? s.economy[serverId] : undefined));
  const myChannel = useStore((s) => s.voice?.channelId);
  /**
   * Сидит ли собеседник в ТОМ ЖЕ голосовом канале, что и я.
   *
   * ⚠️ Считается из общей карты presence, а не приходит пропом: шторка на мобиле открывается из
   * списка участников, который про голос ничего не знает, и проп пришлось бы протаскивать через
   * два экрана — а разойтись он мог бы в любом из них.
   */
  const together = useStore(
    (s) => !!myChannel && !!s.presence[myChannel]?.some((p) => p.userId === userId),
  );
  const [loaded, setLoaded] = useState<{ serverId: string; userId: string; card: UserEconomyCard | null }>();
  const [busy, setBusy] = useState(false);
  /**
   * Звания прошлого месяца (этап 6) — чипами под уровнем, как корона у ника: одно место, не у каждого сообщения. Берём из
   * общего списка званий сервера (`games/titles`, кэш на 10 мин), отдельного поля в карточке нет; отказавшийся от игр в
   * носителях не значится — и тут пусто.
   */
  const gamesOn = !!economy && (!isSelf || !!economy.seasonRank) && !!gamesView(economy);
  const titleDto = useStore((s) => (serverId ? s.gameTitles[serverId] : undefined));
  useEffect(() => {
    if (gamesOn && serverId) ensureGameTitles(serverId);
  }, [gamesOn, serverId]);
  const titles = gamesOn ? titlesOf(titleDto, userId) : [];

  useEffect(() => {
    if (isSelf || !serverId || !economy?.enabled) return;
    let alive = true;
    api
      .userEconomy(serverId, userId)
      .then((r) => alive && setLoaded({ serverId, userId, card: r.card }))
      // Молчим: карточка профиля не должна ругаться из-за украшения. Нет данных — нет блока.
      // ⚠️ На стенде подставляем макет: настоящий запрос при выключенной экономике честно вернёт
      // «нечего показывать», и блок было бы не проверить.
      .catch(() => alive && setLoaded({ serverId, userId, card: isMockEconomy() ? mockUserCard() : null }));
    return () => {
      alive = false;
    };
  }, [isSelf, serverId, userId, economy?.enabled]);

  async function tip() {
    if (!serverId || !myChannel) return;
    setBusy(true);
    try {
      const r = await api.tip(myChannel, userId);
      toast('success', 'Тип отправлен', `${name}: +${r.credited} ${economy?.currencyName ?? ''}`);
      // Свой баланс приедет пушем; перезапрос — страховка, его провал не должен превращать
      // состоявшийся жест в ложную ошибку.
      ensureEconomy(serverId, true);
      onDone?.();
    } catch (e) {
      // ⚠️ Текст отказа приходит с сервера уже человеческим (`tipRules.ts`) — не подменять догадкой.
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!economy?.enabled) return null;

  const card: UserEconomyCard | null | undefined = isSelf
    ? economy.seasonRank && { balance: economy.wallet.balance, level: economy.level, seasonRank: economy.seasonRank }
    : loaded?.serverId === serverId && loaded?.userId === userId ? loaded.card : null;
  if (!card) return null;

  const rank = card.seasonRank;

  return (
    <div className="pe">
      <div className="pe-row">
        <span className="pe-level" title={`Постоянный уровень ${economyNumber.format(card.level.level)}`}>
          <span className="pe-level-num">{economyNumber.format(card.level.level)}</span>
          {card.level.title}
        </span>
        <span className="pe-balance">
          {/* Иконка валюты сервера, с откатом на нашу монетку — как в чипе шапки. */}
          <img className="pe-coin" src={economy.iconUrl || coinDefaultIcon} alt="" />
          {economyNumber.format(card.balance)}
        </span>
      </div>
      {rank && (
        <div className="pe-season">
          <div className="level-hint">Звание сезона</div>
          <strong>{rank.title}</strong>
          {rank.legacyLevelTitle && <div className="level-hint">«{rank.legacyLevelTitle}» · за 33-й уровень</div>}
          {rank.history.length > 0 && (
            <details className="level-details">
              <summary>История званий</summary>
              <ul className="level-history">
                {rank.history.map((entry) => (
                  <li key={entry.seasonId}><span>{entry.seasonName}</span><strong>{entry.title}</strong></li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {titles.length > 0 && (
        <div className="pe-titles">
          {titles.slice(0, 3).map((t) => (
            <GameTitleChip key={t.key} titleKey={t.key} name={t.name} />
          ))}
        </div>
      )}
      {!isSelf && (
        <button
          type="button"
          className="pe-tip"
          disabled={!together || busy}
          title={together ? `Типнуть · ${name}` : 'Типнуть можно тому, кто сидит с тобой в голосовом канале'}
          onClick={() => void tip()}
        >
          <img className="pe-coin" src={economy.iconUrl || coinDefaultIcon} alt="" />
          Типнуть
        </button>
      )}
    </div>
  );
}
