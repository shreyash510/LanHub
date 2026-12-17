// Sign the standalone setup with the same private key and message as scripts/sign.js.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const pkg = require('../package.json');
const file = path.join(__dirname, '..', 'dist', `lanchess-setup-${pkg.version}.ps1`);
const keyFile = path.join(os.homedir(), '.lanchess', 'update-signing-key.pem');
if (!fs.existsSync(file)) throw new Error(`Run package:cli first: ${file}`);
if (!fs.existsSync(keyFile)) {
  console.log(`No signing key at ${keyFile}: setup built, but cannot be shared as an update.`);
  process.exit(0);
}
const data = fs.readFileSync(file);
const hash = crypto.createHash('sha256').update(data).digest('hex');
const sig = crypto.sign(null, Buffer.from(`${pkg.version}\n${hash}`), fs.readFileSync(keyFile)).toString('base64');
fs.writeFileSync(file + '.sig', sig);
const dir = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Code', 'User', 'globalStorage', 'turbosoft.vscode-chess', 'update');
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(file, path.join(dir, 'setup.ps1'));
fs.writeFileSync(path.join(dir, 'setup.json'), JSON.stringify({ version: pkg.version, sig }));
console.log(`Signed and shared ${path.basename(file)} from ${dir}`);
