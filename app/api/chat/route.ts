import { streamChat, type ChatRequest } from '@/lib/stream';

// Node runtime, not edge: the edge runtime caps how long a function may stay
// open, and a long generation will be cut off mid-stream.
export const runtime = 'nodejs';
// Nothing here is cacheable, and a cached AI response is a bug.
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: ChatRequest;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // req.signal fires when the browser disconnects. Passing it upstream is what
  // stops DigitalOcean generating tokens nobody is waiting for.
  return streamChat(body, process.env.DO_INFERENCE_KEY ?? '', req.signal);
}
