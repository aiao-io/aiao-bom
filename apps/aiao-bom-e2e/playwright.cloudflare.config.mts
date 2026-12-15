import { workspaceRoot } from '@nx/devkit';
import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config.mjs';

const remoteURL = process.env['BASE_URL'];
const localURL = 'http://127.0.0.1:4315';

export default defineConfig({
  ...baseConfig,
  testDir: './cloudflare',
  // 不沿用 baseConfig 的产物目录：CI 里本配置紧接着主 e2e 运行，共用目录会把主 e2e 的报告清掉。
  outputDir: 'test-output/playwright-cloudflare/output',
  reporter: [['line'], ['html', { outputFolder: 'test-output/playwright-cloudflare/report', open: 'never' }]],
  retries: 0,
  projects: [{ name: 'chromium' }],
  use: { ...baseConfig.use, baseURL: remoteURL || localURL },
  webServer:
    remoteURL ? undefined : (
      {
        command: 'pnpm --filter @aiao/aiao-bom exec wrangler dev --config wrangler.json --ip 127.0.0.1 --port 4315',
        url: localURL,
        reuseExistingServer: false,
        cwd: workspaceRoot,
        timeout: 120000
      }
    )
});
