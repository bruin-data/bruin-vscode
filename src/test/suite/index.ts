import path = require("path");
import MochaModule = require("mocha");
import { glob } from "glob";

// mocha 12 is ESM-only, so require() returns its namespace rather than the class
const Mocha: typeof MochaModule = (MochaModule as any).default ?? MochaModule;

export function run(): Promise<void> {
  const mocha = new Mocha({
    ui: "tdd",
    color: true,
    timeout: 20000,
  });

  // Optional: run only matching suites/tests, e.g. MOCHA_GREP="Custom MCP config".
  if (process.env.MOCHA_GREP) {
    mocha.grep(process.env.MOCHA_GREP);
  }

  // __dirname points to out/test/suite at runtime; go up one to out/test
  const testsRoot = path.resolve(__dirname, "..");

  return new Promise((resolve, reject) => {
    glob("**/*.test.js", { cwd: testsRoot })
      .then((files) => {
        try {
          for (const file of files) {
            mocha.addFile(path.resolve(testsRoot, file));
          }
          mocha.run((failures) => {
            if (failures > 0) {
              reject(new Error(`${failures} tests failed`));
            } else {
              resolve();
            }
          });
        } catch (error) {
          reject(error);
        }
      })
      .catch((err) => reject(err));
  });
}
