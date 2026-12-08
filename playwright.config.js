const port = Number(process.env.PLAYWRIGHT_PORT || 8765);
module.exports = {
    testDir: './tests',
    testMatch: '**/*.spec.js',
    use: { baseURL: `http://127.0.0.1:${port}`, channel: 'chrome', headless: true, timezoneId: 'America/New_York' },
    webServer: { command: `python3 -m http.server ${port} --bind 127.0.0.1`, url: `http://127.0.0.1:${port}`, reuseExistingServer: true, stdout: 'ignore', stderr: 'ignore' },
};
