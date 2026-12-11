// OpenRouter sends server-sent events; the page only needs the text.
// textOnly(upstream) turns the event stream into a stream of the answer text.
// When the answer was cut short (the model ran out of tokens, or OpenRouter
// reported an error part-way), " …" is added so the cut is visible.
export function textOnly(upstream, report = (stats) => console.log("stream", JSON.stringify(stats))) {
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let buf = "";
  const stats = { chars: 0, unparsed: 0, finish: null };
  const event = (line, c) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      const j = JSON.parse(data);
      const delta = j.choices?.[0]?.delta?.content;
      if (delta) { c.enqueue(enc.encode(delta)); stats.chars += delta.length; }
      if (j.choices?.[0]?.finish_reason) stats.finish = j.choices[0].finish_reason;
      if (j.error) stats.error = JSON.stringify(j.error).slice(0, 300);
      if (j.provider) stats.provider = j.provider;
    } catch {
      stats.unparsed++;
    }
  };
  return upstream.pipeThrough(
    new TransformStream({
      transform(chunk, c) {
        buf += dec.decode(chunk, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) event(line, c);
      },
      flush(c) {
        // A last event with no newline after it still counts.
        event(buf + dec.decode(), c);
        if (stats.chars && (stats.finish === "length" || stats.error)) c.enqueue(enc.encode(" …"));
        report(stats);
      },
    }),
  );
}
