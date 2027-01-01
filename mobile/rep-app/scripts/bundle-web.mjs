// Copies the web app into www/ so the APK can open without a network connection.
import fs from 'node:fs';

fs.rmSync('www', { recursive: true, force: true });
fs.cpSync('../../public', 'www', { recursive: true });
fs.copyFileSync('web/rep-boot.js', 'www/rep-boot.js');
fs.rmSync('www/sw.js', { force: true });

let html = fs.readFileSync('www/index.html', 'utf8');
const marker = '<script src="/saas-boot.js"></script>';
if (!html.includes(marker)) throw new Error('index.html: saas-boot.js tag not found');
html = html
  .replace(marker, `<script src="/rep-boot.js"></script>\n${marker}`)
  .replace('<script src="sw-register.js"></script>', '')
  .replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>/g, '');
fs.writeFileSync('www/index.html', html);
console.log('www/ ready');
