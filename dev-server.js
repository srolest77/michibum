// Servidor para probar en tu ordenador: `npm run dev` y abre http://localhost:3000
// Usa memoria en vez de Redis, así que no hace falta configurar nada.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import handler from './api/room.js';

const PORT = Number(process.env.PORT) || 3000;

http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/room')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    req.body = raw ? JSON.parse(raw) : {};
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    return handler(req, res);
  }
  const html = await readFile(new URL('./index.html', import.meta.url));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}).listen(PORT, () => {
  console.log(`Michibum en http://localhost:${PORT}`);
  for (const nets of Object.values(networkInterfaces())) {
    for (const n of nets || []) if (n.family === 'IPv4' && !n.internal) console.log(`Desde el móvil (misma wifi): http://${n.address}:${PORT}`);
  }
});
