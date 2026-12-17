// Build the portable, single-file PowerShell installer. Uses only Node built-ins.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name.replace(/\\/g, '/'));
    const raw = Buffer.from(data);
    const body = zlib.deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    locals.push(local, n, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += local.length + n.length + body.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}
function walk(dir, prefix, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = path.posix.join(prefix, ent.name);
    if (ent.isDirectory()) walk(full, rel, out);
    else if (ent.isFile() && !ent.name.endsWith('.map')) out.push([rel, fs.readFileSync(full)]);
  }
}

/** requireVsix: the real build (npm run package:cli) needs the .vsix of the same version; tests do not. */
function build({ requireVsix = false } = {}) {
  const pkg = require(path.join(root, 'package.json'));
  // build/: the in-between files (the .vsix, the .ps1). dist/: only the one file to send.
  const build = path.join(root, 'build');
  const dist = path.join(root, 'dist');
  fs.mkdirSync(build, { recursive: true });
  // Only this version's files stay in build/.
  for (const f of fs.readdirSync(build)) if (!f.includes(`-${pkg.version}.`)) fs.rmSync(path.join(build, f), { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const files = [];
  walk(path.join(root, 'out'), 'out', files);
  walk(path.join(root, 'media'), 'media', files);
  files.push(['package.json', fs.readFileSync(path.join(root, 'package.json'))]);
  // The VS Code extension of the same version: the setup installs it when VS Code is there.
  const vsix = path.join(build, `vscode-chess-${pkg.version}.vsix`);
  if (fs.existsSync(vsix)) files.push(['extension.vsix', fs.readFileSync(vsix)]);
  else if (requireVsix) throw new Error(`Run "npm run package" first: ${path.relative(root, vsix)} is missing.`);
  const payload = zip(files);
  const hash = crypto.createHash('sha256').update(payload).digest('hex');
  const template = fs.readFileSync(path.join(__dirname, 'setup-template.ps1'), 'ascii');
  const script = template.replace('@@VERSION@@', pkg.version).replace('@@SHA256@@', hash).replace('@@PAYLOAD@@', payload.toString('base64'));
  const output = path.join(build, `lanhub-setup-${pkg.version}.ps1`);
  fs.writeFileSync(output, Buffer.from(script.replace(/\r?\n/g, '\r\n'), 'ascii'));
  console.log(`Built ${path.relative(root, output)} (${Math.ceil(fs.statSync(output).size / 1024)} KB, ${files.length} files)`);

  // The same setup as ONE file to double-click: a .cmd that runs the PowerShell part written below it.
  // (No "ExecutionPolicy" step for the person, and the window stays open at the end to read.)
  const marker = '##LANCHESS_PS_START##';
  const header = [
    '@echo off',
    `title LanHub setup ${pkg.version}`,
    'setlocal',
    'set "LANCHESS_SETUP=%~f0"',
    // The marker is split in two here, so this line itself is not found as the start.
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:LANCHESS_SETUP); $i=$t.IndexOf('##LANCHESS_' + 'PS_START##'); & ([ScriptBlock]::Create($t.Substring($i))) %*"`,
    'set "rc=%errorlevel%"',
    'echo.',
    'pause',
    'exit /b %rc%',
    marker,
    '',
  ].join('\r\n');
  // Older builds are taken away, so dist/ holds just this one file.
  for (const f of fs.readdirSync(dist)) fs.rmSync(path.join(dist, f), { recursive: true, force: true });
  const oneClick = path.join(dist, `LanHub-Setup-${pkg.version}.cmd`);
  fs.writeFileSync(oneClick, Buffer.from(header + script.replace(/\r?\n/g, '\r\n'), 'ascii'));
  console.log(`Built ${path.relative(root, oneClick)} (one file: double-click to install)`);
  return output;
}

if (require.main === module) build({ requireVsix: true });
module.exports = { crc32, zip, build };
