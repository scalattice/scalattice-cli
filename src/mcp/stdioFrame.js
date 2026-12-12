/**
 * MCP stdio framing: prefer newline-delimited JSON (spec).
 * Also accept legacy Content-Length frames when reading.
 */

export function encodeNdjson(msg) {
  return `${JSON.stringify(msg)}\n`;
}

/** @deprecated Prefer encodeNdjson; kept for rare peers that only speak LSP-style frames. */
export function encodeContentLength(msg) {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  return Buffer.concat([
    Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'utf8'),
    body,
  ]);
}

/**
 * Incremental dual decoder. Feeds complete JSON-RPC objects to onMessage.
 */
export function createDualDecoder(onMessage) {
  let buf = Buffer.alloc(0);
  let mode = null; // 'ndjson' | 'cl'

  function emit(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    onMessage(msg);
  }

  function drain() {
    while (buf.length) {
      if (!mode) {
        const asText = buf.toString('utf8');
        if (/^Content-Length\s*:/i.test(asText)) {
          mode = 'cl';
        } else if (asText.includes('\n')) {
          mode = 'ndjson';
        } else if (asText.trimStart().startsWith('{') || asText.trimStart().startsWith('[')) {
          // Wait for a newline unless Content-Length appears.
          if (!asText.includes('\n') && buf.length < 8) return;
          if (!/^Content-Length/i.test(asText.trimStart())) mode = 'ndjson';
          else return;
        } else {
          return;
        }
      }

      if (mode === 'ndjson') {
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        const line = buf.slice(0, nl).toString('utf8').replace(/\r$/, '').trim();
        buf = buf.slice(nl + 1);
        if (line) emit(line);
        continue;
      }

      // Content-Length
      const headerEnd = buf.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        const alt = buf.indexOf('\n\n');
        if (alt < 0) return;
        const header = buf.slice(0, alt).toString('utf8');
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) {
          buf = buf.slice(alt + 2);
          mode = null;
          continue;
        }
        const len = Number(match[1]);
        const start = alt + 2;
        if (buf.length < start + len) return;
        emit(buf.slice(start, start + len).toString('utf8'));
        buf = buf.slice(start + len);
        mode = null;
        continue;
      }
      const header = buf.slice(0, headerEnd).toString('utf8');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        buf = buf.slice(headerEnd + 4);
        mode = null;
        continue;
      }
      const len = Number(match[1]);
      const start = headerEnd + 4;
      if (buf.length < start + len) return;
      emit(buf.slice(start, start + len).toString('utf8'));
      buf = buf.slice(start + len);
      mode = null;
    }
  }

  return {
    push(chunk) {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      drain();
    },
    reset() {
      buf = Buffer.alloc(0);
      mode = null;
    },
  };
}
