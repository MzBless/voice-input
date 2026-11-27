import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline, ApiError } from './pipeline';
import type { AppConfig } from './config';

const cfg: AppConfig = {
  openrouterApiKey: 'k',
  baseUrl: 'https://example.test/api/v1',
  sttModel: 'stt/model',
  polishModel: 'polish/model',
  language: 'zh',
};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

test('正常链路:先听写再润色,并且请求携带 wav 与对应模型', async () => {
  const calls: any[] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return calls.length === 1 ? ok('嗯,你好,你好,那个') : ok('你好。');
  }) as any;
  const r = await runPipeline(cfg, Buffer.from('RIFFxxxxWAVE'));
  assert.equal(r.raw, '嗯,你好,你好,那个');
  assert.equal(r.text, '你好。');
  assert.equal(calls[0].model, 'stt/model');
  assert.equal(calls[0].messages[0].content[1].input_audio.format, 'wav');
  assert.equal(calls[1].model, 'polish/model');
  assert.match(calls[1].messages[1].content, /<transcript>/);
});

test('润色失败时退回听写原文', async () => {
  let n = 0;
  globalThis.fetch = (async () => (++n === 1 ? ok('原文') : new Response('{}', { status: 429 }))) as any;
  const r = await runPipeline(cfg, Buffer.from('x'));
  assert.equal(r.text, '原文');
  assert.equal(r.polishFailed, true);
});

test('润色结果带 transcript 标签时被清理', async () => {
  let n = 0;
  globalThis.fetch = (async () => (++n === 1 ? ok('原文') : ok('<transcript>整理后</transcript>'))) as any;
  const r = await runPipeline(cfg, Buffer.from('x'));
  assert.equal(r.text, '整理后');
});

test('听写返回 403 时给出地区限制提示', async () => {
  globalThis.fetch = (async () => new Response('{"error":{"message":"region"}}', { status: 403 })) as any;
  await assert.rejects(runPipeline(cfg, Buffer.from('x')), (e: any) => e instanceof ApiError && /地区/.test(e.message));
});

test('5xx 会重试一次', async () => {
  let n = 0;
  globalThis.fetch = (async () => {
    n++;
    if (n === 1) return new Response('boom', { status: 503 });
    return n === 2 ? ok('听写') : ok('润色');
  }) as any;
  const r = await runPipeline(cfg, Buffer.from('x'));
  assert.equal(r.text, '润色');
  assert.equal(n, 3);
});

test('听写为空时不再调用润色', async () => {
  let n = 0;
  globalThis.fetch = (async () => { n++; return ok(''); }) as any;
  const r = await runPipeline(cfg, Buffer.from('x'));
  assert.equal(r.text, '');
  assert.equal(n, 1);
});
