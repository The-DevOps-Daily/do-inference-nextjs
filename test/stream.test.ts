import { describe, expect, it } from 'vitest';
import { parseSSE, streamChat } from '../lib/stream';

describe('parseSSE', () => {
  it('pulls text out of a complete frame', () => {
    const f = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n';
    expect(parseSSE(f)).toEqual({ text: 'hello', rest: '', done: false });
  });

  /** The bug this guards: a frame split across two network reads. */
  it('holds back a partial line instead of losing it', () => {
    const whole = 'data: {"choices":[{"delta":{"content":"abc"}}]}\ndata: {"choices":[{"delta":{"con';
    const first = parseSSE(whole);
    expect(first.text).toBe('abc');
    expect(first.rest).toContain('"con');

    // Feeding the remainder back with the rest of the frame recovers the token.
    const second = parseSSE(first.rest + 'tent":"def"}}]}\n');
    expect(second.text).toBe('def');
  });

  it('reports the terminator', () => {
    expect(parseSSE('data: [DONE]\n').done).toBe(true);
  });

  it('ignores keepalives and blank lines', () => {
    expect(parseSSE(': ping\n\n\n').text).toBe('');
  });

  it('concatenates several frames in one read', () => {
    const two =
      'data: {"choices":[{"delta":{"content":"a"}}]}\n' +
      'data: {"choices":[{"delta":{"content":"b"}}]}\n';
    expect(parseSSE(two).text).toBe('ab');
  });
});

describe('streamChat guards', () => {
  it('refuses without an API key', async () => {
    const r = await streamChat({ messages: [{ role: 'user', content: 'hi' }] }, '');
    expect(r.status).toBe(500);
  });

  it('refuses an empty message list', async () => {
    const r = await streamChat({ messages: [] }, 'key');
    expect(r.status).toBe(400);
  });
});
