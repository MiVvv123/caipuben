export function showBackup(container, backup) {
  const form = container.querySelector('form');
  const owner = form.elements.namedItem('owner');
  const repo = form.elements.namedItem('repo');
  const enabled = form.elements.namedItem('enabled');
  const password = form.querySelector('[type="password"]');
  const state = container.querySelector('.backup-state');
  const message = form.querySelector('[role="status"]');
  const alert = form.querySelector('[role="alert"]');
  let revision = 0;

  const initial = backup.read();
  owner.value = initial.owner;
  repo.value = initial.repo;
  enabled.checked = initial.enabled;

  function update() {
    const { token, enabled, status, reason, lastSuccess } = backup.read();
    const time = lastSuccess ? new Date(lastSuccess).toLocaleString('zh-CN') : '暂无';
    state.textContent = `自动备份${enabled ? '已开启' : '已关闭'} · token ${token ? '已保存' : '未保存'}\n` +
      `备份状态：${status}${reason ? `（${reason}）` : ''}\n上次成功：${time}`;
  }
  update();
  const unsubscribe = backup.subscribe(update);

  function resetMessage() {
    revision++;
    alert.textContent = message.textContent = '';
  }

  function draft() {
    const saved = backup.read();
    const target = { owner: owner.value.trim(), repo: repo.value.trim() };
    const token = password.value.trim();
    if (!token && saved.token && (target.owner !== saved.owner || target.repo !== saved.repo)) {
      throw Error('更换备份目标时，请重新输入 token。');
    }
    return { ...target, token: token || saved.token, enabled: enabled.checked };
  }

  async function run(action) {
    resetMessage();
    const current = revision;
    try {
      if (action === 'clear') {
        backup.clear();
        password.value = '';
        enabled.checked = false;
        message.textContent = '已清除本机 token，自动备份已关闭。';
        return;
      }
      if (action === 'test') {
        message.textContent = '正在测试连接…';
        await backup.test(draft());
        if (current === revision) message.textContent = '连接成功。';
        return;
      }
      if (action === 'restore') {
        const target = draft();
        const controls = [...form.elements];
        for (const control of controls) control.disabled = true;
        message.textContent = '正在下载并校验备份，请勿关闭页面。';
        try {
          const restored = await backup.restore(target, prompt => current === revision && window.confirm(prompt));
          if (restored) window.location.reload();
          else message.textContent = '已取消恢复，本机数据未更改。';
        } finally {
          for (const control of controls) control.disabled = false;
        }
        return;
      }
      backup.configure(draft());
      password.value = '';
      if (action === 'manual') {
        await backup.manual();
      } else {
        message.textContent = '配置已保存。';
      }
    } catch (error) {
      if (current !== revision) return;
      message.textContent = '';
      alert.textContent = error.message;
    }
  }

  form.oninput = resetMessage;
  form.onsubmit = event => {
    event.preventDefault();
    return run('save');
  };
  form.querySelector('.test').onclick = () => run('test');
  form.querySelector('.manual').onclick = () => run('manual');
  form.querySelector('.restore').onclick = () => run('restore');
  form.querySelector('.clear').onclick = () => run('clear');
  return () => {
    revision++;
    password.value = '';
    unsubscribe();
  };
}
