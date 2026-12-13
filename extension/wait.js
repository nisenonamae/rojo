// 10秒待ち：衝動で開くのを、いったん止める
const url = location.hash.slice(1);
let host = '';
try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) {}
document.getElementById('site').textContent = host;
document.getElementById('back').innerHTML = ic('arrow-back-up', 26);
document.getElementById('go').innerHTML = ic('door-enter', 26);
chrome.runtime.sendMessage({ type: 'attempt' });

const total = 10;
let left = total;
const ring = document.getElementById('ring');
const num = document.getElementById('num');
const t = setInterval(() => {
  left--;
  num.textContent = left;
  ring.style.strokeDashoffset = 314.2 * (1 - left / total);
  if (left <= 0) { clearInterval(t); document.getElementById('go').classList.add('on'); }
}, 1000);

document.getElementById('back').onclick = () => {
  if (history.length > 1) history.back();
  else location.replace('shell.html');
};
document.getElementById('go').onclick = async () => {
  if (left > 0 || !/^https?:\/\//.test(url)) return;
  await chrome.runtime.sendMessage({ type: 'pass', url });
  location.replace(url);
};
