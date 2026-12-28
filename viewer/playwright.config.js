import { defineConfig } from '@playwright/test';

// BASE_URL tests a page that is already being served, such as the Docker image
const server = process.env.BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    actionTimeout: 15_000,
    baseURL: server,
    viewport: { width: 1280, height: 800 },
    // no graphics card needed: draw in software
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], executablePath: process.env.CHROMIUM },
  },
  webServer: process.env.BASE_URL ? undefined : { command: 'npm run preview -- --port 4173 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:4173', reuseExistingServer: false },
});
