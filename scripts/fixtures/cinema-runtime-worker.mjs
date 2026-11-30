// Test-only entry point: bundles the actual production service and route into
// workerd while the Miniflare host intercepts every outbound network request.
import { getScreenings } from '../../lib/cinema/service.ts';
import { GET } from '../../app/api/screenings/route.ts';

let invocationNumber = 0;
const warn = console.warn.bind(console);
console.warn = (...values) => {
  // Provider failures and one intentionally corrupt cache are test inputs.
  // Keep unexpected workerd/context warnings visible in the test output.
  if (values[0] === '[cinema-source]' || (values[0] === '[cinema-runtime]' && values[2] === 'InvalidCache')) return;
  warn(...values);
};

const worker = {
  async fetch(request) {
    const number = ++invocationNumber;
    const url = new URL(request.url);
    let response;
    if (url.pathname === '/fixture/seed-cache') {
      const path = request.headers.get('X-Fixture-Cache-Path');
      if (!path?.startsWith('/__screening-cache/queen-')) return new Response('Invalid test key', {status:400});
      const value = await request.text();
      await caches.default.put(new Request(new URL(path, url.origin)), new Response(value, {
        headers: {'Content-Type':'application/json','Cache-Control':'public, max-age=900'},
      }));
      response = new Response('seeded');
    } else if (url.pathname === '/service') {
      try {
        response = Response.json(await getScreenings(url.searchParams.get('refresh') === '1', url.origin, {signal:request.signal}));
      } catch (error) {
        response = Response.json({error:String(error)}, {status:503});
      }
    } else {
      response = await GET(request);
    }
    // An increasing number proves all requests in a test reuse this isolate.
    response.headers.set('X-Fixture-Invocation', String(number));
    return response;
  },
};

export default worker;
