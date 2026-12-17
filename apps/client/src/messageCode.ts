/** Разбираем для показа. Никогда не достраиваем URL, не снимаем приглашение оболочки,
 * не объединяем строки и не добавляем в сообщение невидимые символы или ограждения. */
export type MessageBlock = string | { code: string; language: string; command: boolean };

const tools = new Set((
  'curl curl.exe wget git docker docker-compose kubectl helm npm npx pnpm yarn bun deno node python python2 python3 ' +
  'pip pip3 cargo apt apt-get dnf pacman brew ssh scp rsync systemctl journalctl chmod chown mkdir cd ls cp mv rm ' +
  'cat echo printf grep sed awk tar unzip bash sh zsh pwsh powershell powershell.exe cmd cmd.exe winget choco irm iwr iex'
).split(' '));
const cmdlet = /^(?:Get|Set|New|Start|Stop|Install|Invoke|Remove|Write|Test|Select|ConvertTo|ConvertFrom)-[a-z][\w-]*$/i;
const continuation = /(?:\\|&&|\|\|?|\^|`)[ \t]*$/;

export function isCommand(line: string): boolean {
  const command = line.trimStart().replace(/^(?:(?:sudo|doas|env|\w+=\S+)[ \t]+)+/, '');
  const match = /^(\S+)[ \t]+(\S.*)/.exec(command);
  if (!match) return false;
  const [, name, args] = match;
  if (cmdlet.test(name) || /^(?:\.\.?[\\/]|[a-z]:\\)/i.test(name)) return true;
  if (/^[\w./-]+$/.test(name) && /^--?[\w-]+[ \t]+.*https?:\/\/\S+/i.test(args)) return true;
  if (name === 'go') return /^(?:mod|run|get|build|test|install|version|fmt)\b/.test(args);
  if (name === 'find') return /^[./-]/.test(args);
  return tools.has(name.toLowerCase()) && /^[\x21-\x7e]/.test(args);
}

function addLines(parts: MessageBlock[], text: string) {
  const lines = text.split('\n');
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!isCommand(lines[i])) continue;
    if (i > start) parts.push(lines.slice(start, i).join('\n') + '\n');
    const first = i;
    while (i + 1 < lines.length && lines[i + 1].trim() &&
      (continuation.test(lines[i]) || isCommand(lines[i + 1]))) i++;
    parts.push({ code: lines.slice(first, i + 1).join('\n'), language: '', command: true });
    start = i + 1;
    if (start < lines.length) parts.push('\n');
  }
  if (start < lines.length) parts.push(lines.slice(start).join('\n'));
}

export function messageBlocks(content: string): MessageBlock[] {
  const parts: MessageBlock[] = [];
  const text = content.replace(/\r\n?/g, '\n');
  let start = 0;
  for (const m of text.matchAll(/(`{3}|~{3})([\s\S]*?)\1/g)) {
    if (m.index > start) addLines(parts, text.slice(start, m.index));
    const language = /^[ \t]*([\w#+.-]*)[ \t]*\n/.exec(m[2]);
    const code = m[2].slice(language?.[0].length ?? 0).replace(/\n$/, '');
    parts.push({ code, language: language?.[1] ?? '', command: false });
    start = m.index + m[0].length;
  }
  if (start < text.length) addLines(parts, text.slice(start));
  return parts;
}

/** Карточки ссылок не должны обращаться по URL из примеров кода. */
export function proseForPreviews(text: string): string {
  return messageBlocks(text).map(part => typeof part === 'string' ? part.replace(/`[^`\n]+`/g, ' ') : ' ').join('');
}

/** В меню одиночного блока копируем то же, что и кнопкой. У смешанного
 * сообщения сохраняем исходный Markdown, включая все пояснения. */
export function messageCopyText(text: string): string {
  const inline = /^`([^`\n]+)`$/.exec(text);
  if (inline) return inline[1];
  const parts = messageBlocks(text);
  return parts.length === 1 && typeof parts[0] !== 'string' ? parts[0].code : text;
}

export function draftFormat(text: string): 'Команда' | 'Код' | 'Markdown' | null {
  const parts = messageBlocks(text);
  if (parts.length === 1 && typeof parts[0] !== 'string') return parts[0].command ? 'Команда' : 'Код';
  if (parts.some(part => typeof part !== 'string') || /(?:^|\n)[ \t]*> |`[^`\n]+`|(\*\*|__|~~|\|\|)[^\n]+?\1/.test(text)) return 'Markdown';
  return null;
}

export function inLiteralText(value: string, caret: number): boolean {
  const before = value.slice(0, caret);
  const last = messageBlocks(before).at(-1);
  if (last && typeof last !== 'string') return true;
  return (before.split('```').length % 2 === 0 || before.split('~~~').length % 2 === 0 ||
    before.slice(before.lastIndexOf('\n') + 1).split('`').length % 2 === 0);
}
