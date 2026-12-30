// Runs after `react-scripts build`: makes the black hole page the home page.
// The React page stays at /classic, for browsers that cannot run WebGL 2.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const from = path.join(root, 'prototypes', 'blackhole');
const build = path.join(root, 'build');

fs.renameSync(path.join(build, 'index.html'), path.join(build, 'classic.html'));
for (const f of fs.readdirSync(from)) {
  if (/\.(html|js)$/.test(f)) fs.copyFileSync(path.join(from, f), path.join(build, f));
}
console.log('Home page: black hole. React page: /classic');
