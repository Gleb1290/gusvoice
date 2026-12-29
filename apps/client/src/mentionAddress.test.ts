import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { acTokenAt, applyAc } from './messagePaneRules';
import { renderMessageText } from './messageText';

const address = '@pilot@127.0.0.1:4297';
const render = (text: string) => renderToStaticMarkup(createElement(Fragment, null,
  ...renderMessageText(text, (url, key) => createElement('a', { key }, url), undefined, ['pilot']),
));

it('вся подпись гостя в одной плашке, пунктуация и время остаются снаружи', () => {
  const badge = `<span class="mention">${address}</span>`;
  assert.equal(render(`(${address}): 10:30`), `(${badge}): 10:30`);
  assert.equal(render(`**${address}**.`), `<strong>${badge}</strong>.`);
  const url = `https://web.test/${address}`;
  assert.equal(render(url), `<a>${url}</a>`);
});

it('выбор из подсказок заменяет весь набранный адрес и сохраняет текст после каретки', () => {
  for (const prefix of ['@pilot@', '@pilot@127.0.', '@pilot@127.0.0.1:', '@pilot@127.0.0.1:42']) {
    const text = `до ${prefix}после`;
    const token = acTokenAt(text, 3 + prefix.length, true);
    assert.deepEqual(token, { trigger: '@', query: prefix.slice(1), start: 3 });
    assert.deepEqual(applyAc(text, token!, address), { text: `до ${address} после`, caret: 4 + address.length });
  }
});

it('подсказки адреса не появляются в личке, внутри почты, ссылок или времени', () => {
  assert.equal(acTokenAt(address, address.length, false), null);
  for (const text of ['10:30', 'https://web.test:8080', `mail${address}`, `https://web.test/${address}`, `${address}00`]) {
    assert.equal(acTokenAt(text, text.length, true), null, text);
  }
});
