import test from 'node:test';
import assert from 'node:assert/strict';
import { createViteConfig } from './vite-common.mjs';

test('the development API proxy leaves public contract files with the UI host', () => {
  const saved = { target: process.env.VITE_CONTROL_PLANE_PROXY_TARGET, mode: process.env.VITE_CONTROL_PLANE_MODE };
  try {
    process.env.VITE_CONTROL_PLANE_PROXY_TARGET = 'http://127.0.0.1:1';
    process.env.VITE_CONTROL_PLANE_MODE = 'local';
    const { proxy } = createViteConfig('production').server;
    const proxied = (path) => Object.keys(proxy).some((key) => key.startsWith('^') ? new RegExp(key).test(path) : path.startsWith(key));
    for (const path of ['/api', '/api?query=1', '/api/v1/auth/session', '/api/provider/v1/provider/me', '/api/offering/v1/offerings', '/api/app/v1/auth/session', '/health/ready', '/version']) {
      assert.equal(proxied(path), true, path);
    }
    for (const path of ['/api-contract-v1.json', '/api-contracts/v1/common.openapi.json', '/api-contracts/v1/bundled/provider.openapi.json', '/api-docs/logo.png']) {
      assert.equal(proxied(path), false, path);
    }
  } finally {
    for (const [key, value] of [['VITE_CONTROL_PLANE_PROXY_TARGET', saved.target], ['VITE_CONTROL_PLANE_MODE', saved.mode]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
