import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'station-nebula-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const config = join(home, 'config');
  const units = join(config, 'systemd/user');
  mkdirSync(units, { recursive: true });
  const script = join(home, 'member.sh');
  copyFileSync(new URL('../nucleus/member.sh', import.meta.url), script);
  const env = { HOME: home, XDG_CONFIG_HOME: config, PATH: home + ':/usr/bin:/bin' };
  const bin = join(home, 'nucleus-linux-' + (process.arch === 'arm64' ? 'arm64' : 'amd64'));
  writeFileSync(bin, `#!/bin/sh
[ "$*" = identity ] || { touch "$HOME/unexpected"; exit 1; }
case "$NUCLEUS_HOME" in
  "$HOME/owner state") echo '{"name":"Gateway","node_id":"owner","fabric_id":"first","owner_id":"owner"}' ;;
  "$HOME/member") echo '{"name":"GPU","node_id":"member","fabric_id":"second","owner_id":"remote"}' ;;
  "") echo '{"name":"Default","node_id":"default"}' ;;
  *) echo 'private diagnostic' >&2; exit 1 ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(home, 'systemctl'), `#!/bin/sh
case "$*" in
  "--user show --property=ActiveState --value -- gpu.service") echo active ;;
  "--user show --property=ActiveState --value -- "*-gateway.service) echo inactive ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const run = (action = 'inventory') => JSON.parse(execFileSync('/bin/sh', [script, action], { env, encoding: 'utf8' }));
  return { home, config, units, run };
}

const linux = { skip: process.platform !== 'linux' };
test('opening inventory without profiles never initializes a node', linux, t => {
  const { config, run } = setup(t);
  assert.deepEqual(run(), { identity: {}, services: [] });
  assert.equal(existsSync(join(config, 'nucleus')), false);
});

test('Meld service profiles are independent from the default pairing target', linux, t => {
  const { home, config, units, run } = setup(t);
  const prefix = 'nucleus-meld-abcdef012345';
  const gateway = join(units, prefix + '-gateway.service');
  writeFileSync(gateway, `[Service]
Environment="NUCLEUS_HOME=${home}/owner state"
ExecStart="/some path/nucleus" "run" "--no-open"
`);
  const worker = `[Unit]
Wants=tunnel.service ${prefix}-generation.service ${prefix}-review.service
[Service]
Environment=NUCLEUS_HOME=${home}/member
ExecStart=/opt/bin/nucleus run --inference /private/config.json
`;
  writeFileSync(join(units, 'gpu.service'), worker);
  writeFileSync(join(units, 'unrelated.service'), worker.replace('Wants=', 'Description='));
  writeFileSync(join(units, 'not-nucleus.service'), worker.replace('/opt/bin/nucleus', '/bin/echo /opt/bin/nucleus'));
  symlinkSync(gateway, join(units, 'nucleus-meld-abcdef012346-gateway.service'));
  const inventory = run();
  assert.deepEqual(inventory.identity, {});
  assert.deepEqual(inventory.services.map(s => [s.kind, s.state, s.identity.name]), [
    ['worker', 'active', 'GPU'], ['gateway', 'inactive', 'Gateway']
  ]);
  mkdirSync(join(config, 'nucleus'));
  writeFileSync(join(config, 'nucleus/state.json'), 'private data');
  assert.deepEqual(run('status'), { name: 'Default', node_id: 'default' });
  assert.deepEqual(run().identity, run('status'));
  assert.equal(existsSync(join(home, 'unexpected')), false);
});

test('unreadable service profiles neither execute unit text nor expose it', linux, t => {
  const { home, units, run } = setup(t);
  writeFileSync(join(units, 'bad.service'), `[Unit]
Requires=nucleus-meld-123456abcdef-review.service
[Service]
Environment="NUCLEUS_HOME=/missing/$(touch ${home}/unexpected)"
ExecStart=/opt/bin/nucleus run
`);
  assert.deepEqual(run(), { identity: {}, services: [{ kind: 'worker', state: 'unknown', identity: null }] });
  assert.equal(existsSync(join(home, 'unexpected')), false);
});
