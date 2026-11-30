// Test-only worker: execute the actual route and retain its streaming body.
import { GET, OPTIONS } from '../../app/api/screenings/route.ts';
const warn = console.warn.bind(console);
console.warn = (...args) => { if (args[0] !== '[cinema-source]') warn(...args); };
const worker = {
  fetch(request) { return request.method === 'OPTIONS' ? OPTIONS(request) : GET(request); },
};
export default worker;
