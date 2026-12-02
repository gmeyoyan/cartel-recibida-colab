// Imita la salida de `cloudflared tunnel --url ...` para las pruebas (no abre nada).
const log = (s) => process.stderr.write(`2026-12-02T12:00:00Z INF ${s}\n`);
log('Requesting new quick Tunnel on trycloudflare.com...');
log('+--------------------------------------------------------------------------------------------+');
log('|  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |');
log('|  https://prueba-falsa-uno.trycloudflare.com                                                |');
log('+--------------------------------------------------------------------------------------------+');
setTimeout(() => log('Registered tunnel connection connIndex=0 connection=falsa location=eze01 protocol=quic'), 200);
setInterval(() => {}, 1e6); // queda vivo hasta que lo maten
