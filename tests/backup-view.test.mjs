import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { showBackup } from '../backup-view.js';

function setup() {
  const saved = { owner: 'me', repo: 'cook', token: 'private-example', enabled: true, status: '未备份' };
  const owner = {}, repo = {}, enabled = {}, password = { value: '' };
  const state = {}, message = {}, alert = {}, test = {}, manual = {}, clear = {};
  const form = {
    elements: { namedItem: name => ({ owner, repo, enabled })[name] },
    querySelector: selector => ({
      '[type="password"]': password, '[role="status"]': message, '[role="alert"]': alert,
      '.test': test, '.manual': manual, '.clear': clear,
    })[selector],
  };
  const container = { querySelector: selector => ({ form, '.backup-state': state })[selector] };
  let notify;
  const calls = [];
  const backup = {
    read: () => ({ ...saved }),
    subscribe(listener) { notify = listener; return () => { notify = null; }; },
    configure(config) { calls.push(config); Object.assign(saved, config); notify(); },
    test() { calls.push('test'); },
    manual() { calls.push('manual'); },
    clear() { saved.token = ''; saved.enabled = false; notify(); },
  };
  const stop = showBackup(container, backup);
  const publish = changes => { Object.assign(saved, changes); notify?.(); };
  return { owner, repo, enabled, password, state, message, alert, test, manual, clear, form, calls, backup, stop, publish };
}

test('密码框无表单字段名，不参与原生表单提交', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const settings = html.match(/<template id="settings">([\s\S]*?)<\/template>/)[1];
  const input = settings.match(/<input [^>]*type="password"[^>]*>/)[0];
  assert.doesNotMatch(input, /(?:name|value)=/);
  assert.match(input, /autocomplete="off"/);
});

test('仅回填非敏感字段；保存时空白沿用原令牌，未勾选显式关闭', async () => {
  const ui = setup();
  assert.equal(ui.owner.value, 'me');
  assert.equal(ui.repo.value, 'cook');
  assert.equal(ui.enabled.checked, true);
  assert.equal(ui.password.value, '');
  assert.doesNotMatch(ui.state.textContent, /private-example/);
  ui.enabled.checked = false;
  ui.password.value = '  ';
  let prevented = false;
  await ui.form.onsubmit({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(ui.calls, [{ owner: 'me', repo: 'cook', enabled: false, token: 'private-example' }]);
  assert.equal(ui.password.value, '');
  assert.match(ui.message.textContent, /已保存/);
});

test('切换目标不能复用令牌，测试和立即备份先保存当前输入', async () => {
  const ui = setup();
  ui.repo.value = ' new ';
  await ui.test.onclick();
  assert.match(ui.alert.textContent, /重新输入/);
  ui.password.value = ' replacement ';
  await ui.test.onclick();
  assert.equal(ui.password.value, '');
  assert.match(ui.message.textContent, /连接成功/);
  ui.owner.value = 'org';
  await ui.manual.onclick();
  assert.match(ui.alert.textContent, /重新输入/);
  ui.password.value = 'another';
  await ui.manual.onclick();
  assert.deepEqual(ui.calls, [
    { owner: 'me', repo: 'new', enabled: true, token: 'replacement' }, 'test',
    { owner: 'org', repo: 'new', enabled: true, token: 'another' }, 'manual',
  ]);
  assert.doesNotMatch(ui.state.textContent, /replacement|another/);
});

test('订阅只更新状态与成功时间，不覆盖草稿；退出后取消订阅', () => {
  const ui = setup();
  ui.repo.value = 'draft';
  ui.password.value = 'unsaved';
  const lastSuccess = Date.now();
  ui.publish({ status: '失败', reason: '请检查网络', lastSuccess });
  const text = ui.state.textContent;
  assert.match(text, /失败.*请检查网络/);
  assert.ok(text.includes(new Date(lastSuccess).toLocaleString('zh-CN')));
  assert.equal(ui.repo.value, 'draft');
  assert.equal(ui.password.value, 'unsaved');
  ui.stop();
  ui.publish({ status: '已成功' });
  assert.equal(ui.state.textContent, text);
  assert.equal(ui.password.value, '');
});

test('配置失败阻止备份，连接失败展示安全原因', async () => {
  const ui = setup();
  ui.backup.test = async () => { throw Error('权限不足'); };
  await ui.test.onclick();
  assert.equal(ui.alert.textContent, '权限不足');
  ui.backup.configure = () => { throw Error('保存失败'); };
  await ui.manual.onclick();
  assert.equal(ui.alert.textContent, '保存失败');
  assert.ok(!ui.calls.includes('manual'));
});

test('清除不保存草稿，旧连接结果不能覆盖清除提示', async () => {
  const ui = setup();
  let finish;
  ui.backup.test = () => new Promise(resolve => { finish = resolve; });
  const pending = ui.test.onclick();
  ui.password.value = 'draft';
  await ui.clear.onclick();
  finish();
  await pending;
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.enabled.checked, false);
  assert.equal(ui.password.value, '');
  assert.match(ui.message.textContent, /已清除/);
  assert.match(ui.state.textContent, /未保存/);
});
