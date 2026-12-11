// OpenRouter sends server-sent events; the page only needs the text.
// textOnly(upstream) turns the event stream into a stream of the answer text.
// When the model ran out of tokens, " …" is added so the cut is visible.
export function textOnly(upstream, report = (stats) => console.log("stream", JSON.stringify(stats))) {
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  let buf = "";
  const stats = { chars: 0, unparsed: 0, finish: null };
  return upstream.pipeThrough(
    new TransformStream({
      transform(chunk, c) {
        buf += dec.decode(chunk, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6).trim();
          if (data === "[DONE]") continue;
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
        }
      },
      flush(c) {
        if (stats.finish === "length") c.enqueue(enc.encode(" …"));
        stats.leftover = buf.slice(0, 200);
        report(stats);
      },
    }),
  );
}
