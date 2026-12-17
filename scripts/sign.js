// Signs the built .vsix so colleagues' LAN Chess will accept it as an update,
// and puts it in this computer's LAN Chess folder so it is shared on the network.
//
// The private key is in %USERPROFILE%\.lanchess\update-signing-key.pem (never in the repo).
// Without it, the .vsix is still built but cannot be shared as an update.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const pkg = require('../package.json');
const vsix = path.join(__dirname, '..', 'build', `vscode-chess-${pkg.version}.vsix`);
const keyFile = path.join(os.homedir(), '.lanchess', 'update-signing-key.pem');

if (!fs.existsSync(keyFile)) {
  console.log(`No signing key at ${keyFile}: not signed, cannot be shared as an update.`);
  process.exit(0);
}

const data = fs.readFileSync(vsix);
// Sign the version together with the file, so an old file cannot pretend to be new.
const hash = crypto.createHash('sha256').update(data).digest('hex');
const sig = crypto.sign(null, Buffer.from(`${pkg.version}\n${hash}`), fs.readFileSync(keyFile)).toString('base64');
fs.writeFileSync(vsix + '.sig', sig);
console.log(`Signed ${path.basename(vsix)}`);

// Share it from this computer (VS Code's storage folder for LAN Chess).
const appData = process.env.APPDATA || path.join(os.homedir(), '.config');
const dir = path.join(appData, 'Code', 'User', 'globalStorage', 'turbosoft.vscode-chess', 'update');
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(vsix, path.join(dir, 'update.vsix'));
fs.writeFileSync(path.join(dir, 'update.json'), JSON.stringify({ version: pkg.version, sig }));
console.log(`Ready to share from this computer: ${dir}`);
