// M0-a: 核对配置里的模型名是否存在于 OpenRouter(公开接口,不需要 Key)
import { loadConfig } from './load-config.mjs';

const { cfg, file } = loadConfig();
console.log('使用配置文件:', file);

const get = async (q) => {
  const r = await fetch(`${cfg.baseUrl}/models${q}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).data.map((m) => m.id);
};

const stt = await get('?output_modalities=transcription');
const all = await get('');

console.log('可用转写模型数:', stt.length);
console.log('转写模型:', stt.join(', '));
const check = (label, id, list) =>
  console.log(`${list.includes(id) ? 'OK  ' : 'MISS'} ${label}: ${id}`);
check('转写主模型', cfg.sttModel, stt);
check('转写备用模型', cfg.sttFallbackModel, stt);
check('润色模型', cfg.polishModel, all);
