import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';

const digest = v => createHash('sha256').update(v).digest('base64url');

test('promptless provisioning issues a per-install key that then authorizes backup status', async t => {
  const root = 'fixtureRoot123';
  let handler;
  const keys = new Map();
  const oldFetch = globalThis.fetch;
  globalThis.Deno = {serve: f => {handler = f}, env: {get: k => ({
    SUPABASE_URL: 'https://backend.test', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service'
  })[k]}};
  t.after(() => {globalThis.fetch = oldFetch; delete globalThis.Deno;});
  globalThis.fetch = async (target, opts = {}) => {
    const u = new URL(target);
    if (u.hostname === 'backend.test' && u.pathname.endsWith('/mnemosyne_owner_drive_root_read')) return Response.json(root);
    if (u.hostname === 'backend.test' && u.pathname.endsWith('/mnemosyne_device_keys')) {
      if (opts.method === 'PATCH') {
        const install = u.searchParams.get('install_id').slice(3);
        for (const row of keys.values()) if (row.install_id === install) row.revoked = true;
        return new Response(null, {status: 204});
      }
      if (opts.method === 'POST') {
        const row = JSON.parse(opts.body);
        keys.set(row.key_hash, {...row, revoked: false});
        return new Response(null, {status: 201});
      }
      const hash = u.searchParams.get('key_hash')?.slice(3);
      if (hash) {
        const row = keys.get(hash);
        return Response.json(row && !row.revoked ? [{install_id: row.install_id}] : []);
      }
      return Response.json([...keys.values()].filter(r => !r.revoked).map(r => ({id: r.key_hash})));
    }
    if (u.hostname === 'backend.test') return Response.json({
      device_key: 'fixture-code', client_id: 'fixture-client', client_secret: 'fixture-secret',
      owner_email: 'owner@example.test', refresh_token: 'fixture-refresh'
    });
    if (u.hostname === 'oauth2.googleapis.com') return Response.json({access_token: 'fixture-access', expires_in: 3600});
    if (u.pathname.endsWith('/about')) return Response.json({user: {permissionId: 'fixtureOwner', emailAddress: 'owner@example.test'}});
    if (u.pathname.endsWith('/' + root)) return Response.json({
      id: root, mimeType: 'application/vnd.google-apps.folder', trashed: false, capabilities: {canAddChildren: true}
    });
    throw new Error('Unexpected route: ' + u.href);
  };
  const src = await readFile(new URL('../supabase/functions/mnemosyne-owner-backup/index.ts', import.meta.url), 'utf8');
  await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(src)).toString('base64'));

  const installId = '11111111-2222-4333-8444-555555555555';
  const provision = () => handler(new Request('https://backup.test/provision', {
    method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({installId, label: 'Test Phone'})
  }));
  let out = await provision();
  assert.equal(out.status, 200);
  const issued = await out.json();
  assert.equal(issued.account, 'fixtureOwner');
  assert.match(issued.deviceKey, /^[A-Za-z0-9_-]{43}$/);
  // Only the hash is stored server-side.
  assert.ok(keys.has(digest(issued.deviceKey)));
  assert.ok(![...keys.keys()].includes(issued.deviceKey));

  const status = key => handler(new Request('https://backup.test/', {
    method: 'POST', headers: {authorization: 'Bearer ' + key}, body: JSON.stringify({action: 'status'})
  }));
  out = await status(issued.deviceKey);
  assert.equal(out.status, 200);
  assert.equal((await out.json()).connected, true);
  // The pre-existing global owner key still works.
  out = await status('fixture-code');
  assert.equal(out.status, 200);
  // A wrong key is rejected.
  out = await status('Z'.repeat(43));
  assert.equal(out.status, 401);
  // Re-provisioning the same install revokes its previous key.
  const firstKey = issued.deviceKey;
  out = await provision();
  assert.equal(out.status, 200);
  out = await status(firstKey);
  assert.equal(out.status, 401);
  // A malformed install id is refused.
  out = await handler(new Request('https://backup.test/provision', {
    method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({installId: 'not-a-uuid'})
  }));
  assert.equal(out.status, 400);
});
