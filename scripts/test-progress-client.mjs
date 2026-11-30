import test from "node:test";
import assert from "node:assert/strict";
import { applyProgress, initialProgress, readSearchResponse } from "../lib/cinema/progress-client.ts";

const checkedAt = "2026-11-29T20:00:00Z";
const result = { checkedAt, cached: false, coverageNote: "Testfixture", screenings: [], sources: [{ id: "kino", name: "Kino für alle", city: "Berlin", status: "checked", detail: "Gelesen", url: "https://example.test/", checkedAt, matches: 0 }] };
const job = { id: "kino", name: "Kino für alle", coveredCenters: ["Berlin"], status: "pending" };
const counts = { total: 1, completed: 0, succeeded: 0, failed: 0, partial: 0 };
const start = { type: "start", checkedAt, elapsedMs: 0, jobs: [job], ...counts };
const started = { type: "source", phase: "started", ...job, status: "running", elapsedMs: 1, ...counts };
const completed = { type: "source", phase: "completed", ...job, status: "checked", detail: "Programm vollständig gelesen", elapsedMs: 450, ...counts, completed: 1, succeeded: 1 };
const finish = { type: "result", result };
const encode = events => new TextEncoder().encode(events.map(event => JSON.stringify(event)).join("\n") + "\n");
const response = chunks => new Response(new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } }), { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });

test("progress arrives before completion and never advances merely because a job starts", async () => {
  let stream, state = initialProgress(), announceStart;
  const observedStart = new Promise(resolve => { announceStart = resolve; });
  const incoming = new Response(new ReadableStream({ start(controller) { stream = controller; controller.enqueue(encode([start, started])); } }), { headers: { "Content-Type": "application/x-ndjson" } });
  const pending = readSearchResponse(incoming, event => { state = applyProgress(state, event); if (event.type === "source") announceStart(); });
  await observedStart;
  assert.equal(state.state, "running");
  assert.equal(state.completed, 0);
  assert.equal(state.jobs[0].status, "running");
  stream.enqueue(encode([completed, finish])); stream.close();
  assert.deepEqual(await pending, result);
  assert.equal(state.completed, 1);
  assert.equal(state.state, "complete");
});

test("arbitrarily split bytes preserve German names and complete JSON frames", async () => {
  const bytes = encode([start, started, completed, finish]);
  const events = [];
  assert.deepEqual(await readSearchResponse(response([...bytes].map(byte => Uint8Array.of(byte))), event => events.push(event)), result);
  assert.equal(events[0].jobs[0].name, "Kino für alle");
  assert.equal(events[2].detail, "Programm vollständig gelesen");
  assert.equal(events.length, 4);
});

test("a broken connection cannot masquerade as a completed empty search", async () => {
  let state = initialProgress();
  await assert.rejects(readSearchResponse(response([encode([start, started])]), event => { state = applyProgress(state, event); }), /vor Abschluss/);
  assert.equal(state.state, "running");
  assert.equal(state.completed, 0);
  await assert.rejects(readSearchResponse(response([new TextEncoder().encode('{"type":"res')]), () => {}));
});

test("cached responses are explicit and do not synthesize source activity", async () => {
  const cached = { ...result, cached: true }, events = [];
  let state = initialProgress();
  const answer = await readSearchResponse(response([encode([{ type: "cached", checkedAt, elapsedMs: 1, result: cached }, { type: "result", result: cached }])]), event => { events.push(event.type); state = applyProgress(state, event); });
  assert.equal(answer.cached, true);
  assert.deepEqual(events, ["cached", "result"]);
  assert.equal(state.state, "cached");
  assert.equal(state.completed, 0);
  assert.deepEqual(state.jobs, []);
});

test("unavailable sources finish their work without being counted as successful", async () => {
  let state = applyProgress(initialProgress(), start);
  const unavailable = { ...completed, status: "unavailable", succeeded: 0, failed: 1 };
  state = applyProgress(state, unavailable);
  assert.equal(state.completed, 1);
  assert.equal(state.succeeded, 0);
  assert.equal(state.failed, 1);
  assert.equal(state.jobs[0].status, "unavailable");
  await assert.rejects(readSearchResponse(response([encode([{ ...unavailable, completed: 2 }])]), () => {}), /Ungültiger Suchfortschritt/);
});

test("server failures and malformed results do not become successful searches", async () => {
  await assert.rejects(readSearchResponse(response([encode([start, { type: "error", message: "Suche abgebrochen" }])]), () => {}), /Suche abgebrochen/);
  await assert.rejects(readSearchResponse(response([encode([{ type: "result", result: { screenings: [] } }])]), () => {}), /unvollständig/);
  await assert.rejects(readSearchResponse(new Response("Unavailable", { status: 503 }), () => {}), /HTTP 503/);
});
