import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Use disposable, unlinked objects so ordinary roles must not read them.
export async function verifyStorageAccess(anonymous, clients) {
  const admin = clients.find(item => item.role === 'admin').client;
  const { data: identity, error: identityError } = await admin.auth.getUser();
  assert.ok(!identityError && identity?.user?.id, 'Storage verification requires a valid administrator');
  const bucket = 'technical-documents';
  const path = `${identity.user.id}/${randomUUID()}.png`;
  const cleanupPaths = [path];
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr1cAAAAASUVORK5CYII=', 'base64');
  let uploaded = false;
  try {
    const { error: uploadError } = await admin.storage.from(bucket).upload(path, bytes, { contentType: 'image/png', upsert: false, cacheControl: '0' });
    assert.ok(!uploadError, `Administrator must upload a synthetic private Storage object (${uploadError?.statusCode || uploadError?.code || 'NO_CODE'}; ${/row.level|policy|permission/i.test(uploadError?.message || '') ? 'ACCESS_POLICY' : /bucket/i.test(uploadError?.message || '') ? 'BUCKET' : 'STORAGE_RESPONSE'})`);
    uploaded = true;
    const { data: content, error: downloadError } = await admin.storage.from(bucket).download(path);
    assert.ok(!downloadError && content, 'Administrator must read the uploaded object');
    assert.deepEqual(Buffer.from(await content.arrayBuffer()), bytes);
    const { error: anonymousError } = await anonymous.storage.from(bucket).download(path);
    assert.ok(anonymousError, 'Anonymous users must not read private Storage');
    for (const { role, client } of clients.filter(item => item.role !== 'admin')) {
      const { error: readError } = await client.storage.from(bucket).download(path);
      assert.ok(readError, `${role} must not read unlinked private documents`);
      const { data: user, error: userError } = await client.auth.getUser();
      assert.ifError(userError);
      if (role === 'technician') {
        const drawing = Buffer.from('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n');
        const drawingPath = `${user.user.id}/${randomUUID()}.dxf`;
        const foreignPath = `${identity.user.id}/${randomUUID()}.dxf`;
        cleanupPaths.push(drawingPath, foreignPath);
        const options = { contentType: 'image/vnd.dxf', upsert: false, cacheControl: '0' };
        const { error: writeError } = await client.storage.from(bucket).upload(drawingPath, drawing, options);
        assert.ok(!writeError, 'A technician must be able to upload a drawing to their own folder');
        const { error: wrongOwner } = await client.storage.from(bucket).upload(foreignPath, drawing, options);
        assert.ok(wrongOwner, 'A technician must not upload to another account folder');
        const { data: readBack, error: readBackError } = await admin.storage.from(bucket).download(drawingPath);
        assert.ok(!readBackError && readBack, 'Administrator must be able to read the new private drawing');
        assert.deepEqual(Buffer.from(await readBack.arrayBuffer()), drawing);
      } else {
        const deniedPath = `${user.user.id}/${randomUUID()}.png`;
        cleanupPaths.push(deniedPath);
        const { error: writeError } = await client.storage.from(bucket).upload(deniedPath, bytes, { contentType: 'image/png', upsert: false, cacheControl: '0' });
        assert.ok(writeError, `${role} must not upload technical documents`);
      }
      await client.storage.from(bucket).remove([path]);
      const { data: preserved, error: preservedError } = await admin.storage.from(bucket).list(identity.user.id, { search: path.split('/')[1] });
      assert.ok(!preservedError && preserved?.some(item => item.name === path.split('/')[1]), `${role} must not delete the administrator object`);
    }
  } finally {
    if (uploaded) {
      const { error } = await admin.storage.from(bucket).remove(cleanupPaths);
      assert.ok(!error, 'Synthetic Storage cleanup failed');
      // Check authoritative inventory rather than a potentially cached download.
      const { data: remaining, error: inventoryError } = await admin.storage.from(bucket).list(identity.user.id, { search: path.split('/')[1] });
      assert.ok(!inventoryError && Array.isArray(remaining) && !remaining.some(item => item.name === path.split('/')[1]), 'Synthetic Storage object must be removed');
    }
  }
}
