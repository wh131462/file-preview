import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { resolveFromRoot } from '../helpers/core.mjs';

const packagePaths = [
  'packages/file-preview-core/package.json',
  'packages/react-file-preview/package.json',
  'packages/vue-file-preview/package.json',
  'packages/angular-file-preview/package.json',
];

async function readPackage(packagePath) {
  return JSON.parse(await readFile(resolveFromRoot(packagePath), 'utf8'));
}

test('publishable dependencies do not use the workspace protocol', async () => {
  for (const packagePath of packagePaths) {
    const pkg = await readPackage(packagePath);
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [name, version] of Object.entries(pkg[field] ?? {})) {
        assert.ok(
          !String(version).startsWith('workspace:'),
          `${packagePath} ${field}.${name}=${version}`,
        );
      }
    }
  }
});

test('package entry fields point to files included in the published lib directory', async () => {
  for (const packagePath of packagePaths) {
    const pkg = await readPackage(packagePath);
    assert.ok(pkg.files?.includes('lib'), `${packagePath} must publish lib`);

    for (const [field, target] of Object.entries({
      main: pkg.main,
      module: pkg.module,
      types: pkg.types,
    })) {
      if (!target) continue;
      assert.match(target, /^\.\/lib\//, `${packagePath} ${field}=${target}`);
    }
  }
});

test('react-file-preview supports React 18 and React 19 in peerDependencies and React deps', async () => {
  const reactPkg = await readPackage('packages/react-file-preview/package.json');
  assert.match(reactPkg.peerDependencies?.react ?? '', /\^18\.0\.0/);
  assert.match(reactPkg.peerDependencies?.react ?? '', /\^19\.0\.0(?!-)/);
  assert.match(reactPkg.peerDependencies?.['react-dom'] ?? '', /\^18\.0\.0/);
  assert.match(reactPkg.peerDependencies?.['react-dom'] ?? '', /\^19\.0\.0(?!-)/);

  for (const depName of ['framer-motion', 'lucide-react', 'react-markdown']) {
    const depPkg = await readPackage(`packages/react-file-preview/node_modules/${depName}/package.json`);
    const reactPeer = depPkg.peerDependencies?.react ?? '';
    assert.ok(
      />=\s*18/.test(reactPeer) || /\^19\.0\.0(?!-)/.test(reactPeer),
      `${depName} peerDependencies.react (${reactPeer}) must accept React 19`,
    );
  }
});

test('framework CSS shares core base styles without leaked placeholders', async () => {
  const baseCss = await readFile(
    resolveFromRoot('packages/file-preview-core/src/styles/base.css'),
    'utf8',
  );
  assert.ok(baseCss.includes('.fp-root'), 'base.css must use .fp-root placeholder');
  assert.ok(!baseCss.includes('.vfp-root') && !baseCss.includes('.afp-root'), 'base.css must not hardcode framework roots');

  const specs = [
    {
      name: 'react-file-preview',
      rootClass: '.rfp-root',
      mustContainBuilt: '.rfp-shiki-wrapper',
    },
    {
      name: 'vue-file-preview',
      rootClass: '.vfp-root',
      mustContainBuilt: '.vfp-fade-enter-active',
    },
    {
      name: 'angular-file-preview',
      rootClass: '.afp-root',
      mustContainBuilt: 'rgb(241 7 18)',
    },
  ];

  for (const spec of specs) {
    const srcCss = await readFile(resolveFromRoot(`packages/${spec.name}/src/index.css`), 'utf8');
    assert.ok(srcCss.includes('@fp-include'), `${spec.name}/src/index.css must include shared base styles`);

    const builtPath = resolveFromRoot(`packages/${spec.name}/lib/index.css`);
    if (existsSync(builtPath)) {
      const builtCss = await readFile(builtPath, 'utf8');
      assert.ok(builtCss.includes(spec.rootClass), `${spec.name}/lib/index.css missing ${spec.rootClass}`);
      assert.ok(builtCss.includes(spec.mustContainBuilt), `${spec.name}/lib/index.css missing ${spec.mustContainBuilt}`);
      assert.ok(!builtCss.includes('@fp-include'), `${spec.name}/lib/index.css leaked @fp-include`);
      assert.ok(!/\.fp-root\b/.test(builtCss), `${spec.name}/lib/index.css leaked unprefixed .fp-root`);
      assert.ok(builtCss.includes('--fp-fg-primary'), `${spec.name}/lib/index.css must preserve --fp-* variables`);
    }
  }
});
