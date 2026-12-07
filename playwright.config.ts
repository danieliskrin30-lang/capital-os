import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const installedChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync(installedChrome) ? installedChrome : undefined);
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4181', browserName: 'chromium', launchOptions: { executablePath }, viewport: { width: 402, height: 874 } },
  webServer: { command: 'npm exec vite -- preview --host 127.0.0.1 --port 4181 --strictPort', url: 'http://127.0.0.1:4181', reuseExistingServer: false },
});
