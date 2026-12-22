const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const properties = filename => Object.fromEntries(fs.readFileSync(filename, 'utf8').trim().split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => line.split('=')));
const version = properties('version.properties');
const repository = properties('update-channel.properties').GITHUB_REPOSITORY;
const versionCode = Number(version.VERSION_CODE);
const versionName = version.VERSION_NAME;
if (!Number.isSafeInteger(versionCode) || versionCode <= 0 || !/^\d+\.\d+\.\d+$/.test(versionName)) throw new Error('Invalid release version');
if (process.env.GITHUB_REPOSITORY && repository !== process.env.GITHUB_REPOSITORY) throw new Error('Update repository does not match release repository');
const directory = process.argv[2] || 'dist';
fs.mkdirSync(directory, { recursive: true });
const apk = fs.readFileSync('android/app/build/outputs/apk/release/app-release.apk');
const sha256 = crypto.createHash('sha256').update(apk).digest('hex');
fs.writeFileSync(path.join(directory, 'TVRemote.apk'), apk);
const apkUrl = tag => `https://github.com/${repository}/releases/download/${tag}/TVRemote.apk`;
const manifest = {versionCode, versionName, apkUrl: apkUrl(`v${versionName}`), sha256, size: apk.length};

// The first release whose updater reads update-v2.json and accepts the rotated signing key.
// It is the last one v1.4.0 and earlier can install, so their update.json stays on it for good.
const BRIDGE_VERSION = '1.5.0';
const pastBridge = () => {
  const [a, b] = [versionName, BRIDGE_VERSION].map(name => name.split('.').map(Number));
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index] > b[index];
};
function bridgeManifest() {
  const bridge = JSON.parse(execFileSync('gh', ['release', 'download', `v${BRIDGE_VERSION}`, '--repo', repository, '--pattern', 'update.json', '--output', '-'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']}));
  const valid = bridge.versionName === BRIDGE_VERSION && bridge.apkUrl === apkUrl(`v${BRIDGE_VERSION}`) &&
    Number.isSafeInteger(bridge.versionCode) && bridge.versionCode > 0 && bridge.versionCode < versionCode &&
    /^[a-f0-9]{64}$/.test(bridge.sha256) && Number.isSafeInteger(bridge.size) && bridge.size > 0;
  if (!valid) throw new Error(`The v${BRIDGE_VERSION} release has an unusable update.json`);
  return bridge;
}
const json = value => JSON.stringify(value, null, 2) + '\n';
fs.writeFileSync(path.join(directory, 'update.json'), json(pastBridge() ? bridgeManifest() : manifest));
fs.writeFileSync(path.join(directory, 'update-v2.json'), json(manifest));
fs.writeFileSync(path.join(directory, 'SHA256SUMS'), `${sha256}  TVRemote.apk\n`);
console.log(`v${versionName}`);
