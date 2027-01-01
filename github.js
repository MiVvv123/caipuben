const messages = {
  401: '令牌无效或已过期', 403: '权限不足或请求过于频繁', 404: '找不到仓库、分支或备份文件',
  409: '分支冲突，请检查远端更新', 422: '仓库尚未初始化或分支已变化',
};

export function stopBackup(message) {
  return Object.assign(new Error(message), { noRetry: true });
}

export function validateTarget({ owner, repo, token }) {
  if (!/^[a-z0-9-]+$/i.test(owner) || !/^[a-z0-9_.-]+$/i.test(repo) || /^\.+$/.test(repo) || !token) {
    throw stopBackup('请填写有效的 GitHub 用户名、私有仓库名和令牌');
  }
}

export function github(config, { fetch: request = globalThis.fetch, baseUrl = 'https://api.github.com', signal } = {}) {
  validateTarget(config);
  const { owner, repo, token } = config;
  const root = `/repos/${owner}/${repo}`;
  async function api(path, { method = 'GET', data, raw = false } = {}) {
    const timeout = AbortSignal.timeout(60000);
    let response;
    try {
      response = await request(baseUrl + path, {
        method, redirect: 'error', cache: 'no-store', credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        },
        body: data && JSON.stringify(data),
      });
    } catch {
      throw new Error('网络连接失败或请求超时');
    }
    if (!response.ok) throw new Error(messages[response.status] ?? `GitHub 请求失败（${response.status}）`);
    try {
      return raw ? await response.blob() : await response.json();
    } catch {
      throw new Error('GitHub 响应不完整');
    }
  }
  const get = path => api(root + path);
  async function connect() {
    await api('/user');
    const info = await get('');
    if (info.private !== true || info.visibility !== 'private') throw stopBackup('仅允许使用私有仓库');
    const branch = info.default_branch.split('/').map(encodeURIComponent).join('/');
    const ref = await get(`/git/ref/heads/${branch}`);
    return { branch, head: ref.object.sha };
  }
  return {
    connect, get,
    post: (path, data) => api(root + path, { method: 'POST', data }),
    advance: (branch, sha) => api(`${root}/git/refs/heads/${branch}`, { method: 'PATCH', data: { sha, force: false } }),
    contents: (path, head) => api(`${root}/contents/${path}?ref=${encodeURIComponent(head)}`, { raw: true }),
  };
}
