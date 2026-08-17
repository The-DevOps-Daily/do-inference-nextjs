/**
 * Proxy a chat completion from DigitalOcean's Inference Engine to the browser,
 * preserving the stream.
 *
 * The whole point of streaming is time to first token. Measured against
 * DO directly, openai-gpt-oss-120b returns its first token in ~1.3s but takes
 * ~15.7s to finish. A proxy that buffers the upstream response before
 * responding throws that entire advantage away and the user stares at nothing
 * for 15 seconds. So this never awaits the full body: it pipes chunks straight
 * through as they arrive.
 */

export interface ChatRequest {
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[];
  model?: string;
}

const BASE = 'https://inference.do-ai.run/v1';
export const DEFAULT_MODEL = 'openai-gpt-oss-120b';

/**
 * Pull the text out of an OpenAI-style SSE frame.
 *
 * Chunks do not arrive aligned to line boundaries, so a frame can be split
 * across two network reads. The caller keeps the remainder and feeds it back,
 * otherwise you silently drop whichever token happened to straddle the split.
 */
export function parseSSE(buffer: string): { text: string; rest: string; done: boolean } {
  let text = '';
  let done = false;
  const lines = buffer.split('\n');
  // The last element may be a partial line; hold it back for the next read.
  const rest = lines.pop() ?? '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') { done = true; continue; }
    try {
      const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string') text += delta;
    } catch {
      // A frame that is not valid JSON yet means the split landed mid-object.
      // Returning it as `rest` is wrong (it has a newline in it), so drop it;
      // upstream sends whole JSON objects per data: line.
    }
  }
  return { text, rest, done };
}

export async function streamChat(
  req: ChatRequest,
  apiKey: string,
  signal?: AbortSignal
): Promise<Response> {
  if (!apiKey) {
    return Response.json({ error: 'DO_INFERENCE_KEY is not set' }, { status: 500 });
  }
  if (!Array.isArray(req.messages) || req.messages.length === 0) {
    return Response.json({ error: 'messages is required' }, { status: 400 });
  }

  const upstream = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: req.model ?? DEFAULT_MODEL,
      messages: req.messages,
      stream: true,
    }),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    // Surface the upstream status: a 403 here means the model is real but not
    // on your subscription tier, which /v1/models does not tell you.
    return Response.json(
      { error: `Inference request failed (${upstream.status})`, detail: detail.slice(0, 300) },
      { status: upstream.status }
    );
  }

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body!.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { text, rest, done: finished } = parseSSE(buffer);
          buffer = rest;
          if (text) controller.enqueue(encoder.encode(text));
          if (finished) break;
        }
      } catch (err) {
        // An abort from the client lands here. Cancelling the upstream read is
        // what actually stops us paying for tokens nobody will see.
        if ((err as Error).name !== 'AbortError') {
          controller.enqueue(encoder.encode(`\n[stream error: ${(err as Error).message}]`));
        }
      } finally {
        await reader.cancel().catch(() => {});
        controller.close();
      }
    },
    cancel() {
      // The browser went away (tab closed, navigation, user hit stop).
      upstream.body?.cancel().catch(() => {});
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Without this an nginx or CDN hop in front of the app will buffer the
      // whole response and undo the streaming.
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}
