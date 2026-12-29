import type { EntryTarget } from '../entryRules';
import { Goose } from './Goose';

export type EntryProblem = 'checking' | 'unreachable' | 'refused' | 'guest' | 'servers'
  | 'banned' | 'paused' | 'revoked';

/** Один и тот же отказ при запуске и при открытии отдельного сервера. */
export function accessProblem(problem: EntryProblem) {
  switch (problem) {
    case 'banned': return {
      title: 'Вход на площадку запрещён',
      detail: 'Администратор закрыл доступ. Если это ошибка, свяжитесь с ним.',
    };
    case 'paused': return {
      title: 'Связь между площадками приостановлена',
      detail: 'Войти сюда можно будет, когда администраторы восстановят связь.',
    };
    case 'revoked': return {
      title: 'Доступ к серверу не подтверждён',
      detail: 'Доступ этого устройства отозван. Подтвердите вход заново в разделе «Серверы и доступ».',
    };
    case 'guest': return {
      title: 'Доступ к серверу не подтверждён',
      detail: 'Нужна связь с вашей домашней площадкой. Подтвердите вход в разделе «Серверы и доступ».',
    };
    default: return null;
  }
}

export function EntryChoices({
  targets,
  onSelect,
}: {
  targets: readonly EntryTarget[];
  onSelect: (id: string) => void;
}) {
  return targets.map(({ id, host }) => (
    <button key={id} type="button" className="ghost" onClick={() => onSelect(id)}>
      Перейти в «{host}»
    </button>
  ));
}

/** Нейтральная навигация доступна с первого кадра, пока проверяется текущий инстанс. */
export function InstanceUnreachable({
  problem,
  host,
  savedSession,
  notice,
  targets,
  onSelect,
  onRetry,
  onReturnToVoice,
  onLeaveVoice,
}: {
  problem: EntryProblem;
  host: string;
  savedSession: boolean;
  notice: string | null;
  targets: readonly EntryTarget[];
  onSelect: (id: string) => void;
  onRetry?: () => void;
  onReturnToVoice?: () => void;
  onLeaveVoice?: () => void;
}) {
  const checking = problem === 'checking';
  const restriction = accessProblem(problem);
  const title = restriction ? restriction.title : checking
    ? `Подключаемся к «${host}»…`
    : problem === 'unreachable'
      ? `«${host}» сейчас не отвечает`
      : problem === 'refused'
        ? `Не удалось проверить вход на «${host}»`
        : problem === 'servers'
          ? 'Не удалось загрузить список серверов'
          : `Не удалось подключиться к «${host}»`;

  return (
    <div className="center muted unreachable">
      {!checking && <Goose pose="look" size={104} />}
      <h2 aria-live="polite">{title}</h2>
      {restriction && <p><bdi>{host}</bdi> · {restriction.detail}</p>}
      {notice && <p>{notice}</p>}
      {problem === 'unreachable' && savedSession && <p>Вход сохранён. Попробуйте подключиться снова.</p>}
      {problem === 'refused' && <p>Инстанс ответил, но проверка не прошла.</p>}
      {problem === 'servers' && <p>Вы вошли на «{host}». Попробуйте загрузить список ещё раз.</p>}
      <div className="unreachable-actions">
        {!restriction && onRetry && <button type="button" onClick={onRetry}>Попробовать снова</button>}
        {onReturnToVoice && (
          <button type="button" onClick={onReturnToVoice}>Вернуться к инстансу голосового канала</button>
        )}
        <EntryChoices targets={targets} onSelect={onSelect} />
        {onLeaveVoice && (
          <button type="button" className="ghost" onClick={onLeaveVoice}>Выйти из голосового канала</button>
        )}
      </div>
    </div>
  );
}
