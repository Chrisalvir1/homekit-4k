/** Keep Camera.UI CLI's TypeScript 5 API private to ts-import.
 * This is a real dependency, not a relaxation of its supported peer range.
 * The project uses the TS 6 compatibility API for ESLint/HAP and TS 7 for tsc.
 */
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'ts-import' && pkg.version === '5.0.0-beta.1') {
        pkg.dependencies = { ...pkg.dependencies, typescript: '5.9.3' };
        delete pkg.peerDependencies?.typescript;
      }
      return pkg;
    },
  },
};
