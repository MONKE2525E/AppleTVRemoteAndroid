// Run with: node --test scripts/test-release-manifest.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repository = 'owner/app';
const url = tag => `https://github.com/${repository}/releases/download/${tag}/TVRemote.apk`;
const bridge = { versionCode: 9, versionName: '1.5.0', apkUrl: url('v1.5.0'), sha256: 'a'.repeat(64), size: 100 };

// A scratch project plus a stand-in `gh` that serves the bridge release's update.json.
function run(versionName, versionCode, published) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-'));
  const write = (name, text, mode) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text, { mode });
  };
  write('version.properties', `VERSION_CODE=${versionCode}\nVERSION_NAME=${versionName}\n`);
  write('update-channel.properties', `GITHUB_REPOSITORY=${repository}\n`);
  write('android/app/build/outputs/apk/release/app-release.apk', 'apk');
  if (published) write('bridge.json', JSON.stringify(published));
  write('bin/gh', `#!/bin/sh\nexec cat "${root}/bridge.json"\n`, 0o755);
  const result = spawnSync(process.execPath, [path.join(__dirname, 'release-manifest.cjs'), 'dist'], {
    cwd: root, encoding: 'utf8',
    env: { PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}` },
  });
  const read = name => JSON.parse(fs.readFileSync(path.join(root, 'dist', name), 'utf8'));
  const output = result.status === 0 ? { legacy: read('update.json'), current: read('update-v2.json') } : {};
  fs.rmSync(root, { recursive: true, force: true });
  return { ...result, ...output };
}

test('both manifests describe the bridge release, without looking anything up', () => {
  const result = run('1.5.0', 9);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stdout, 'v1.5.0\n');
  assert.deepStrictEqual(result.legacy, result.current);
  assert.strictEqual(result.current.apkUrl, url('v1.5.0'));
});

test('later releases leave update.json on the bridge', () => {
  for (const [name, code] of [['1.5.1', 10], ['1.6.0', 10], ['1.10.0', 30], ['2.0.0', 40]]) {
    const result = run(name, code, bridge);
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(result.legacy, bridge);
    assert.strictEqual(result.current.versionName, name);
    assert.strictEqual(result.current.apkUrl, url(`v${name}`));
  }
});

test('fails when the bridge release is missing or wrong', () => {
  for (const published of [undefined, { ...bridge, versionName: '1.4.0' }, { ...bridge, apkUrl: url('v1.6.0') },
    { ...bridge, versionCode: 10 }, { ...bridge, sha256: 'bad' }]) {
    assert.notStrictEqual(run('1.6.0', 10, published).status, 0);
  }
});
