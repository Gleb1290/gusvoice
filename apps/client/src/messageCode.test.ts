import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, Fragment } from 'react';
import { messageBlocks, draftFormat, inLiteralText, isCommand, messageCopyText } from './messageCode';
import { codeBlocks } from './components/MessageCode';
import { renderMessageText } from './messageText';
import { composerPreviewLink, previewUrls } from './linkPreviewRules';

const url = 'https://files.example.org/team/project/raw/branch/main/assets/subfolder/файл_1.sh?x=a%20b&y=2#L10';
const command = 'curl -fL -o /tmp/test.sh \\\n  ' + url + ' &&\nsh /tmp/test.sh';
const block = (code: string) => ({ code, command: true, language: '' });

it('команда из трёх строк сохраняет адрес, отступы, обратную косую и продолжение &&', () => {
  assert.deepEqual(messageBlocks(command.replaceAll('\n', '\r\n')), [block(command)]);
  assert.equal(draftFormat(command), 'Команда');
});

it('операторы оболочки, маски, эмодзи и упоминания остаются буквальными', () => {
  const text = 'cp *.md *.txt\necho :fire: || echo @here || exit 1';
  const markup = renderToStaticMarkup(createElement(Fragment, null,
    renderMessageText(text, () => assert.fail(), () => assert.fail(), [], false, codeBlocks)));
  assert.ok(markup.includes('<code>' + text + '</code>'));
  assert.ok(markup.includes('Скопировать команду'));
});

it('защищает флаги, перенаправление вывода и продолжение PowerShell ещё при вводе', () => {
  for (const text of ['git log --', 'echo hi >>', 'Invoke-WebRequest `\n  -Uri ' + url, '```bash\nls --']) {
    assert.equal(inLiteralText(text, text.length), true);
  }
  assert.equal(inLiteralText('текст --', 8), false);
});

it('при копировании из Markdown снимается только разметка блока и одна граничная новая строка', () => {
  const code = '  echo "а   б"\n\n\n\t# > * · ||\n';
  for (const fence of ['```', '~~~']) {
    const source = fence + 'c++\n' + code + '\n' + fence;
    assert.deepEqual(messageBlocks(source), [{ code, command: false, language: 'c++' }]);
    assert.equal(draftFormat(source), 'Код');
  }
});

it('отделяет пояснение от команды, не захватывает следующую фразу', () => {
  assert.deepEqual(messageBlocks('Выполни\n' + command + '\nГотово'), ['Выполни\n', block(command), '\n', 'Готово']);
});

it('обычная фраза, цитата, список и ссылка остаются текстом', () => {
  for (const text of ['Go to the page', 'git это удобно', 'find my keys', '> пример', 'Ссылка ' + url, '- команда', url]) {
    assert.equal(isCommand(text), false);
    assert.deepEqual(messageBlocks(text), [text]);
  }
});

it('превью не обращается по адресам из команд, строчного и блочного кода', () => {
  const sample = '`' + url + '`\n' + command + '\n```ts\n' + url + '\n```';
  assert.deepEqual(previewUrls(sample), []);
  assert.equal(composerPreviewLink(sample + '\nСм. https://docs.example.org/'), 'https://docs.example.org/');
});

it('вставка Markdown распознаётся даже внутри обычного текста', () => {
  for (const text of ['**Текст**', 'См. `foo()`', '> Цитата', 'Пример\n```sh\nls\n```']) {
    assert.equal(draftFormat(text), 'Markdown');
  }
  assert.equal(draftFormat('Привет!'), null);
});

it('после закрытого блока возвращаются обычные подсказки', () => {
  const text = '~~~bash\necho hello\n~~~\nтеперь --';
  assert.equal(inLiteralText(text, text.length), false);
});

it('меню копирует одиночный код без ограждений, смешанное сообщение целиком', () => {
  const fenced = '```bash\n' + command + '\n```';
  assert.equal(messageCopyText(fenced), command);
  assert.equal(messageCopyText('`cp *.md *.txt`'), 'cp *.md *.txt');
  for (const text of ['Пример\n' + fenced, 'Вводи `git status`', fenced + '\n' + fenced, command]) {
    assert.equal(messageCopyText(text), text);
  }
});
