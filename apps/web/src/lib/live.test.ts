import { afterEach, describe, expect, it, vi } from 'vitest';
import { idleAfterMs, isIdle, parseFrames, pollMs, touch, useLive } from './live';

describe('parseFrames', () => {
  it('reads complete events and keeps a partial one for the next chunk', () => {
    const a = parseFrames('retry: 3000\n\nevent: ready\ndata: {}\n\nevent: change\ndata: {"top');
    expect(a.events).toEqual([{ event: 'ready', data: '{}' }]);
    expect(a.rest).toBe('event: change\ndata: {"top');
    const b = parseFrames(`${a.rest}ic":"orders"}\n\n: keep-alive\n\n`);
    expect(b.events).toEqual([{ event: 'change', data: '{"topic":"orders"}' }]);
    expect(b.rest).toBe('');
  });

  it('ignores comment heartbeats', () => {
    expect(parseFrames(': keep-alive\n\n').events).toEqual([]);
  });
});

describe('pollMs', () => {
  it('polls fast until the stream is connected, then slowly', () => {
    useLive.setState({ connected: false });
    expect(pollMs(3000)).toBe(3000);
    useLive.setState({ connected: true });
    expect(pollMs(3000)).toBe(30_000);
    useLive.setState({ connected: false });
  });
});

describe('pollMs without a live stream (the cloud)', () => {
  const later = Date.now() + idleAfterMs + 1000;
  const setClock = (t: number) => vi.spyOn(Date, 'now').mockReturnValue(t);
  afterEach(() => {
    vi.restoreAllMocks();
    useLive.setState({ connected: false, polling: false });
    touch();
  });

  it('asks every 15 s while someone is there, a minute when nobody touches the screen', () => {
    useLive.setState({ connected: false, polling: true });
    touch();
    expect(pollMs(3000)).toBe(15_000);
    setClock(later);
    expect(isIdle()).toBe(true);
    expect(pollMs(3000)).toBe(60_000);
    touch(later);
    expect(pollMs(3000)).toBe(15_000);
  });

  it('keeps a board that nobody touches (the kitchen) current', () => {
    useLive.setState({ connected: false, polling: true });
    setClock(later);
    expect(pollMs(5000, 30_000, false)).toBe(15_000);
  });

  it('does not slow down on the restaurant own computer, where the stream is connected', () => {
    useLive.setState({ connected: true, polling: false });
    setClock(later);
    expect(pollMs(3000)).toBe(30_000);
  });
});
