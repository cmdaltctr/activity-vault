import { expect, test } from 'vitest';

import { createCursorChannel } from './cursor';

test('passes each new cursor index to the listener once, so synced charts move the marker once', () => {
  const channel = createCursorChannel();
  const seen: (number | null)[] = [];
  channel.subscribe((index) => seen.push(index));

  channel.publish(4);
  channel.publish(4);
  channel.publish(null);
  channel.publish(5);

  expect(seen).toEqual([4, null, 5]);
});

test('stops calling a listener after it unsubscribes', () => {
  const channel = createCursorChannel();
  const seen: (number | null)[] = [];
  const unsubscribe = channel.subscribe((index) => seen.push(index));

  channel.publish(1);
  unsubscribe();
  channel.publish(2);

  expect(seen).toEqual([1]);
});
