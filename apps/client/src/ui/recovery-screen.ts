/** Shown when no graphics backend starts, or when the device is lost mid-drive. */
export function showRecoveryScreen(title: string, detail: string): void {
  document.getElementById('loading')?.remove();
  document.querySelector('.fault')?.remove();
  const screen = document.createElement('main');
  screen.className = 'fault';
  screen.setAttribute('role', 'alert');
  const heading = document.createElement('h1');
  heading.textContent = title;
  const help = document.createElement('p');
  help.textContent = 'Turn on hardware acceleration in your browser settings, update the browser, or try the WebGL 2 mode.';
  const reason = document.createElement('pre');
  reason.textContent = detail;
  const retry = document.createElement('button');
  retry.textContent = 'Reload';
  retry.addEventListener('click', () => location.reload());
  const fallback = document.createElement('a');
  fallback.textContent = 'Open in WebGL 2 mode';
  fallback.href = '?backend=webgl2';
  screen.append(heading, help, reason, retry, fallback);
  document.body.append(screen);
}
