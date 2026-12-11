const { spawnSync } = require('node:child_process');

const repoCheck = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
if (repoCheck.status !== 0) {
  console.log('Skipping Git hook setup because this is not a Git working tree.');
  process.exit(0);
}

const setup = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
if (setup.error) {
  console.error(`Could not configure Git hooks: ${setup.error.message}`);
  process.exitCode = 1;
} else if (setup.status !== 0) {
  process.exitCode = setup.status ?? 1;
} else {
  console.log('Configured Git hooks from .githooks.');
}
