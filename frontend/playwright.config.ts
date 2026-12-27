import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  // A test that passes the second time is broken all the same
  retries: 0,
  reporter: 'list',
  projects: [
    { name: 'iphone', use: devices['iPhone 15'] },
    { name: 'android', use: devices['Pixel 7'] },
    { name: 'mac-safari', use: devices['Desktop Safari'] },
    { name: 'mac-chrome', use: devices['Desktop Chrome'] },
  ],
})
