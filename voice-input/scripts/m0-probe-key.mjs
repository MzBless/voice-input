// M0-c: 探测当前 Key 实际可用的模型(不打印 Key)
import { loadConfig } from './load-config.mjs';

const { cfg, file } = loadConfig();
console.log('使用配置文件:', file, ' Key已填写:', Boolean(cfg.openrouterApiKey));
const H = { Authorization: `Bearer ${cfg.openrouterApiKey}` };

async function j(url, opt) {
  const r = await fetch(url, opt);
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, d };
}

// 1. Key 自身信息(额度、限制)
const k = await j(`${cfg.baseUrl}/key`, { headers: H });
console.log('\n[/key] HTTP', k.status);
if (k.d?.data) {
  const { label, limit, limit_remaining, usage, is_free_tier } = k.d.data;
  console.log({ label: label ? label.replace(/.(?=.{4})/g, '*') : label, limit, limit_remaining, usage, is_free_tier });
} else console.log(JSON.stringify(k.d).slice(0, 500));

// 2. 受该 Key 的护栏/偏好过滤后的模型列表
const m = await j(`${cfg.baseUrl}/models/user`, { headers: H });
console.log('\n[/models/user] HTTP', m.status);
if (m.d?.data) {
  const ids = m.d.data.map((x) => x.id);
  console.log('可用模型总数:', ids.length);
  const by = {};
  ids.forEach((id) => { const p = id.split('/')[0]; (by[p] ??= []).push(id); });
  for (const [p, l] of Object.entries(by)) console.log(`  ${p} (${l.length}): ${l.slice(0, 12).join(', ')}${l.length > 12 ? ' ...' : ''}`);
  const audio = m.d.data.filter((x) => (x.architecture?.input_modalities || []).includes('audio')).map((x) => x.id);
  console.log('支持音频输入的模型:', audio.join(', ') || '无');
} else console.log(JSON.stringify(m.d).slice(0, 800));

// 3. 实测几个候选(1 个 token 的最小请求)
const probe = async (model) => {
  const r = await j(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: '你好' }] }),
  });
  const msg = r.status === 200 ? 'OK' : (r.d?.error?.message || '').split('\n')[0].slice(0, 120);
  console.log(`  ${r.status} ${model} ${msg}`);
};
console.log('\n[实测聊天模型]');
for (const id of ['google/gemini-2.5-flash', 'google/gemini-2.0-flash-001', 'openai/gpt-4o-mini', 'deepseek/deepseek-chat', 'anthropic/claude-3.5-haiku']) await probe(id);
