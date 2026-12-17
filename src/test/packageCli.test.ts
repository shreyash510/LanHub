import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as zlib from 'zlib';
import { hasPathEntry, appendPathEntry } from '../userPath';

const packer = require('../../scripts/package-cli.js') as {
  build: () => string;
  zip: (files: [string, Buffer | string][]) => Buffer;
  crc32: (bytes: Buffer) => number;
};

function unpack(zip: Buffer) {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (zip.readUInt32LE(at) === 0x04034b50) {
    const method = zip.readUInt16LE(at + 8);
    const compressed = zip.readUInt32LE(at + 18);
    const size = zip.readUInt32LE(at + 22);
    const nameSize = zip.readUInt16LE(at + 26);
    const extraSize = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 30, at + 30 + nameSize);
    const bodyAt = at + 30 + nameSize + extraSize;
    const body = zip.subarray(bodyAt, bodyAt + compressed);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(data.length, size);
    assert.equal(packer.crc32(data), zip.readUInt32LE(at + 14));
    files.set(name, data);
    at = bodyAt + compressed;
  }
  return files;
}

test('standalone payload builds as ASCII CRLF with a checked, round-trippable app archive', () => {
  const file = packer.build();
  const script = fs.readFileSync(file);
  assert.ok(script.every((byte) => byte < 128), 'PowerShell 5.1 script is ASCII');
  assert.doesNotMatch(script.toString('ascii'), /(?<!\r)\n/, 'all line endings are CRLF');
  const text = script.toString('ascii');
  const expected = /\$ExpectedHash = '([a-f0-9]{64})'/.exec(text)?.[1];
  const payload = /\$Payload = '([A-Za-z0-9+/=]+)'/.exec(text)?.[1];
  assert.ok(expected && payload);
  const archive = Buffer.from(payload!, 'base64');
  assert.equal(crypto.createHash('sha256').update(archive).digest('hex'), expected);
  const contents = unpack(archive);
  assert.ok(contents.has('out/cli.js'));
  assert.ok(contents.has('media/share/main.js'));
  assert.ok(contents.has('package.json'));
  assert.ok([...contents.keys()].every((name) => !name.endsWith('.map') && !name.includes('node_modules')));
  assert.equal(contents.get('package.json')?.toString('utf8'), fs.readFileSync('package.json', 'utf8'));
  // The VS Code extension of the same version goes in too (when it was built), for VS Code users.
  const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  const vsix = `build/vscode-chess-${version}.vsix`;
  if (fs.existsSync(vsix)) assert.deepEqual(contents.get('extension.vsix'), fs.readFileSync(vsix));
  const template = fs.readFileSync('scripts/setup-template.ps1', 'ascii');
  assert.match(template, /--install-extension/, 'the setup installs the extension in VS Code');
});

test('PATH entries compare without case or trailing separators and append once', () => {
  assert.equal(hasPathEntry('C:\\Tools\\;C:\\Users\\Test\\bin\\\\', 'c:\\users\\test\\BIN'), true);
  assert.equal(appendPathEntry('C:\\Tools\\', 'c:\\tools'), 'C:\\Tools\\');
  assert.equal(appendPathEntry('C:\\Tools', 'C:\\Users\\Test\\bin'), 'C:\\Tools;C:\\Users\\Test\\bin');
  const template = fs.readFileSync('scripts/setup-template.ps1', 'ascii');
  assert.match(template, /DoNotExpandEnvironmentNames/);
  assert.match(template, /RegistryValueKind\]::ExpandString/);
  assert.match(template, /SendMessageTimeout/);
});
