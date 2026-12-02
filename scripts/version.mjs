import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const docsAnchor = 'docs/DEPLOYMENT.md#releasing';
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const targets = [
  {
    file: 'Dockerfile',
    pattern: /^ARG APP_VERSION=(\S+)$/dm,
  },
  {
    file: 'src/config.ts',
    pattern: /(\n\s*'APP_VERSION',\s*\n\s*')([^']+)(')/d,
    group: 2,
  },
  {
    file: '.env.example',
    pattern: /^APP_VERSION=(.+)$/dm,
  },
  {
    file: 'docs/DEPLOYMENT.md',
    pattern: /--build-arg APP_VERSION=(\S+)/d,
  },
];

function readJson(file) {
  return readFile(path.join(root, file), 'utf8').then((text) => JSON.parse(text));
}

function findVersion(text, target) {
  const match = target.pattern.exec(text);
  if (match === null) {
    throw new Error(`${target.file}: could not find the APP_VERSION reference.`);
  }
  const group = target.group ?? 1;
  const indices = match.indices?.[group];
  if (indices === undefined) {
    throw new Error(`${target.file}: could not locate the version value.`);
  }
  return { value: match[group], start: indices[0], end: indices[1] };
}

function replaceVersion(text, found, version) {
  return text.slice(0, found.start) + version + text.slice(found.end);
}

async function readPackageVersion() {
  const pkg = await readJson('package.json');
  if (typeof pkg.version !== 'string' || !versionPattern.test(pkg.version)) {
    throw new Error(`package.json: invalid version "${pkg.version}".`);
  }
  return pkg.version;
}

function printNextSteps(version) {
  const date = new Date().toISOString().slice(0, 10);

  console.log(`Next steps:
  1. Update CHANGELOG.md: replace "## [Unreleased]" with "## [${version}] - ${date}"
     and add a new empty "## [Unreleased]" section.
  2. Review the changes: git diff
  3. Commit:             chore(release): ${version}
  4. Tag and push:       git tag v${version} && git push origin v${version}
  5. The pushed tag publishes the image via .github/workflows/release.yml

Docs: ${docsAnchor}`);
}

async function check() {
  const version = await readPackageVersion();
  const problems = [];

  for (const target of targets) {
    const text = await readFile(path.join(root, target.file), 'utf8');
    const found = findVersion(text, target);
    if (found.value !== version) {
      problems.push(`${target.file}: expected ${version}, found ${found.value}`);
    }
  }

  const lock = await readJson('package-lock.json');
  if (lock.version !== version) {
    problems.push(`package-lock.json: expected ${version}, found ${lock.version}`);
  }
  const lockRootVersion = lock.packages?.['']?.version;
  if (lockRootVersion !== version) {
    problems.push(
      `package-lock.json (packages[""]): expected ${version}, found ${lockRootVersion}`,
    );
  }

  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`✗ ${problem}`);
    }
    console.error('Run "npm run version:sync" to update the references.');
    process.exitCode = 1;
    return;
  }

  console.log(`✓ Version ${version} is consistent across ${targets.length + 2} references.`);
}

async function sync() {
  const version = await readPackageVersion();
  let changed = 0;

  for (const target of targets) {
    const filePath = path.join(root, target.file);
    const text = await readFile(filePath, 'utf8');
    const found = findVersion(text, target);
    if (found.value === version) {
      continue;
    }
    await writeFile(filePath, replaceVersion(text, found, version));
    console.log(`Updated ${target.file}: ${found.value} -> ${version}`);
    changed += 1;
  }

  const lockPath = path.join(root, 'package-lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  let lockChanged = false;
  if (lock.version !== version) {
    lock.version = version;
    lockChanged = true;
  }
  if (lock.packages?.[''] !== undefined && lock.packages[''].version !== version) {
    lock.packages[''].version = version;
    lockChanged = true;
  }
  if (lockChanged) {
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    console.log(`Updated package-lock.json: -> ${version}`);
    changed += 1;
  }

  console.log('');
  console.log(
    changed === 0
      ? `Version ${version} is already consistent.`
      : `Version synchronized to ${version}.`,
  );
  console.log('');
  printNextSteps(version);
}

async function help() {
  const version = await readPackageVersion();
  console.log(`OpsProbe release procedure
Current version: ${version}

1. Bump the version:  npm run bump:minor   (or bump:patch / bump:major)
2. Update CHANGELOG.md: replace "## [Unreleased]" with "## [<next-version>] - <date>"
                        and add a new empty "## [Unreleased]" section.
3. Review the changes: git diff
4. Commit:             chore(release): <next-version>
5. Tag and push:       git tag v<next-version> && git push origin v<next-version>
6. The pushed tag publishes the image via .github/workflows/release.yml

Docs: ${docsAnchor}`);
}

async function main() {
  const command = process.argv[2] ?? 'help';
  switch (command) {
    case 'check':
      await check();
      break;
    case 'sync':
      await sync();
      break;
    case 'help':
    case '--help':
    case '-h':
      await help();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      console.error('Usage: node scripts/version.mjs <check|sync|help>');
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
