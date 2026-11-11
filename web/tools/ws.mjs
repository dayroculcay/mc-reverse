// Minimal WebSocket server side (RFC 6455) for the game host: text frames,
// ping/pong, close, fragmented messages, size limit. No dependencies.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 1 << 20; // 1 MiB

/**
 * Accept an HTTP upgrade request. Returns a WsConnection, or null after
 * rejecting the request (bad headers or a cross-site Origin).
 */
export function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const upgrade = (req.headers.upgrade ?? '').toLowerCase();
  const reject = (code, text) => {
    socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    return null;
  };
  if (upgrade !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') return reject(400, 'Bad Request');
  // Only pages served by this host may connect (blocks cross-site WebSocket hijacking).
  const origin = req.headers.origin;
  try {
    if (!origin || new URL(origin).host !== req.headers.host) return reject(403, 'Forbidden');
  } catch {
    return reject(403, 'Forbidden');
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  return new WsConnection(socket);
}

export class WsConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.open = true;
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
  }

  finish() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.open) {
      const frame = this.parseFrame();
      if (!frame) break;
      this.onFrame(frame);
    }
  }

  parseFrame() {
    const b = this.buffer;
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (b.length < 4) return null;
      len = b.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (b.length < 10) return null;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE)) return this.fail(1009);
      len = Number(big);
      offset = 10;
    }
    if (!masked) return this.fail(1002); // clients must mask (RFC 6455 §5.1)
    if (len > MAX_MESSAGE) return this.fail(1009);
    if (b.length < offset + 4 + len) return null;
    const mask = b.subarray(offset, offset + 4);
    const payload = Buffer.from(b.subarray(offset + 4, offset + 4 + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    this.buffer = b.subarray(offset + 4 + len);
    return { fin, opcode, payload };
  }

  onFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) { // close
      this.writeFrame(0x8, payload.subarray(0, 2));
      this.socket.end();
      this.finish();
    } else if (opcode === 0x9) { // ping
      this.writeFrame(0xa, payload);
    } else if (opcode === 0xa) { // pong
    } else if (opcode === 0x1 || opcode === 0x0) { // text / continuation
      this.fragments.push(payload);
      const size = this.fragments.reduce((n, f) => n + f.length, 0);
      if (size > MAX_MESSAGE) return this.fail(1009);
      if (fin) {
        const text = Buffer.concat(this.fragments).toString('utf8');
        this.fragments = [];
        this.emit('message', text);
      }
    } else {
      this.fail(1003); // binary or unknown: unsupported
    }
  }

  fail(code) {
    const reason = Buffer.alloc(2);
    reason.writeUInt16BE(code);
    this.writeFrame(0x8, reason);
    this.socket.end();
    this.finish();
    return null;
  }

  writeFrame(opcode, payload) {
    if (this.socket.destroyed) return;
    const len = payload.length;
    let header;
    if (len < 126) header = Buffer.from([0x80 | opcode, len]);
    else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  send(text) {
    if (this.open) this.writeFrame(0x1, Buffer.from(text, 'utf8'));
  }

  close() {
    if (!this.open) return;
    this.writeFrame(0x8, Buffer.from([0x03, 0xe8])); // 1000 normal
    this.socket.end();
    this.finish();
  }
}
