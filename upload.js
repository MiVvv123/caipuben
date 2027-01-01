import { stopBackup } from './github.js';

export async function digest(blob) {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export async function describeSnapshot({ recipes, orders, images }) {
  const metadata = [];
  for (const { id, width, height, createdAt, blob } of images) {
    metadata.push({ id, width, height, createdAt, sha256: await digest(blob) });
  }
  const data = { schemaVersion: 1, recipes, orders, images: metadata };
  return { data, fingerprint: await digest(new Blob([JSON.stringify(data)])) };
}

export async function uploadSnapshot(client, snapshot, previous = {}, beforeAdvance = () => {}, pending) {
  const { branch, head } = await client.connect();
  const commit = await client.get(`/git/commits/${head}`);
  const base = commit.tree.sha;
  const remote = await client.get(`/git/trees/${base}?recursive=1`);
  if (remote.truncated) throw stopBackup('仓库目录过大，请使用专用备份仓库');
  const files = new Map(remote.tree.map(file => [file.path, file.sha]));
  const manifestSha = files.get('manifest.json');
  if (pending?.manifestSha && pending.manifestSha === manifestSha) previous = pending;
  // 设备首次连接已有备份，或另一设备已推进远端时，不能直接覆盖。
  if (manifestSha && previous.head !== head && previous.manifestSha !== manifestSha) {
    throw stopBackup('远端已有其他备份，请先从备份恢复');
  }
  const { data, fingerprint } = await describeSnapshot(snapshot);
  if (manifestSha && previous.fingerprint === fingerprint && data.images.every(image => {
    const sha = previous.uploaded?.[image.id]?.sha;
    return sha && files.get(`images/${image.id}.jpg`) === sha;
  })) return { ...previous, head, manifestSha };

  const tree = [];
  const uploaded = {};
  const entry = (path, sha) => ({ path, mode: '100644', type: 'blob', sha });
  for (const [index, image] of data.images.entries()) {
    if (!/^[a-z0-9_-]+$/i.test(image.id)) throw stopBackup('图片编号无效');
    const path = `images/${image.id}.jpg`;
    const old = previous.uploaded?.[image.id];
    if (old && old.sha256 === image.sha256 && files.get(path) === old.sha) {
      uploaded[image.id] = old;
      continue;
    }
    const content = await base64(snapshot.images[index].blob);
    const { sha } = await client.post('/git/blobs', { encoding: 'base64', content });
    uploaded[image.id] = { sha, sha256: image.sha256 };
    tree.push(entry(path, sha));
  }
  for (const id of Object.keys(previous.uploaded ?? {})) {
    const path = `images/${id}.jpg`;
    if (!uploaded[id] && files.has(path)) tree.push(entry(path, null));
  }
  const manifest = JSON.stringify({ ...data, exportedAt: new Date().toISOString() });
  const blob = await client.post('/git/blobs', { encoding: 'utf-8', content: manifest });
  tree.push(entry('manifest.json', blob.sha));
  const next = await client.post('/git/trees', { base_tree: base, tree });
  const saved = await client.post('/git/commits', { message: '菜谱本备份', tree: next.sha, parents: [head] });
  const checkpoint = { head: saved.sha, manifestSha: blob.sha, fingerprint, uploaded };
  beforeAdvance(checkpoint);
  await client.advance(branch, saved.sha);
  return checkpoint;
}
