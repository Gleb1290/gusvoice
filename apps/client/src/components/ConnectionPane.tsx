import { accessProblem, type EntryProblem } from './InstanceUnreachable';
import { Icon } from './Icon';
import './connectionPane.css';

/** У приложения есть другие рабочие подключения. Ошибка относится только к выбранному месту. */
export function ConnectionPane({ problem, onRetry }: { problem: EntryProblem; onRetry: () => void }) {
  const waiting = problem === 'checking';
  const retrying = problem === 'unreachable' || problem === 'servers';
  const restriction = accessProblem(problem);
  return (
    <section className="connection-pane" aria-live="polite" aria-busy={waiting}>
      {waiting ? (
        <div className="connection-skeleton" aria-label="Загружаем каналы" role="status">
          <span /><span /><span />
        </div>
      ) : restriction ? (
        <>
          <strong>{restriction.title}</strong>
          <span className="muted">{restriction.detail}</span>
        </>
      ) : (
        <>
          <strong>{retrying ? 'Сервер временно недоступен' : 'Доступ к серверу не подтверждён'}</strong>
          <span className="muted">{retrying
            ? 'Подключимся автоматически. Можно открыть другой сервер.'
            : 'Не удалось проверить вход. Проверьте раздел «Серверы и доступ».'}</span>
          <button type="button" className="ghost" onClick={onRetry}>
            <Icon name="reset" size={16} /> Повторить
          </button>
        </>
      )}
    </section>
  );
}
