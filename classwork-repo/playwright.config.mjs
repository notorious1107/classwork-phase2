import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', testMatch: '**/*.spec.mjs', workers: 2,
  outputDir: 'test-results/browser', reporter: [['list'], ['json', { outputFile: process.env.CLASSWORK_BROWSER_RESULTS || 'test-results/browser.json' }]],
  use: { browserName: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure' }
});
