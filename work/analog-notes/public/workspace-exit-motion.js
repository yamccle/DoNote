/**
 * [INPUT]: 读取 prefers-reduced-motion 偏好、dialog 打开状态与 toast 生命周期。
 * [OUTPUT]: 为用户主动关闭的浮窗（✕ / 取消 / Esc）与自动消失的 Toast 补上退场动画，弥补「只有进场没有退场」的断层。
 * [POS]: 退场动效运行时补丁，只挂在明确的用户关闭路径上；程序化 close()（保存后关闭等）保持瞬时，避免同一元素 close→showModal 在动画期间撞车抛 InvalidStateError。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const EXIT_MS = 130;
  const prefersReduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const closingDialogs = new WeakSet();
  const activeFinishers = new Set();

  function closeDialog(dialog) {
    if (!dialog || !dialog.open) return;
    if (closingDialogs.has(dialog) || prefersReduceMotion() || typeof dialog.animate !== 'function') {
      dialog.close();
      return;
    }
    closingDialogs.add(dialog);
    dialog.classList.add('donote-closing');
    const frames = [{ opacity: 1, translate: '0 0', scale: 1 }, { opacity: 0, translate: '0 6px', scale: .995 }];
    const options = { duration: EXIT_MS, easing: 'ease-out', fill: 'forwards' };
    const animations = [dialog.animate(frames, options)];
    try { animations.push(dialog.animate([{ opacity: 1 }, { opacity: 0 }], { ...options, pseudoElement: '::backdrop' })); }
    catch { /* 旧内核不支持 ::backdrop 伪元素动画，忽略即可 */ }
    const finish = () => {
      if (!activeFinishers.delete(finish)) return;
      closingDialogs.delete(dialog);
      dialog.classList.remove('donote-closing');
      for (const animation of animations) { try { animation.cancel(); } catch {} }
      // 动画期间可能已被别处关闭或重新打开，只在仍然打开时补一次 close
      if (dialog.open) dialog.close();
    };
    activeFinishers.add(finish);
    animations[0].finished.then(finish, finish);
  }

  // 若用户在浮窗退场动画尚未结束的 130ms 内立即打开 popover（如设置面板/菜单），
  // 须在 popover 进入顶层前先同步收尾退场浮窗，防止延迟执行的 dialog.close() 抢走焦点并误关 popover。
  document.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open' || !activeFinishers.size) return;
    for (const finish of [...activeFinishers]) finish();
  }, true);

  function fadeOutToast(el, done) {
    if (el.dataset.closing === '1') return;
    el.dataset.closing = '1';
    if (prefersReduceMotion() || typeof el.animate !== 'function') { done(); return; }
    const animation = el.animate(
      [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 8px' }],
      { duration: 140, easing: 'ease-out', fill: 'forwards' }
    );
    animation.finished.then(done, done);
  }

  // Esc 关闭：防误触逻辑（workspace-dialogs.js 的捕获监听）已 preventDefault 的浮窗不接管
  document.addEventListener('cancel', event => {
    const dialog = event.target;
    if (!(dialog instanceof HTMLDialogElement) || event.defaultPrevented) return;
    if (prefersReduceMotion() || typeof dialog.animate !== 'function') return;
    event.preventDefault();
    closeDialog(dialog);
  });

  window.DoNoteMotion = { closeDialog, fadeOutToast, isClosing: dialog => closingDialogs.has(dialog) };
})();
