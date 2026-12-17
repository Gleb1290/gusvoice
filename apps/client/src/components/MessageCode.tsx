import { useEffect, useState } from 'react';
import { draftFormat, messageBlocks, type MessageBlock } from '../messageCode';
import { renderMessageText } from '../messageText';
import { Icon } from './Icon';

type Code = Exclude<MessageBlock, string>;

function CodeBlock({ block }: { block: Code }) {
  const [status, setStatus] = useState<'done' | 'failed' | null>(null);
  useEffect(() => {
    if (!status) return;
    const id = setTimeout(() => setStatus(null), 2000);
    return () => clearTimeout(id);
  }, [status]);
  const label = status === 'done' ? 'Скопировано' : status === 'failed' ? 'Не удалось скопировать' : 'Копировать';
  const title = block.command ? 'Команда' : block.language || 'Код';
  return (
    <div className="md-code-block">
      <div className="md-code-tools" data-label={title}>
        <button type="button" aria-label={status ? label : block.command ? 'Скопировать команду' : 'Скопировать код'}
          aria-live="polite" data-label={label} onPointerDown={(e) => e.stopPropagation()}
          onClick={async (e) => {
            e.stopPropagation();
            try {
              await navigator.clipboard.writeText(block.code);
              setStatus('done');
            } catch {
              setStatus('failed');
            }
          }}>
          <Icon name={status === 'done' ? 'check' : 'copy'} size={14} />
        </button>
      </div>
      <pre className="md-pre"><code>{block.code}</code></pre>
    </div>
  );
}

export function codeBlocks(content: string) {
  return messageBlocks(content).map((part, i) => typeof part === 'string' ? part :
    <CodeBlock key={`code-${i}`} block={part} />);
}

export function DraftFormatPreview({ text }: { text: string }) {
  const format = draftFormat(text);
  if (!format) return null;
  return (
    <details className="md-draft">
      <summary>{format} · Предпросмотр</summary>
      <div className="message-body">
        {renderMessageText(text, url => url, undefined, undefined, false, value =>
          messageBlocks(value).map((part, i) => typeof part === 'string' ? part :
            <pre key={i} className="md-pre"><code>{part.code}</code></pre>))}
      </div>
    </details>
  );
}
