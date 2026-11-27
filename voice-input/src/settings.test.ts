import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanKey, maskKey, saveConfig, DEFAULT_CONFIG } from './config';
import { makeTestWav, testConnection } from './pipeline';
import type { AppConfig } from './config';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const cfg: AppConfig = { ...DEFAULT_CONFIG, openrouterApiKey: 'k', baseUrl: 'https://example.test/api/v1' };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
const chatOk = () => json({ choices: [{ message: { content: 'ok' } }] });

test('cleanKey 去掉空白、引号和 Bearer 前缀', () => {
  assert.equal(cleanKey('  "sk-or-abc"  '), 'sk-or-abc');
  assert.equal(cleanKey('Bearer sk-or-abc'), 'sk-or-abc');
  assert.equal(cleanKey("'sk-or-abc'\n"), 'sk-or-abc');
});

test('maskKey 只暴露末四位', () => {
  assert.equal(maskKey('sk-or-v1-1234567890abcd'), '…abcd');
  assert.equal(maskKey(''), '');
});

test('saveConfig 合并写入并保留其他字段', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ openrouterApiKey: 'old', custom: 'keep', debug: true }));
  saveConfig(file, { openrouterApiKey: 'new' });
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(j.openrouterApiKey, 'new');
  assert.equal(j.custom, 'keep');
  assert.equal(j.debug, true);
  assert.equal(j.sttModel, DEFAULT_CONFIG.sttModel);
});

test('saveConfig 在文件不存在时创建目录和文件', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vi-')), 'a', 'b', 'config.json');
  saveConfig(file, { openrouterApiKey: 'k1' });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).openrouterApiKey, 'k1');
});

test('makeTestWav 是合法的 16kHz 单声道 wav', () => {
  const b = makeTestWav(1);
  assert.equal(b.subarray(0, 4).toString(), 'RIFF');
  assert.equal(b.subarray(8, 12).toString(), 'WAVE');
  assert.equal(b.readUInt32LE(24), 16000);
  assert.equal(b.readUInt16LE(22), 1);
  assert.equal(b.length, 44 + 16000 * 2);
});

test('测试连接:全部通过', async () => {
  globalThis.fetch = (async (url: any) =>
    String(url).endsWith('/key') ? json({ data: { limit_remaining: 12.5 } }) : chatOk()) as any;
  const steps = await testConnection(cfg);
  assert.deepEqual(steps.map((s) => s.ok), [true, true, true]);
  assert.match(steps[0].detail, /12\.5/);
});

test('测试连接:Key 无效时跳过后面两步', async () => {
  globalThis.fetch = (async () => json({}, 401)) as any;
  const steps = await testConnection(cfg);
  assert.equal(steps[0].ok, false);
  assert.match(steps[0].detail, /无效/);
  assert.equal(steps[1].skipped, true);
  assert.equal(steps[2].skipped, true);
});

test('测试连接:听写模型地区受限时给出具体原因,润色仍通过', async () => {
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).endsWith('/key')) return json({ data: {} });
    const body = JSON.parse(init.body);
    return body.model === cfg.sttModel ? json({ error: { message: 'region' } }, 403) : chatOk();
  }) as any;
  const steps = await testConnection(cfg);
  assert.equal(steps[1].ok, true);
  assert.equal(steps[2].ok, false);
  assert.match(steps[2].detail, /地区/);
});

test('测试连接:网络不通时报告无法连接', async () => {
  globalThis.fetch = (async () => { throw new Error('ENOTFOUND'); }) as any;
  const steps = await testConnection(cfg);
  assert.equal(steps[0].ok, false);
  assert.match(steps[0].detail, /无法连接/);
});
