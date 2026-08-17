'use client';

import { useRef, useState } from 'react';

export default function Home() {
  const [prompt, setPrompt] = useState('Explain a Kubernetes readiness probe.');
  const [output, setOutput] = useState('');
  const [ttft, setTtft] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const abort = useRef<AbortController | null>(null);

  async function run() {
    setOutput('');
    setTtft(null);
    setRunning(true);
    abort.current = new AbortController();
    const started = performance.now();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: prompt }] }),
        signal: abort.current.signal,
      });

      if (!res.ok || !res.body) {
        setOutput(`Error: ${res.status} ${await res.text()}`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let first = true;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (first) {
          // The number worth showing: how long the user stared at nothing.
          setTtft(Math.round(performance.now() - started));
          first = false;
        }
        setOutput((prev) => prev + decoder.decode(value, { stream: true }));
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setOutput(`Error: ${(err as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <main style={{ maxWidth: 720, margin: '3rem auto', padding: '0 1rem', fontFamily: 'system-ui' }}>
      <h1>DigitalOcean Inference, streamed</h1>

      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        style={{ width: '100%', padding: 8, fontFamily: 'inherit' }}
      />

      <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
        <button onClick={run} disabled={running || !prompt.trim()}>
          {running ? 'Generating...' : 'Send'}
        </button>
        {/* Stop is not cosmetic: aborting propagates upstream and stops the bill. */}
        <button onClick={() => abort.current?.abort()} disabled={!running}>
          Stop
        </button>
        {ttft !== null && <span style={{ alignSelf: 'center' }}>first token in {ttft}ms</span>}
      </div>

      <pre style={{ whiteSpace: 'pre-wrap', background: '#f6f6f7', padding: 12, minHeight: 120 }}>
        {output}
      </pre>
    </main>
  );
}
