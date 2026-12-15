import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';

it('test requests reach a server bound to the address they connect to, and no other', async () => {
  const app = express();
  app.get('/', (req, res) => {
    const server = (req.socket as unknown as { server: { address(): { address: string } } }).server;
    res.json({ bound: server.address().address });
  });
  const res = await request(app).get('/').expect(200);
  expect(res.body).toEqual({ bound: '127.0.0.1' });
});
