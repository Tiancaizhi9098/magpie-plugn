import { fileURLToPath } from "node:url";
import { dataDirectory } from './lib/store.mjs';
import { startServiceManager } from './lib/service.mjs';
import { configureTurns } from './lib/turns.mjs';
import { installBundle } from './lib/bundle.mjs';

export const ModelPromptCatalog = async (_input, options = {}) => {
  if (process.env.MAGPIE_PLUGN_ADDING === '1') return {};
  const pluginRoot = fileURLToPath(new URL('.', import.meta.url));
  const directory = dataDirectory();
  try { await installBundle({ pluginRoot, directory }); }
  catch { console.warn('Uncloak 安装未完成，请在 Magpie 的「已安装」中检查两个插件。'); }
  const port=options.servicePort??34931;
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('servicePort 必须是 1024 到 65535 之间的端口。');
  await startServiceManager({
    pluginRoot, directory,
    port, gatewayAddress: options.gatewayAddress || process.env.MAGPIE_ADDR || '127.0.0.1:3425',
    onState: configureTurns
  });
  return {};
};
