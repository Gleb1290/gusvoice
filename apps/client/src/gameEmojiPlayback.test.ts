import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Message } from '@gusvoice/shared';
import { markGameEmojiSeen, noteLiveGameEmoji, shouldPlayGameEmoji } from './convStore';

it('живой бросок играет один раз даже при доставке и через HTTP, и через сокет', () => {
  const m = { id: 'spin', gameEmoji: { emoji: '🎰', value: 64 } } as Message;
  assert.equal(shouldPlayGameEmoji(m.id), false);
  noteLiveGameEmoji(m);
  assert.equal(shouldPlayGameEmoji(m.id), true);
  markGameEmojiSeen(m.id);
  noteLiveGameEmoji({ ...m });
  assert.equal(shouldPlayGameEmoji(m.id), false);
});

it('пересланное и обычное сообщение не запускают анимацию броска', () => {
  const forwarded = { id: 'forward', gameEmoji: { emoji: '🏀', value: 4 }, forwardedFrom: {} } as Message;
  noteLiveGameEmoji(forwarded);
  noteLiveGameEmoji({ id: 'text', content: '🏀' } as Message);
  assert.equal(shouldPlayGameEmoji(forwarded.id), false);
  assert.equal(shouldPlayGameEmoji('text'), false);
});
