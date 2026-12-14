const { defineConfig } = require('@playwright/test');
const port = Number(process.env.KANBAYA_TEST_PORT || 8765);
module.exports = defineConfig({
  testDir: './tests',
  workers: 1,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1280, height: 800 } },
  webServer: {
    command: 'node tests\\server.js',
    url: `http://127.0.0.1:${port}/app/`,
    reuseExistingServer: false
  }
});
