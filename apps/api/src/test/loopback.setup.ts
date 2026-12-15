/**
 * Makes supertest listen on the address it connects to.
 *
 * On its own, supertest listens on every address and then connects to 127.0.0.1. If another program on the
 * machine already holds that port on 127.0.0.1 alone, it receives the request and the test sees its answer:
 * an unexplained 401 or 404, or a timeout. Binding to 127.0.0.1 makes the system pick a port that is free there.
 */
import type { Server } from 'node:http';
import request from 'supertest';

interface PendingTest {
  app: Server | string;
  url: string;
  _server?: Server;
}
type End = (this: PendingTest, fn?: (err: unknown, res?: unknown) => void) => PendingTest;
const proto = (request as unknown as { Test: { prototype: { serverAddress: unknown; end: End; loopbackBound?: boolean } } }).Test.prototype;

if (!proto.loopbackBound) {
  proto.loopbackBound = true;

  // Binding to a named address finishes a tick later, so the port is filled in just before sending.
  proto.serverAddress = function (this: PendingTest, app: Server, path: string): string {
    if (!app.address()) this._server = app.listen(0, '127.0.0.1');
    return `http://127.0.0.1:0${path}`;
  };

  const end = proto.end;
  proto.end = function (this: PendingTest, fn) {
    const server = this.app;
    if (typeof server === 'string') return end.call(this, fn);
    const send = (): void => {
      const address = server.address();
      if (address && typeof address !== 'string') this.url = this.url.replace('127.0.0.1:0/', `127.0.0.1:${address.port}/`);
      end.call(this, fn);
    };
    if (server.listening) send();
    else server.once('listening', send).once('error', (err) => fn?.(err));
    return this;
  };
}
