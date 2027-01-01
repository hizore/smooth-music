// Every website evaluation is bounded. A pending media.play() promise must never
// leave the desktop player loading forever or block shutdown.
function evaluate(window, script, userGesture = false, timeout = 3500) {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return Promise.reject(new Error('Окно YouTube Music закрыто.'));
  let timer;
  return Promise.race([
    window.webContents.executeJavaScript(script, userGesture),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('YouTube Music не ответил вовремя. Повторите действие.')), timeout); }),
  ]).finally(() => clearTimeout(timer));
}

module.exports = { evaluate };
