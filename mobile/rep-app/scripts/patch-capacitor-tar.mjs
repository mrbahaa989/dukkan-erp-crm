import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(projectDir, 'node_modules/@capacitor/cli/dist/util/template.js');
const source = fs.readFileSync(templatePath, 'utf8');
const legacyCall = 'await tar_1.default.extract({ file: src, cwd: dir });';
const compatibleCall = 'await (tar_1.default || require("tar")).extract({ file: src, cwd: dir });';

if (source.includes(compatibleCall)) process.exit(0);
if (!source.includes(legacyCall)) {
  throw new Error('Unsupported @capacitor/cli template extractor; review its tar import before patching.');
}

fs.writeFileSync(templatePath, source.replace(legacyCall, compatibleCall));
