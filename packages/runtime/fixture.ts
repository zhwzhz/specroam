import { createServer } from 'node:http';
import { once } from 'node:events';
import { Inputs, requireRule, canonical } from '../compiler';

export interface Order extends Inputs {
  orderId: string;
}
export interface RecordRow extends Order {
  operationId: string;
}
export const product: Inputs = { tenant: 'qa_north', sku: 'A7', currency: 'CNY', minor: '29900' };
export type Injection = 'none' | 'wrong-order' | 'lost-ack' | 'unverifiable';
const style =
  '<style>body{font:20px system-ui;color:#103247;margin:6vw}button,input{font:inherit;padding:10px}button{background:#006966;color:white;border:0}label{display:block;margin:15px 0}dd{font-weight:bold;margin:0}dl{display:grid;grid-template-columns:180px 1fr;gap:14px}</style>';
const seller =
  `<!doctype html><html lang="en-US"><meta charset="UTF-8"><title>Order desk</title>` +
  style +
  `
<h1>Order desk</h1><label for="q">Order number</label><input id="q"><button id="search">Find order</button>
<dl id="card"></dl>
<script>
document.getElementById('search').onclick=async()=>{
 const q=document.getElementById('q').value;
 const r=await fetch('/shop/'+encodeURIComponent(q));if(!r.ok)return;
 const o=await r.json(),card=document.getElementById('card');
 card.replaceChildren();
 for(const key of ['orderId','tenant','sku','currency','minor']){
   const dt=document.createElement('dt'),dd=document.createElement('dd');
   dt.textContent=key;dd.textContent=o[key];dd.dataset.testid=key;card.append(dt,dd);
 }
}
</script>`;
function buyer(op: string) {
  return (
    `<!doctype html><html lang="ja-JP"><meta charset="UTF-8"><title>Checkout</title>` +
    style +
    `
<h1>イヤホン A7</h1><p>CNY 299.00</p>
<button id="preview" onclick="this.hidden=true;document.getElementById('submit').hidden=false">注文内容を確認</button>
<button id="submit" hidden>注文を確定</button><p id="receipt">未注文</p>
<script>
document.getElementById('submit').onclick=async function(){
 this.disabled=true;
 const r=await fetch('/orders/${op}',{method:'POST',body:JSON.stringify(${JSON.stringify(product)})});
 document.getElementById('receipt').textContent=(await r.json()).orderId;
}
</script>`
  );
}

// Every run owns a new loopback fixture. Both UIs read the same order created by the buyer.
export async function openFixture(
  operationId: string,
  orderId: string,
  injection: Injection,
  layout = process.env.SPECROAM_LAYOUT || 'normal',
) {
  requireRule(
    ['normal', 'renamed', 'moved', 'seller-renamed', 'disabled', 'ambiguous'].includes(layout),
    'INVALID_FIXTURE_LAYOUT',
  );
  const renamed = layout === 'renamed' || layout === 'moved';
  const buyerPage = buyer(operationId).replace(
    'id="preview"',
    renamed
      ? 'id="review-v2"' + (layout === 'moved' ? ' style="margin:164px 0 0 290px"' : '')
      : layout === 'disabled'
        ? 'id="preview" disabled'
        : layout === 'ambiguous'
          ? 'id="preview"></button><button id="preview"'
          : 'id="preview"',
  );
  const sellerPage = layout === 'seller-renamed' ? seller.replaceAll('search', 'lookupV2') : seller;
  let row: RecordRow | undefined;
  let postCount = 0;
  const server = createServer(async (req, res) => {
    const send = (v: unknown, status = 200) => {
      res.writeHead(status, {
        'Content-Type': typeof v === 'string' ? 'text/html; charset=utf-8' : 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(typeof v === 'string' ? v : JSON.stringify(v));
    };
    try {
      if (req.headers.host !== '127.0.0.1:' + port) return send({}, 403);
      if (req.method === 'POST' && req.url === '/orders/' + operationId) {
        let data = '';
        for await (const buf of req) {
          data += buf;
          if (data.length > 2048) return send({}, 413);
        }
        if (canonical(JSON.parse(data)) !== canonical(product)) return send({}, 422);
        postCount++;
        row ??= { ...product, operationId, orderId };
        return send({ orderId: row.orderId });
      }
      if (req.method !== 'GET') return send({}, 405);
      if (req.url === '/seller') return send(sellerPage);
      if (req.url === '/buyer/' + operationId) return send(buyerPage);
      if (row && req.url === '/api/' + orderId) return send(row);
      if (row && req.url === '/lookup/' + operationId)
        return send(injection === 'unverifiable' ? [] : [row]);
      if (row && req.url === '/shop/' + orderId) {
        const { tenant, sku, currency, minor } = row;
        const sale: Order = {
          tenant,
          sku,
          currency,
          minor,
          orderId: injection === 'wrong-order' ? '000024' : row.orderId,
        };
        return send(sale);
      }
      return send({}, 404);
    } catch {
      send({}, 400);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  requireRule(addr && typeof addr !== 'string', 'LISTEN_FAILED');
  const port = addr.port;
  const base = 'http://127.0.0.1:' + port;
  return {
    port,
    layout,
    base,
    operationId,
    async query<T>(path: string, signal: AbortSignal): Promise<T> {
      const res = await fetch(base + path, { signal, redirect: 'error' });
      requireRule(res.ok, 'LOOKUP_ERROR');
      return (await res.json()) as T;
    },
    writes: () => postCount,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
export type Fixture = Awaited<ReturnType<typeof openFixture>>;
