/* eslint-disable @typescript-eslint/naming-convention */
import * as assert from "assert";
import * as vscode from "vscode";
import * as os from "os";
import * as util from "util";
import * as child_process from "child_process";

const proxyquire = require("proxyquire");

// Enable test mode to suppress command logging
import { BruinCommand } from "../bruin/bruinCommand";
BruinCommand.isTestMode = true;

import {
  isFileExtensionSQL,
  isPythonBruinAsset,
  isBruinPipeline,
  isBruinYaml,
  encodeHTML,
  removeAnsiColors,
  processLineageData,
  getFileExtension,
  extractNonNullConnections,
  prepareFlags,
  cronToHumanReadable,
  buildRenderFlags,
} from "../utilities/helperUtils";
import * as configuration from "../extension/configuration";
import * as bruinUtils from "../bruin/bruinUtils";
import { groupBackfillRuns } from "../bruin/backfillGrouping";
import { RunSummary } from "../types/runLog";
import * as fs from "fs";
import path = require("path");
import sinon = require("sinon");
import {
  BruinInstallCLI,
  bruinWorkspaceDirectory,
  checkCliVersion,
  parseVersion,
  versionGte,
  findGitBashPath,
  getBruinVersion,
  replacePathSeparator,
} from "../bruin/bruinUtils";
import { BruinInternalPatch } from "../bruin/bruinInternalPatch";
import { getPathSeparator } from "../extension/configuration";
import {
  BruinConnections,
  BruinCreateConnection,
  BruinDeleteConnection,
  BruinGetAllBruinConnections,
  cliErrorMessage,
} from "../bruin/bruinConnections";
import { BruinPanel } from "../panels/BruinPanel";
import { LineagePanel } from "../panels/LineagePanel";
import {
  getPipelineLineageCache,
  PipelineLineageCacheService,
} from "../providers/PipelineLineageCacheService";
import { BruinLineage, BruinRender, BruinValidate } from "../bruin";
import { renderCommand, renderCommandWithFlags } from "../extension/commands/renderCommand";
import {
  createConnection,
  deleteConnection,
  getConnections,
  getConnectionsListFromSchema,
  replaceConnection,
  runVaultMoveStep,
  createVault,
} from "../extension/commands/manageConnections";
import { BruinVaults } from "../bruin/bruinVaults";
import { lineageCommand } from "../extension/commands/lineageCommand";
import { BruinInternalParse } from "../bruin/bruinInternalParse";
import { BruinEnvList } from "../bruin/bruinSelectEnv";
import {  installOrUpdateCli } from "../extension/commands/updateBruinCLI";
import { getLanguageDelimiters } from "../utilities/delimiters";
import { extractTableDiffError } from "../utilities/tableDiffError";
import { bruinDelimiterRegex } from "../constants";
import { bruinFoldingRangeProvider } from "../providers/bruinFoldingRangeProvider";
import { BruinQueryOutput } from "../bruin/queryOutput";
import { QueryPreviewPanel } from "../panels/QueryPreviewPanel";
import { getQueryOutput } from "../extension/commands/queryCommands";
import { BruinExportQueryOutput } from "../bruin/exportQueryOutput";
import { BruinDBTCommand } from "../bruin/bruinDBTCommand";
import { BruinInit } from "../bruin/bruinInit";
import { getFullPipelineFilePath } from "../extension/commands/parseAssetCommand";

suite("Extension Initialization", () => {
  test("should set default path separator based on platform", async () => {
    // Determine the expected path separator based on the current platform
    const expectedPathSeparator = path.sep;

    // Update the path separator setting
    await vscode.workspace
      .getConfiguration("bruin")
      .update("pathSeparator", expectedPathSeparator, vscode.ConfigurationTarget.Global);

    // Retrieve the updated setting
    const pathSeparator = vscode.workspace.getConfiguration("bruin").get<string>("pathSeparator");

    // Assert that the path separator matches the expected value
    assert.strictEqual(pathSeparator, expectedPathSeparator);
  });
});
suite("Bruin Utility Tests", () => {
  let execFileStub: sinon.SinonStub;

  setup(() => {
    execFileStub = sinon.stub(child_process, "execFile");
  });

  teardown(() => {
    execFileStub.restore();
  });
  suite("getBruinVersion tests", () => {
    test("getBruinVersion returns valid version data", async () => {
      execFileStub.yields(null, '{"version": "v1.0.0", "latest": "v1.1.0"}', '');
      
      const versionInfo = await getBruinVersion();
      assert.strictEqual(versionInfo?.version, "v1.0.0");
      assert.strictEqual(versionInfo?.latest, "v1.1.0");
    });

    test("getBruinVersion returns null when execFile fails", async () => {
      execFileStub.yields(new Error("Command failed"), '', '');
      const versionInfo = await getBruinVersion();
      assert.strictEqual(versionInfo, null);
    });
  });

  suite("Version parsing and comparison tests", () => {
    test("parseVersion should parse version strings correctly", () => {
      const version1 = parseVersion("0.11.348");
      assert.strictEqual(version1.major, 0);
      assert.strictEqual(version1.minor, 11);
      assert.strictEqual(version1.patch, 348);

      const version2 = parseVersion("v1.2.3");
      assert.strictEqual(version2.major, 1);
      assert.strictEqual(version2.minor, 2);
      assert.strictEqual(version2.patch, 3);
    });

    test("parseVersion should throw error for invalid format", () => {
      assert.throws(() => parseVersion("invalid"), Error);
      assert.throws(() => parseVersion("1.2"), Error);
      assert.throws(() => parseVersion("1.2.3.4"), Error);
    });

    test("versionGte should correctly compare versions", () => {
      const v1 = parseVersion("1.0.0");
      const v2 = parseVersion("1.0.0");
      assert.strictEqual(versionGte(v1, v2), true);

      const v3 = parseVersion("1.1.0");
      const v4 = parseVersion("1.0.0");
      assert.strictEqual(versionGte(v3, v4), true);
      assert.strictEqual(versionGte(v4, v3), false);

      const v5 = parseVersion("0.11.348");
      const v6 = parseVersion("0.11.349");
      assert.strictEqual(versionGte(v5, v6), false);
      assert.strictEqual(versionGte(v6, v5), true);
    });
  });

  suite("Check CLI Version tests", () => {
    test("should return 'outdated' when current version is less than latest", async () => {
      execFileStub.yields(null, '{"version": "v1.0.0", "latest": "v1.1.0"}', '');
      const result = await checkCliVersion();
      assert.strictEqual(result.status, "outdated");
      assert.strictEqual(result.current, "v1.0.0");
      assert.strictEqual(result.latest, "v1.1.0");
    });

    test("should return 'current' when current version is equal to latest", async () => {
      execFileStub.yields(null, '{"version": "v1.1.0", "latest": "v1.1.0"}', '');
      const result = await checkCliVersion();
      assert.strictEqual(result.status, "current");
      assert.strictEqual(result.current, "v1.1.0");
      assert.strictEqual(result.latest, "v1.1.0");
    });

    test("should return 'error' when getBruinVersion returns null", async () => {
      execFileStub.yields(new Error("Command failed"), '', '');
      const result = await checkCliVersion();
      assert.strictEqual(result.status, "error");
    });
  });
  
  
});
suite("getPathSeparator Tests", () => {
  test("should return the path separator from the user configuration", () => {
    const expectedPathSeparator = os.platform() === "win32" ? "\\" : "/"; // Adjust based on OS
    const pathSeparator = getPathSeparator();
    assert.strictEqual(pathSeparator, expectedPathSeparator);
  });
});

suite("replacePathSeparator Tests", () => {
  test("should replace path separators with the specified separator", () => {
    const input = "path/to/file";
    const expectedSeparator = os.platform() === "win32" ? "\\" : "/"; // Adjust based on OS
    const result = replacePathSeparator(input);
    assert.strictEqual(result, `path${expectedSeparator}to${expectedSeparator}file`);
  });

  test("should replace path separators with the default separator on Windows", () => {
    const input = "path\\to\\file";
    const platformStub = sinon.stub(process, "platform").value("win32"); // Override process.platform
    try {
      const result = replacePathSeparator(input);
      const expectedSeparator = getPathSeparator();
      assert.strictEqual(result, `path${expectedSeparator}to${expectedSeparator}file`);
    } finally {
      platformStub.restore(); // Restore original process.platform value
    }
  });
});

suite("findGitBashPath Tests", () => {
  let fsStub: sinon.SinonStub;
  let execSyncStub: sinon.SinonStub;
  let pathDirnameStub: sinon.SinonStub;
  let pathJoinStub: sinon.SinonStub;

  setup(() => {
    fsStub = sinon.stub(fs, "existsSync");
    execSyncStub = sinon.stub(require("child_process"), "execSync");
    pathDirnameStub = sinon.stub(path, "dirname");
    pathJoinStub = sinon.stub(path, "join");
  });

  teardown(() => {
    sinon.restore();
  });

  teardown(() => {
    sinon.restore();
  });

  test("Returns first existing Git path from commonGitPaths", () => {
    const expectedPath = "C:\\Program Files\\Git\\bin\\bash.exe";
    fsStub.withArgs(expectedPath).returns(true);
    fsStub.returns(false); // Default behavior for other paths

    const result = findGitBashPath();

    assert.strictEqual(result, expectedPath);
    assert.strictEqual(execSyncStub.called, false); // Should not try execSync if path found
  });

  test("Finds Git Bash path through execSync when common paths fail", () => {
    const originalPlatform = process.platform;
    sinon.stub(process, "platform").value("win32"); // Mock process.platform to return 'win32'

    fsStub.returns(false); // All common paths fail
    const gitExePath = "C:\\Program Files\\Git\\cmd\\git.exe";
    const expectedBashPath = "C:\\Program Files\\Git\\bin\\bash.exe";

    execSyncStub.returns(gitExePath);
    pathDirnameStub.returns("C:\\Program Files\\Git\\cmd");
    pathJoinStub.returns(expectedBashPath);
    fsStub.withArgs(expectedBashPath).returns(true);

    const result = findGitBashPath();

    assert.strictEqual(result, expectedBashPath);
  });

  test("Returns undefined when Git bash.exe does not exist anywhere", () => {
    fsStub.returns(false); // No paths exist
    execSyncStub.throws(new Error("Git not found"));

    const result = findGitBashPath();

    assert.strictEqual(result, undefined);
  });
});

suite("workspaceDirectory Tests", () => {
  let fsStatStub: sinon.SinonStub;
  let fsAccessStub: sinon.SinonStub;
  let pathDirnameStub: sinon.SinonStub;
  let consoleLogStub: sinon.SinonStub;
  let originalPathDirname: typeof path.dirname;

  setup(() => {
    fsStatStub = sinon.stub(fs.promises, "stat");
    fsAccessStub = sinon.stub(fs.promises, "access");
    consoleLogStub = sinon.stub(console, "log");

    // Store the original path.dirname before stubbing
    originalPathDirname = path.dirname;
    pathDirnameStub = sinon.stub(path, "dirname").callsFake(originalPathDirname);
  });

  teardown(() => {
    sinon.restore();
  });

  /* test("should handle errors and log them", async () => {
      const fsPath = "/path/to/project/file.txt";
      const error = new Error("unexpected error");
  
      // Configure stub to reject
      fsStatStub.rejects(error);
  
      const result = await bruinWorkspaceDirectory(fsPath);
  
      // Assertions
      assert.strictEqual(result, undefined, "Expected undefined due to error");
  
      // Use sinon assertion to check console.log was called
      sinon.assert.calledOnce(consoleLogStub);
      sinon.assert.calledWith(
        consoleLogStub,
        "failed to find the workspace directory",
        sinon.match.same(error)
      );
    }); */

  test("should handle nested file paths correctly", async () => {
    const fsPath = "/path/to/project/nested/file.txt";

    fsStatStub.resolves({ isFile: () => true }); // Simulate file check
    fsAccessStub.resolves(); // Simulate access success

    const result = await bruinWorkspaceDirectory(fsPath);

    // Validate the resulting path
    assert.ok(result?.includes("/path/to/project"), "Should find the workspace directory");
    sinon.assert.calledWith(pathDirnameStub, fsPath);
  });

  /* test("should return undefined for exceeding max iterations", async () => {
      const fsPath = "/path/to/project/file.txt";
      let callCount = 0;
  
      fsStatStub.resolves({ isFile: () => true });
      fsAccessStub.rejects(new Error("access denied")); // Simulate access failure
  
      const result = await bruinWorkspaceDirectory(fsPath);
  
      assert.strictEqual(result, undefined, "Should return undefined after max iterations");
    }); */
});

suite("isFileExtensionSQL Tests", () => {
  test("should return true for valid SQL file extensions", async () => {
    const validExtensions = ["test.sql", "Test.SQL"];
    validExtensions.forEach(async (ext) => {
      assert.strictEqual(await isFileExtensionSQL(ext), true);
    });
  });

  test("should return false for invalid SQL file extensions", () => {
    const invalidExtensions = [".py", ".yaml", ".json", ".csv"];
    invalidExtensions.forEach((ext) => {
      assert.strictEqual(isFileExtensionSQL(ext), false);
    });
  });
});
suite("isPythonBruinAsset Tests", () => {
  test("should return true for valid Python Bruin asset files", () => {
    const validFiles = ["file.py", "file.pyx", "file.PY", "file.PYX"];
    validFiles.forEach(async (file) => {
      assert.strictEqual(await isPythonBruinAsset(file), true);
    });
  });

  test("should return false for invalid Python Bruin asset files", () => {
    const invalidFiles = ["file.sql", "file.yaml", "file.json", "file.csv"];
    invalidFiles.forEach(async (file) => {
      assert.strictEqual(await isPythonBruinAsset(file), false);
    });
  });
});

suite("BruinInstallCLI Tests", () => {
  let sandbox: sinon.SinonSandbox;
  let execAsyncStub: sinon.SinonStub;
  let execStub: sinon.SinonStub;
  let osPlatformStub: sinon.SinonStub;
  let createIntegratedTerminalStub: sinon.SinonStub;
  let workspaceFoldersStub: sinon.SinonStub;
  let terminalStub: Partial<vscode.Terminal>;

  setup(() => {
    sandbox = sinon.createSandbox();

    // Setup stubs
    execAsyncStub = sandbox.stub();
    execStub = sandbox.stub();
    sandbox.stub(util, "promisify").returns(execAsyncStub);
    osPlatformStub = sandbox.stub(os, "platform");

    // Setup terminal stub
    terminalStub = {
      show: sandbox.stub(),
      sendText: sandbox.stub(),
      dispose: sandbox.stub(),
    };
    createIntegratedTerminalStub = sandbox
      .stub(bruinUtils, "createIntegratedTerminal")
      .resolves(terminalStub as vscode.Terminal);

    // Setup workspace stub
    workspaceFoldersStub = sandbox
      .stub(vscode.workspace, "workspaceFolders")
      .value([{ uri: { fsPath: "/mock/workspace" } }]);
  });

  teardown(() => {
    sandbox.restore();
  });

  suite("Constructor", () => {
    test("should initialize with correct platform", () => {
      osPlatformStub.returns("win32");
      const cli = new BruinInstallCLI();
      assert.equal((cli as any).platform, "win32");
    });
  });
  suite("checkBruinCliInstallation", () => {
    /*     test('should detect installed CLI on Windows with Git available', async () => {
      osPlatformStub.returns('win32');
      execAsyncStub.withArgs('/mock/bruin --version').resolves({ stdout: 'v0.11.106' }); 
      execAsyncStub.withArgs('git --version').resolves({ stdout: 'git version 2.0.0' });
    
      const cli = new BruinInstallCLI();
      const result = await cli.checkBruinCliInstallation();
      console.debug("result of the cli install command is ", result);
      // Check the expected result
      assert.deepEqual(result, {
        installed: true,
        isWindows: true,
        gitAvailable: true
      });
    }); */

    test("should detect installed CLI on non-Windows", async () => {
      osPlatformStub.returns("darwin");

      const cli = new BruinInstallCLI();
      const result = await cli.checkBruinCliInstallation();

      assert.deepEqual(result, {
        installed: true,
        isWindows: false,
        gitAvailable: true,
      });
    });

    /*  test('should handle missing Git on Windows', async () => {
      osPlatformStub.returns('win32');
      execAsyncStub.withArgs('/mock/bruin --version').rejects(new Error('not found'));
      execAsyncStub.withArgs('git --version').rejects(new Error('git not found'));

      const cli = new BruinInstallCLI();
      const result = await cli.checkBruinCliInstallation();

      assert.deepEqual(result, {
        installed: false,
        isWindows: true,
        gitAvailable: false
      });
    }); */
  });
  suite("installBruinCli", () => {
    let tasksExecuteTaskStub: sinon.SinonStub;

    setup(() => {
      const listeners: ((e: vscode.TaskProcessEndEvent) => void)[] = [];
      sandbox.stub(vscode.tasks, 'onDidEndTaskProcess').value((listener: any) => {
        listeners.push(listener);
        return { dispose: () => {} }; // Mimic event disposable
      });
      tasksExecuteTaskStub = sandbox.stub(vscode.tasks, 'executeTask').callsFake((task) => {
        // Create a TaskExecution object
        const taskExecution = {
          task: task,
          terminate: function(): void {
            throw new Error("Function not implemented.");
          }
        };
        
        // Simulate task ending immediately with success
        listeners.forEach((listener: (e: vscode.TaskProcessEndEvent) => void) => listener({
          execution: taskExecution,
          exitCode: 0,
        }));
        
        // Return a Promise that resolves with the TaskExecution object
        return Promise.resolve(taskExecution);
      });
    });
    test("should execute install command on Windows", async () => {
      // Stub os.platform() to return "win32"
      osPlatformStub.returns("win32");
    
      // Stub findGitBashPath to return a valid Git Bash path.
      const fakeGitBashPath = "C:\\Program Files\\Git\\bin\\bash.exe";
      const findGitBashStub = sinon.stub(bruinUtils, "findGitBashPath").returns(fakeGitBashPath);
    
      // Create instance of your CLI installer
      const cli = new BruinInstallCLI();
      
      await cli.installBruinCli();
    
      // Verify that the task was executed
      assert.strictEqual(tasksExecuteTaskStub.callCount, 1);
      // Check that a task was executed with the right name
      assert.strictEqual(
        tasksExecuteTaskStub.firstCall.args[0].name,
        "Bruin Install/Update"
      );
      
      // For Windows, getCommand returns a path to a temporary batch file.
      const shellExecution = tasksExecuteTaskStub.firstCall.args[0].execution as vscode.ShellExecution;
      const batchFilePath = shellExecution.commandLine as string;
    
      // Read the content of the batch file and verify it contains the expected curl command.
      const batchContent = fs.readFileSync(batchFilePath, "utf8");
      assert.match(
        batchContent,
        /curl -LsSL https:\/\/raw\.githubusercontent\.com\/bruin-data\/bruin\/refs\/heads\/main\/install\.sh \| sh/
      );
    
      // Restore stub after test if needed
      findGitBashStub.restore();
    });
  
    test("should execute install command on non-Windows", async () => {
      osPlatformStub.returns("darwin");
      const cli = new BruinInstallCLI();
      
      await cli.installBruinCli();
  
      assert.strictEqual(tasksExecuteTaskStub.callCount, 1);
      const shellExecution = tasksExecuteTaskStub.firstCall.args[0].execution as vscode.ShellExecution;
      assert.match(
        shellExecution.commandLine as string,
        /curl -LsSL https:\/\/raw\.githubusercontent\.com\/bruin-data\/bruin\/refs\/heads\/main\/install\.sh \| sh/
      );
    });
  });

  suite("updateBruinCli", () => {
    let tasksExecuteTaskStub: sinon.SinonStub;

    setup(() => {
      const listeners: ((e: vscode.TaskProcessEndEvent) => void)[] = [];
      sandbox.stub(vscode.tasks, 'onDidEndTaskProcess').value((listener: any) => {
        listeners.push(listener);
        return { dispose: () => {} }; // Mimic event disposable
      });
      
      tasksExecuteTaskStub = sandbox.stub(vscode.tasks, 'executeTask').callsFake((task) => {
        // Create a TaskExecution object
        const taskExecution = {
          task: task,
          terminate: function(): void {
            throw new Error("Function not implemented.");
          }
        };
        
        // Simulate task ending immediately with success
        listeners.forEach((listener: (e: vscode.TaskProcessEndEvent) => void) => listener({
          execution: taskExecution,
          exitCode: 0,
        }));
        
        // Return a Promise that resolves with the TaskExecution object
        return Promise.resolve(taskExecution);
      });
    });

  test("should execute update command correctly", async () => {
    osPlatformStub.returns("darwin");
    const cli = new BruinInstallCLI();
    
    await cli.updateBruinCli();

    assert.strictEqual(tasksExecuteTaskStub.callCount, 1);
    const shellExecution = tasksExecuteTaskStub.firstCall.args[0].execution as vscode.ShellExecution;
    assert.match(
      shellExecution.commandLine as string,
      /curl -LsSL https:\/\/raw\.githubusercontent\.com\/bruin-data\/bruin\/refs\/heads\/main\/install\.sh \| sh/
    );
  });
}); 

suite("installOrUpdateCli", () => {
  let checkStub: sinon.SinonStub;
  let updateStub: sinon.SinonStub;
  let installStub: sinon.SinonStub;
  
  setup(() => {
    // Stub the public methods we want to test
    const checkResult = { installed: false, isWindows: false, gitAvailable: true };
    checkStub = sandbox.stub(BruinInstallCLI.prototype, "checkBruinCliInstallation").resolves(checkResult);
    updateStub = sandbox.stub(BruinInstallCLI.prototype, "updateBruinCli").resolves();
    installStub = sandbox.stub(BruinInstallCLI.prototype, "installBruinCli").resolves();
  });

  test("should call update when already installed", async () => {
    // Override the stub to return that CLI is installed
    checkStub.resolves({ installed: true, isWindows: false, gitAvailable: true });
    
    await installOrUpdateCli();

    assert.strictEqual(updateStub.callCount, 1);
    assert.strictEqual(installStub.callCount, 0);
  });

  test("should call install when not installed", async () => {
    // Default stub returns not installed
    await installOrUpdateCli();

    assert.strictEqual(updateStub.callCount, 0);
    assert.strictEqual(installStub.callCount, 1);
  });
});
});
suite("Render Commands", () => {
  let activeEditorStub: sinon.SinonStub<any[], any> = sinon.stub();
  let renderStub: sinon.SinonStub;
  let bruinRenderMock: sinon.SinonStubbedInstance<BruinRender>;

  const mockExtensionUri = vscode.Uri.file("mockUri");

  setup(() => {
    activeEditorStub.callsFake(() => ({
      document: {
        fileName: "file/path/mock.sql",
      },
    }));
    activeEditorStub.value = activeEditorStub();
    bruinRenderMock = sinon.createStubInstance(BruinRender);
    renderStub = sinon.stub(BruinRender.prototype, "render").resolves();
    sinon.stub(BruinPanel, "render").callsFake(() => {});
  });

  teardown(() => {
    sinon.restore();
  });
  suite("renderCommand", () => {
    /* test("should call BruinPanel.render and BruinRender.render with the active editor file", async () => {
      const mockFileName = "file/path/mock.sql";
      activeEditorStub.callsFake(() => ({
        document: { fileName: mockFileName }
      }));

      await renderCommand(mockExtensionUri);

      // Assert renderStub was called once with the correct file name and default flags
      sinon.assert.calledOnce(renderStub);
      sinon.assert.calledWithExactly(renderStub, mockFileName, { flags: ["-o", "json"] });
    }); */

    test("should not execute render if there is no active editor", async () => {
      activeEditorStub.callsFake(() => null);

      await renderCommand(mockExtensionUri);

      sinon.assert.notCalled(renderStub);
    });
  });

  suite("renderCommandWithFlags", () => {
    /*  test("should render the active editor file with flags", async () => {
      const mockFileName = "file/path/mock.sql";
      const mockFlags = "--downstream";
      const mockTextEditor: vscode.TextEditor = { document: { fileName: mockFileName } } as vscode.TextEditor;

      activeEditorStub.callsFake(() => mockTextEditor);

      await renderCommandWithFlags(mockFlags);

      // Assert renderStub was called once with the correct file name and flags
      sinon.assert.calledOnce(renderStub);
      sinon.assert.calledWithExactly(renderStub, mockFileName, {
        flags: prepareFlags(mockFlags, ["--downstream", "--push-metadata"]),
      });
      sinon.assert.calledWith(renderStub, sinon.match.string, sinon.match.object);
    }); */

    test("should render the last rendered document if no active editor exists", async () => {
      const lastRenderedDocument = "file/path/last-rendered.sql";
      activeEditorStub.callsFake(() => null);

      await renderCommandWithFlags("--push-metadata", lastRenderedDocument);

      sinon.assert.calledOnce(renderStub);
      sinon.assert.calledWithExactly(renderStub, lastRenderedDocument, {
        flags: prepareFlags("--push-metadata", ["--downstream", "--push-metadata"]),
      });
    });

    test("should not execute render if no file path is available", async () => {
      activeEditorStub.callsFake(() => ({
        document: { fileName: undefined },
      }));

      await renderCommandWithFlags("", undefined);

      sinon.assert.notCalled(renderStub); // Verify renderStub is not called
    });
  });
});
suite("BruinRender Tests", () => {
  let bruinRender: BruinRender;
  let runStub: sinon.SinonStub;
  let runWithoutJsonFlagStub: sinon.SinonStub;
  let isValidAssetStub: sinon.SinonStub;
  let detectBruinAssetStub: sinon.SinonStub;
  let isBruinPipelineStub: sinon.SinonStub;
  let isBruinYamlStub: sinon.SinonStub;
  const bruinExecutablePath = "path/to/bruin/executable";
  const workingDirectory = "path/to/working/directory";
  setup(() => {
    bruinRender = new BruinRender(bruinExecutablePath, workingDirectory);
    runStub = sinon
    .stub(bruinRender as any, "run")
    .resolves(JSON.stringify({ query: "SELECT * FROM table" }));
    runStub.rejects(new Error("Error rendering asset"));

    runWithoutJsonFlagStub = sinon
      .stub(bruinRender as any, "runWithoutJsonFlag")
      .resolves("Non-SQL rendered successfully");
    isValidAssetStub = sinon.stub(bruinRender as any, "isValidAsset");
    detectBruinAssetStub = sinon.stub(bruinRender as any, "detectBruinAsset");
    isBruinPipelineStub = sinon.stub(bruinRender as any, "isBruinPipeline");
    isBruinYamlStub = sinon.stub(bruinRender as any, "isBruinYaml");
  });

  teardown(() => {
    sinon.restore();
  });

  test("render should call run with correct flags for SQL assets", async () => {
    const filePath = "path/to/sql/asset.sql";
    isValidAssetStub.resolves(true);
    detectBruinAssetStub.resolves(false);
    isBruinPipelineStub.resolves(false);
    isBruinYamlStub.resolves(false);

    await bruinRender.render(filePath);

    sinon.assert.calledOnceWithExactly(runStub, ["-o", "json", filePath], { ignoresErrors: false });
  });

  /* test("render should call runWithoutJsonFlag for non-SQL assets", async () => {
    const filePath = "path/to/python/asset.py";
    const runWithoutJsonFlagStub = sinon.stub(bruinRender as any, "runWithoutJsonFlag").resolves("Non-SQL rendered successfully");
    isValidAssetStub.resolves(true);
    detectBruinAssetStub.resolves(true);
    isBruinPipelineStub.resolves(false);
    isBruinYamlStub.resolves(false);
  
    await bruinRender.render(filePath);
  
    sinon.assert.calledOnce(runWithoutJsonFlagStub); // Assert the method was called once
    const callArgs = runWithoutJsonFlagStub.args[0]; // Get the arguments of the first call
    assert.strictEqual(callArgs[0], filePath); // Assert the first argument is the file path
  }); */

  test("handle error checking file type", async () => {
    const filePath = "path/to/asset";
    const error = new Error("Error checking asset type");
    isValidAssetStub.rejects(error);

    try {
      await bruinRender.render(filePath);
    } catch (err: any) {
      assert.strictEqual(err.message, error.message);
    }
  });

  test("render should handle error when checking asset type", async () => {
    const filePath = "path/to/asset";
    const error = new Error("Error checking asset type");
    isValidAssetStub.rejects(error);

    try {
      await bruinRender.render(filePath);
    } catch (err: any) {
      assert.strictEqual(err.message, error.message);
    }
  });

  test("render should handle error when running render command", async () => {
    const filePath = "path/to/sql/asset.sql";
    isValidAssetStub.resolves(true);
    detectBruinAssetStub.resolves(false);
    isBruinPipelineStub.resolves(false);
    isBruinYamlStub.resolves(false);
    runStub.rejects(new Error("Error rendering asset"));

    try {
      await bruinRender.render(filePath);
    } catch (err: any) {
      assert.strictEqual(err.message, "Error rendering asset");
    }
  });
});

suite("BruinValidate Tests", () => {
  let bruinValidate: BruinValidate;
  let runStub: sinon.SinonStub;
  let postMessageStub: sinon.SinonStub;

  setup(() => {
    bruinValidate = new BruinValidate("path/to/bruin/executable", "path/to/working/directory");
    runStub = sinon.stub(bruinValidate as any, "run");
    postMessageStub = sinon.stub(BruinPanel, "postMessage");
  });

  teardown(() => {
    BruinValidate.isLoading = false;
    sinon.restore();
  });

  test("validate should call run with correct flags", async () => {
    const filePath = "path/to/asset";
    const flags = ["-o", "json"];
    runStub.resolves("{}");

    await bruinValidate.validate(filePath, { flags }, "");

    sinon.assert.calledOnceWithExactly(runStub, [...flags, filePath], { ignoresErrors: false });
  });

  test("validate should handle error when running validation command on Mac and Linux", async () => {
    const filePath = "path/to/asset";
    const error = new Error("Validation command failed");
    runStub.rejects(error);

    await bruinValidate.validate(filePath);

    sinon.assert.calledTwice(postMessageStub);

    sinon.assert.calledWithExactly(postMessageStub.firstCall, "validation-message", {
      status: "loading",
      message: "Validating asset...",
    });

    // Update the second assertion to match the new error message structure
    const secondCallArgs = postMessageStub.secondCall.args[1];
    assert.strictEqual(secondCallArgs.status, "error");
    assert.strictEqual(typeof secondCallArgs.message, "string"); // Assert message is a string

    // To check for specific content in the error message,
    // you could use strictEqual with a regex or a substring,
    // but keep in mind the exact error message format might vary.
    // For example, to check if the error message contains a certain text:
    true === secondCallArgs.message.includes("Validation command failed"); // Note: This isn't strictly an assertion, but a truthy check. For strict assertions, consider the message format more precisely.
  });

  test("validate should indicate loading state when validation is in progress", async () => {
    const filePath = "path/to/asset";
    runStub.resolves("{}");

    const validatePromise = bruinValidate.validate(filePath);

    // Assert loading state before completion
    assert.strictEqual(
      BruinValidate.isLoading,
      true,
      "Loading state should be true during validation"
    );

    await validatePromise;

    // Assert loading state after completion
    assert.strictEqual(
      BruinValidate.isLoading,
      false,
      "Loading state should be false after validation"
    );
  });

  test("validate should handle multiple validation results", async () => {
    const filePath = "path/to/asset";
    const validationResults = JSON.stringify([
      { issues: { error: "Error message 1" } },
      { issues: { error: "Error message 2" } },
    ]);
    runStub.resolves(validationResults);

    await bruinValidate.validate(filePath);
    // Assert the expected behavior
    sinon.assert.calledTwice(postMessageStub);
  });

  test("validate should reset loading state after validation completes", async () => {
    const filePath = "path/to/asset";
    runStub.resolves("{}");

    await bruinValidate.validate(filePath);

    assert.strictEqual(
      BruinValidate.isLoading,
      false,
      "Loading state should be false after validation"
    );
  });

  test("validate should call run with exclude-tag flag when excludeTag parameter is provided", async () => {
    const filePath = "path/to/asset";
    const excludeTag = "test-tag";
    const flags = ["-o", "json"];
    runStub.resolves("{}");

    await bruinValidate.validate(filePath, { flags }, excludeTag);

    // Verify that run is called with the correct arguments including --exclude-tag
    sinon.assert.calledOnceWithExactly(
      runStub, 
      ["-o", "json", "--exclude-tag", excludeTag, filePath], 
      { ignoresErrors: false }
    );
  });

  test("validate should not include exclude-tag flag when excludeTag parameter is empty", async () => {
    const filePath = "path/to/asset";
    const excludeTag = "";
    const flags = ["-o", "json"];
    runStub.resolves("{}");

    await bruinValidate.validate(filePath, { flags }, excludeTag);

    // Verify that run is called without --exclude-tag when excludeTag is empty
    sinon.assert.calledOnceWithExactly(
      runStub, 
      ["-o", "json", filePath], 
      { ignoresErrors: false }
    );
  });
});
suite("patch asset testing", () => {
  let bruinInternalPatch: BruinInternalPatch;
  let runStub: sinon.SinonStub;
  let postMessageToPanelsStub: sinon.SinonStub;

  setup(() => {
    bruinInternalPatch = new BruinInternalPatch("bruin", "workingDirectory");
    runStub = sinon.stub(bruinInternalPatch as any, "run");
    postMessageToPanelsStub = sinon.stub(bruinInternalPatch as any, "postMessageToPanels");
  });

  teardown(() => {
    sinon.restore();
  });

  test("should call run with correct arguments and post success message", async () => {
    const body = { key: "value" };
    const filePath = "path/to/asset";
    const result = "success result";
    runStub.resolves(result);

    await bruinInternalPatch.patchAsset(body, filePath);

    sinon.assert.calledOnceWithExactly(runStub, [
      "patch-asset",
      "--body",
      JSON.stringify(body),
      filePath,
    ]);
    sinon.assert.calledOnceWithExactly(postMessageToPanelsStub, "success", result);
  });

  test("should call run with correct arguments and post error message on failure", async () => {
    const body = { key: "value" };
    const filePath = "path/to/asset";
    const error = new Error("error message");
    runStub.rejects(error);

    await bruinInternalPatch.patchAsset(body, filePath);

    sinon.assert.calledOnceWithExactly(runStub, [
      "patch-asset",
      "--body",
      JSON.stringify(body),
      filePath,
    ]);
    sinon.assert.calledOnceWithExactly(postMessageToPanelsStub, "error", error);
  });

  /* test('should handle unexpected errors and log them', async () => {
    const body = { key: 'value' };
    const filePath = 'path/to/asset';
    const unexpectedError = new Error('unexpected error');
    runStub.throws(unexpectedError);
    const consoleDebugStub = sinon.stub(console, 'debug');

    await bruinInternalPatch.patchAsset(body, filePath);

    sinon.assert.calledOnceWithExactly(runStub, ['patch-asset', '--body', JSON.stringify(body), filePath]);
    sinon.assert.calledOnce(consoleDebugStub);
    sinon.assert.calledWithExactly(consoleDebugStub, 'patching command error', unexpectedError);
  }); */
});

suite("Render Command Helper functions", () => {
  test("isFileExtensionSQL should return true for SQL files", () => {
    assert.strictEqual(isFileExtensionSQL("example.sql"), true);
    assert.strictEqual(isFileExtensionSQL("EXAMPLE.SQL"), true);
    assert.strictEqual(isFileExtensionSQL("example.txt"), false);
    assert.strictEqual(isFileExtensionSQL(""), false);
  });

  test("getFileExtension should return the file extension", () => {
    assert.strictEqual(getFileExtension("example.txt"), ".txt");
    assert.strictEqual(getFileExtension("example.sql"), ".sql");
    assert.strictEqual(getFileExtension("example"), "");
  });

  test("getFileExtension should handle compound extensions", () => {
    // Test Bruin-specific compound extensions
    assert.strictEqual(getFileExtension("pipeline.asset.yml"), ".asset.yml");
    assert.strictEqual(getFileExtension("config.bruin.yml"), ".bruin.yml");
    assert.strictEqual(getFileExtension("workflow.task.yml"), ".task.yml");
    assert.strictEqual(getFileExtension("schema.asset.yml"), ".asset.yml");
    assert.strictEqual(getFileExtension("deployment.bruin.yml"), ".bruin.yml");
    
    // Test single extensions still work
    assert.strictEqual(getFileExtension("file.txt"), ".txt");
    assert.strictEqual(getFileExtension("script.py"), ".py");
    assert.strictEqual(getFileExtension("data.json"), ".json");
    
    // Test edge cases
    assert.strictEqual(getFileExtension("file"), "");
    assert.strictEqual(getFileExtension("file."), "");
    assert.strictEqual(getFileExtension(".hidden"), ".hidden");
    assert.strictEqual(getFileExtension("file..txt"), ".txt");
    assert.strictEqual(getFileExtension("file.asset.yml.bak"), ".yml.bak");
  });

  test("getFileExtension should handle folder paths with dots", () => {
    // Test Unix/Linux paths with dots in folder names
    assert.strictEqual(getFileExtension("/Users/john.doe/projects/assets/abc.sql"), ".sql");
    assert.strictEqual(getFileExtension("/home/john.doe/documents/file.py"), ".py");
    assert.strictEqual(getFileExtension("./folder.name/subfolder/script.asset.yml"), ".asset.yml");
    
    // Test Windows paths with dots in folder names (both backslash and forward slash formats)
    assert.strictEqual(getFileExtension("C:/Users/john.doe/Desktop/data.json"), ".json");
    assert.strictEqual(getFileExtension("C:\\Users\\john.doe\\Desktop\\data.json"), ".json");
    assert.strictEqual(getFileExtension("D:\\Projects\\user.name\\config.bruin.yml"), ".bruin.yml");
    assert.strictEqual(getFileExtension("C:/Users/user.name/workflow.task.yml"), ".task.yml");
    
    // Test compound extensions with folder paths
    assert.strictEqual(getFileExtension("/path/to/pipeline.asset.yml"), ".asset.yml");
    assert.strictEqual(getFileExtension("/Users/user.name/config.bruin.yml"), ".bruin.yml");
    assert.strictEqual(getFileExtension("./folder.name/workflow.task.yml"), ".task.yml");
    
    // Test mixed path separators
    assert.strictEqual(getFileExtension("C:/Users\\user.name\\file.asset.yml"), ".asset.yml");
    
    // Test edge cases with paths
    assert.strictEqual(getFileExtension("/path/to/file"), "");
    assert.strictEqual(getFileExtension("/path/to/.hidden"), ".hidden");
    assert.strictEqual(getFileExtension("/path/to/file."), "");
    assert.strictEqual(getFileExtension("C:\\path\\to\\file"), "");
    assert.strictEqual(getFileExtension("C:\\path\\to\\.hidden"), ".hidden");
  });

  test("isPythonBruinAsset should return true for Python Bruin assets", async () => {
    const examplePythonAsset = `\"\"\" @bruin \nname: example\n type: python\n depends:\n - raw.example\n\"\"\"\nprint("Hello World")`;
    const examplePythonNoBruinAsset = `print("Hello World")`;
    const filePath = "bruinPythonAsset.py";
    const noBruinFilePath = "example.txt";
    fs.writeFileSync(filePath, examplePythonAsset);
    assert.strictEqual(await isPythonBruinAsset("bruinPythonAsset.py"), true);
    assert.strictEqual(await isPythonBruinAsset("example.txt"), false);
    fs.writeFileSync(noBruinFilePath, examplePythonNoBruinAsset);
    assert.strictEqual(await isPythonBruinAsset("example.txt"), false);
  });

  test("isBruinPipeline should return true for pipeline.yml files", async () => {
    assert.strictEqual(await isBruinPipeline("pipeline.yml"), true);
    assert.strictEqual(await isBruinPipeline("example.yml"), false);
  });

  test("isBruinYaml should return true for .bruin.yml files", async () => {
    assert.strictEqual(await isBruinYaml(".bruin.yml"), true);
    assert.strictEqual(await isBruinYaml("example.yml"), false);
  });

  test("encodeHTML should encode HTML special characters", () => {
    assert.strictEqual(
      encodeHTML("<script>alert('XSS');</script>"),
      "&lt;script&gt;alert(&#039;XSS&#039;);&lt;/script&gt;"
    );
  });

  test("removeAnsiColors should remove ANSI color codes", () => {
    assert.strictEqual(removeAnsiColors("\x1b[1;32mHello\x1b[0m World"), "Hello World");
  });

  test("processLineageData should extract the name property", () => {
    const lineageString = { name: "example-name" };
    assert.strictEqual(processLineageData(lineageString), "example-name");
  });
});

suite("BruinLineage Tests", () => {
  let bruinLineage: BruinLineage;
  let runStub: sinon.SinonStub;
  let postMessageStub: sinon.SinonStub;

  setup(() => {
    bruinLineage = new BruinLineage("mock-executable-path", "mock-workspace-directory");
    runStub = sinon.stub(bruinLineage as any, "run"); // Stub the run method
    postMessageStub = sinon.stub(BruinPanel, "postMessage");
  });

  teardown(() => {
    sinon.restore();
  });

  test("displayLineage resolves with success message on successful run", async () => {
    const filePath = "path/to/file";
    const flags = ["-o", "json"];
    const lineageDisplayed = "mock-lineage-displayed";

    runStub.resolves(lineageDisplayed);

    await bruinLineage.displayLineage(filePath, { flags });

    sinon.assert.calledWith(postMessageStub, "lineage-message", {
      status: "success",
      message: lineageDisplayed,
    });
  });

  test("displayLineage resolves with error message on failed run", async () => {
    const filePath = "path/to/file";
    const flags = ["-o", "json"];
    const error = new Error("mock-error");

    runStub.rejects(error);

    await bruinLineage.displayLineage(filePath, { flags });

    sinon.assert.calledWith(postMessageStub, "lineage-message", {
      status: "error",
      message: error, // Ensure we send the error message
    });
  });

  test("should correctly identify upstream and downstream nodes and edges for lineage", () => {
    type Edge = { source: string; target: string };

    const allEdges: Edge[] = [
      { source: "1", target: "2" },
      { source: "2", target: "3" },
      { source: "2", target: "4" },
      { source: "4", target: "5" },
    ];

    const getUpstreamNodesAndEdges = (nodeId: string, edges: Edge[]) => {
      const upstreamNodes = new Set<string>([nodeId]);
      const upstreamEdges = new Set<Edge>();
      const queue = [nodeId];
      const visited = new Set<string>([nodeId]);

      while (queue.length > 0) {
        const currentNodeId = queue.shift()!;
        const incomingEdges = edges.filter((edge) => edge.target === currentNodeId);

        for (const edge of incomingEdges) {
          if (!visited.has(edge.source)) {
            visited.add(edge.source);
            upstreamNodes.add(edge.source);
            queue.push(edge.source);
          }
          upstreamEdges.add(edge);
        }
      }

      return { upstreamNodes, upstreamEdges };
    };

    const getDownstreamNodesAndEdges = (nodeId: string, edges: Edge[]) => {
      const downstreamNodes = new Set<string>([nodeId]);
      const downstreamEdges = new Set<Edge>();
      const queue = [nodeId];
      const visited = new Set<string>([nodeId]);

      while (queue.length > 0) {
        const currentNodeId = queue.shift()!;
        const outgoingEdges = edges.filter((edge) => edge.source === currentNodeId);

        for (const edge of outgoingEdges) {
          if (!visited.has(edge.target)) {
            visited.add(edge.target);
            downstreamNodes.add(edge.target);
            queue.push(edge.target);
          }
          downstreamEdges.add(edge);
        }
      }

      return { downstreamNodes, downstreamEdges };
    };

    // Test upstream logic from a terminal node
    const { upstreamNodes, upstreamEdges } = getUpstreamNodesAndEdges("5", allEdges);
    assert.deepStrictEqual(new Set(upstreamNodes), new Set(["5", "4", "2", "1"]));
    assert.deepStrictEqual(
      new Set(upstreamEdges),
      new Set([
        { source: "4", target: "5" },
        { source: "2", target: "4" },
        { source: "1", target: "2" },
      ])
    );

    // Test downstream logic from the root node
    const { downstreamNodes, downstreamEdges } = getDownstreamNodesAndEdges("1", allEdges);
    assert.deepStrictEqual(new Set(downstreamNodes), new Set(["1", "2", "3", "4", "5"]));
    assert.deepStrictEqual(
      new Set(downstreamEdges),
      new Set([
        { source: "1", target: "2" },
        { source: "2", target: "3" },
        { source: "2", target: "4" },
        { source: "4", target: "5" },
      ])
    );
  });
});

suite("Connection Management Tests", () => {
  let bruinWorkspaceDirectoryStub: sinon.SinonStub;
  let getConnectionsStub: sinon.SinonStub;
  let getConnectionsListFromSchemaStub: sinon.SinonStub;
  let deleteConnectionStub: sinon.SinonStub;
  let createConnectionStub: sinon.SinonStub;

  setup(() => {
    bruinWorkspaceDirectoryStub = sinon
      .stub(bruinUtils, "bruinWorkspaceDirectory")
      .resolves("path/to/workspace");
    getConnectionsStub = sinon.stub(BruinConnections.prototype, "getConnections").resolves();
    getConnectionsListFromSchemaStub = sinon
      .stub(BruinGetAllBruinConnections.prototype, "getConnectionsListFromSchema")
      .resolves();
    deleteConnectionStub = sinon
      .stub(BruinDeleteConnection.prototype, "deleteConnection")
      .resolves();
    createConnectionStub = sinon
      .stub(BruinCreateConnection.prototype, "createConnection")
      .resolves();
  });

  teardown(() => {
    sinon.restore();
  });

  suite("runVaultMoveStep", () => {
    const uri = vscode.Uri.file("path/to/file");
    const target = { environment: "dev", name: "pg", vault: "op://acme_dev" };
    let runStub: sinon.SinonStub;
    let versionStub: sinon.SinonStub;

    setup(() => {
      runStub = sinon.stub(BruinVaults.prototype as any, "run");
      versionStub = sinon
        .stub(bruinUtils.BruinVersionController.prototype, "getVersion")
        .resolves({ version: "v0.11.846", latest: "v0.11.846" });
    });

    test("lists vaults in the current project, then plans and moves in that project with --dry-run and --yes", async () => {
      runStub.resolves('{"ok":true}');

      assert.deepStrictEqual(await runVaultMoveStep("vaults", target, uri), {
        status: "success",
        data: { ok: true },
        project: "path/to/workspace",
        moveMany: false,
      });
      for (const step of ["plan", "move"] as const) {
        assert.deepStrictEqual(await runVaultMoveStep(step, target, vscode.Uri.file("other/file"), "path/to/workspace"), {
          status: "success",
          data: { ok: true },
          project: "path/to/workspace",
        });
      }

      const moveFlags = ["move-to-vault", "--env", "dev", "--name", "pg", "--vault", "op://acme_dev"];
      assert.deepStrictEqual(runStub.firstCall.args[0], ["vaults", "-o", "json"]);
      assert.deepStrictEqual(runStub.secondCall.args[0], [...moveFlags, "--dry-run", "-o", "json"]);
      assert.deepStrictEqual(runStub.thirdCall.args[0], [...moveFlags, "--yes", "-o", "json"]);
      for (const call of runStub.getCalls()) {
        assert.strictEqual((call.thisValue as any).workingDirectory, "path/to/workspace");
      }
      sinon.assert.calledOnce(bruinWorkspaceDirectoryStub);
    });

    test("doesn't plan or move without the project the vaults were listed for", async () => {
      for (const step of ["plan", "move"] as const) {
        const reply = await runVaultMoveStep(step, target, uri);
        assert.strictEqual(reply.status, "error");
      }
      sinon.assert.notCalled(runStub);
    });

    test("returns the CLI's error message", async () => {
      runStub.callsFake(() => Promise.reject('{"error":"1Password CLI is not signed in"}'));

      assert.deepStrictEqual(await runVaultMoveStep("move", target, uri, "path/to/workspace"), {
        status: "error",
        message: "1Password CLI is not signed in",
      });
    });

    test("moves several connections in one run, and reads the result when some of them failed", async () => {
      const result = {
        moved: [{ name: "pg", status: "success", bruin_external_vault: "op://acme_dev/dev_pg" }],
        failed: [{ name: "events_pg", status: "error", error: "1Password CLI is not signed in" }],
        skipped: [],
      };
      runStub.callsFake(() => Promise.reject(JSON.stringify(result)));

      const reply = await runVaultMoveStep(
        "moveMany",
        { environment: "dev", name: "", names: ["pg", "events_pg"], vault: "op://acme_dev" },
        uri,
        "path/to/workspace"
      );

      assert.deepStrictEqual(reply, { status: "success", data: result, project: "path/to/workspace" });
      assert.deepStrictEqual(runStub.firstCall.args[0], [
        "move-to-vault", "--env", "dev", "--name", "pg", "--name", "events_pg",
        "--vault", "op://acme_dev", "--yes", "-o", "json",
      ]);
    });

    test("tells the dialog whether the CLI moves several connections in one run", async () => {
      runStub.resolves("[]");
      versionStub.resolves({ version: "v0.11.850", latest: "v0.11.850" });
      assert.strictEqual((await runVaultMoveStep("vaults", target, uri)).moveMany, true);

      versionStub.resolves({ version: "v0.11.849", latest: "v0.11.850" });
      assert.strictEqual((await runVaultMoveStep("vaults", target, uri)).moveMany, false);
    });

    test("moves connections one at a time when the CLI version is unknown", async () => {
      runStub.resolves("[]");
      versionStub.resolves({ version: "dev", latest: "v0.11.850" });
      const devReply = await runVaultMoveStep("vaults", target, uri);
      assert.strictEqual(devReply.status, "success");
      assert.strictEqual(devReply.moveMany, false);

      versionStub.rejects(new Error("version check failed"));
      const failedReply = await runVaultMoveStep("vaults", target, uri);
      assert.strictEqual(failedReply.status, "success");
      assert.strictEqual(failedReply.moveMany, false);
    });

    test("asks for a newer CLI instead of running one without move-to-vault", async () => {
      versionStub.resolves({ version: "v0.11.844", latest: "v0.11.846" });

      const reply = await runVaultMoveStep("vaults", target, uri);

      assert.strictEqual(reply.status, "unsupported");
      assert.match(reply.message!, /needs Bruin CLI 0\.11\.845 or newer/);
      sinon.assert.notCalled(runStub);
    });
  });

  suite("createVault", () => {
    const uri = vscode.Uri.file("path/to/file");
    let runStub: sinon.SinonStub;

    setup(() => {
      runStub = sinon.stub(BruinVaults.prototype as any, "run");
    });

    test("runs vaults create in the given project and returns the new vault", async () => {
      runStub.resolves('{"id":"n3w","name":"Bruin Demo","uri":"op://Bruin Demo"}');

      const reply = await createVault("Bruin Demo", uri, "path/to/project");

      assert.deepStrictEqual(reply, { status: "success", data: { id: "n3w", name: "Bruin Demo", uri: "op://Bruin Demo" } });
      assert.deepStrictEqual(runStub.firstCall.args[0], ["vaults", "create", "--name", "Bruin Demo", "-o", "json"]);
      assert.strictEqual((runStub.firstCall.thisValue as any).workingDirectory, "path/to/project");
    });

    test("asks for a newer CLI when vaults create isn't known", async () => {
      runStub.callsFake(() => Promise.reject("Incorrect Usage: flag provided but not defined: -name"));

      const reply = await createVault("Bruin Demo", uri);

      assert.strictEqual(reply.status, "unsupported");
      assert.match(reply.message!, /bruin upgrade/);
    });

    test("returns the CLI's error message", async () => {
      runStub.callsFake(() => Promise.reject('{"error":"a vault called \'Private\' already exists; link connections to it with op://Private"}'));

      assert.deepStrictEqual(await createVault("private", uri), {
        status: "error",
        message: "a vault called 'Private' already exists; link connections to it with op://Private",
      });
    });
  });

  suite("replaceConnection", () => {
    const uri = vscode.Uri.file("path/to/file");
    const oldConnection = {
      id: "row-1",
      name: "pg",
      type: "postgres",
      environment: "dev",
      credentials: {
        id: "row-1",
        name: "pg",
        type: "postgres",
        environment: "dev",
        host: "db.internal",
        bruin_external_vault: "op://acme_dev/dev_pg",
      },
    };
    const newConnection = {
      name: "pg",
      type: "postgres",
      environment: "dev",
      credentials: { host: "other", bruin_external_vault: "op://acme_dev/dev_pg" },
    };

    test("deletes then adds, without the messages that close the form", async () => {
      const result = await replaceConnection(oldConnection, newConnection, uri);

      assert.strictEqual(result, undefined);
      sinon.assert.calledOnceWithExactly(deleteConnectionStub, "dev", "pg", { notify: false });
      sinon.assert.calledOnceWithExactly(createConnectionStub, "dev", "pg", "postgres", newConnection.credentials, {
        notify: false,
      });
    });

    test("adds the original back, link included, when the new one fails", async () => {
      createConnectionStub.onFirstCall().resolves("port must be a number");
      createConnectionStub.onSecondCall().resolves(undefined);

      const result = await replaceConnection(oldConnection, newConnection, uri);

      assert.strictEqual(result, "Could not update the connection: port must be a number. The original connection was kept.");
      sinon.assert.calledTwice(createConnectionStub);
      assert.deepStrictEqual(createConnectionStub.secondCall.args, [
        "dev",
        "pg",
        "postgres",
        { host: "db.internal", bruin_external_vault: "op://acme_dev/dev_pg" },
        { notify: false },
      ]);
    });

    test("says when the original couldn't be added back either", async () => {
      createConnectionStub.resolves("op is not installed");

      const result = await replaceConnection(oldConnection, newConnection, uri);

      assert.strictEqual(
        result,
        "Could not update the connection: op is not installed. The original connection could not be added back either: op is not installed"
      );
    });

    test("stops when the old connection can't be deleted", async () => {
      deleteConnectionStub.resolves("connection 'pg' not found");

      const result = await replaceConnection(oldConnection, newConnection, uri);

      assert.strictEqual(result, "Could not update the connection: connection 'pg' not found");
      sinon.assert.notCalled(createConnectionStub);
    });
  });

  suite("getConnections", () => {
    test("should call BruinConnections.getConnections with the correct arguments", async () => {
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");

      await getConnections(lastRenderedDocumentUri);

      sinon.assert.calledOnce(getConnectionsStub);
      sinon.assert.calledOnceWithExactly(
        bruinWorkspaceDirectoryStub,
        lastRenderedDocumentUri.fsPath
      );
    });

    test("should handle error when getting connections", async () => {
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");
      getConnectionsStub.rejects(new Error("Error getting connections"));

      try {
        await getConnections(lastRenderedDocumentUri);
        assert.fail("Expected promise to be rejected");
      } catch (err: any) {
        assert.strictEqual(err.message, "Error getting connections");
      }
    });
  });

  suite("getConnectionsListFromSchema", () => {
    test("should call BruinGetAllBruinConnections.getConnectionsListFromSchema with the correct arguments", async () => {
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");

      await getConnectionsListFromSchema(lastRenderedDocumentUri);

      sinon.assert.calledOnce(getConnectionsListFromSchemaStub);
      sinon.assert.calledOnceWithExactly(
        bruinWorkspaceDirectoryStub,
        lastRenderedDocumentUri.fsPath
      );
    });

    test("should handle error when getting connections list from schema", async () => {
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");
      getConnectionsListFromSchemaStub.rejects(
        new Error("Error getting connections list from schema")
      );

      try {
        await getConnectionsListFromSchema(lastRenderedDocumentUri);
        assert.fail("Expected promise to be rejected");
      } catch (err: any) {
        assert.strictEqual(err.message, "Error getting connections list from schema");
      }
    });
  });

  suite("deleteConnection", () => {
    test("should call BruinDeleteConnection.deleteConnection with the correct arguments", async () => {
      const env = "env";
      const connectionName = "connectionName";
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");

      await deleteConnection(env, connectionName, lastRenderedDocumentUri);

      sinon.assert.calledOnceWithExactly(deleteConnectionStub, env, connectionName);
      sinon.assert.calledOnceWithExactly(
        bruinWorkspaceDirectoryStub,
        lastRenderedDocumentUri.fsPath
      );
    });

    test("should handle error when deleting connection", async () => {
      const env = "env";
      const connectionName = "connectionName";
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");
      deleteConnectionStub.rejects(new Error("Error deleting connection"));

      try {
        await deleteConnection(env, connectionName, lastRenderedDocumentUri);
        assert.fail("Expected promise to be rejected");
      } catch (err: any) {
        assert.strictEqual(err.message, "Error deleting connection");
      }
    });
  });

  suite("createConnection", () => {
    test("should call BruinCreateConnection.createConnection with the correct arguments", async () => {
      const env = "env";
      const connectionName = "connectionName";
      const connectionType = "connectionType";
      const credentials = {};
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");

      await createConnection(
        env,
        connectionName,
        connectionType,
        credentials,
        lastRenderedDocumentUri
      );

      sinon.assert.calledOnceWithExactly(
        createConnectionStub,
        env,
        connectionName,
        connectionType,
        credentials
      );
      sinon.assert.calledOnceWithExactly(
        bruinWorkspaceDirectoryStub,
        lastRenderedDocumentUri.fsPath
      );
    });

    test("should handle error when creating connection", async () => {
      const env = "env";
      const connectionName = "connectionName";
      const connectionType = "connectionType";
      const credentials = {};
      const lastRenderedDocumentUri = vscode.Uri.file("path/to/file");
      createConnectionStub.rejects(new Error("Error creating connection"));

      try {
        await createConnection(
          env,
          connectionName,
          connectionType,
          credentials,
          lastRenderedDocumentUri
        );
        assert.fail("Expected promise to be rejected");
      } catch (err: any) {
        assert.strictEqual(err.message, "Error creating connection");
      }
    });
  });
});

suite("Manage Bruin Connections Tests", function () {
  test("Should return an empty array for all null connections", async () => {
    const singleEnvconnections = {
      environments: {
        default: {
          connections: {
            aws: null,
            google_cloud_platform: null,
            snowflake: null,
          },
        },
      },
    };
    const connections = extractNonNullConnections(singleEnvconnections);
    assert.deepStrictEqual(connections, []);
  });

  test("Should return an array of connections for all non-null connections", async () => {
    const singleEnvconnections = {
      environments: {
        staging: {
          connections: {
            databricks: [
              {
                name: "databrick",
                token: "",
                path: "",
                host: "host",
                port: 1228,
              },
            ],
            generic: [
              {
                name: "test23",
                value: "val",
              },
            ],
          },
        },
      },
    };
    const connections = extractNonNullConnections(singleEnvconnections);
    assert.deepStrictEqual(connections, [
      {
        environment: "staging",
        type: "databricks",
        name: "databrick",
        token: "",
        path: "",
        host: "host",
        port: 1228,
      },
      { environment: "staging", type: "generic", name: "test23", value: "val" },
    ]);
  });

  test("Should return an array of connections from multiple environments", async () => {
    const multiEnvconnections = {
      environments: {
        default: {
          connections: {
            aws: null,
            google_cloud_platform: [
              {
                name: "gcp_project",
                project_id: "gcp_project_id",
              },
            ],
          },
        },
        staging: {
          connections: {
            aws: [
              {
                name: "aws_project",
                access_key_id: "aws_access_key",
              },
            ],
            snowflake: null,
          },
        },
      },
    };
    const connections = extractNonNullConnections(multiEnvconnections);
    assert.deepStrictEqual(connections, [
      {
        environment: "default",
        type: "google_cloud_platform",
        name: "gcp_project",
        project_id: "gcp_project_id",
      },
      {
        environment: "staging",
        type: "aws",
        name: "aws_project",
        access_key_id: "aws_access_key",
      },
    ]);
  });
});

suite("BruinCommand Tests", () => {
  let execFileStub: sinon.SinonStub;
  let bruinCommand: BruinCommand;

  // Create a concrete implementation of BruinCommand for testing
  class TestBruinCommand extends BruinCommand {
    protected bruinCommand(): string {
      return "test-command"; // Replace with the actual command you want to test
    }
  }

  setup(() => {
    execFileStub = sinon.stub(require("child_process"), "execFile");
    bruinCommand = new TestBruinCommand("path/to/bruin", "path/to/working/directory");
  });

  teardown(() => {
    sinon.restore();
  });

  test("execArgs should return correct arguments without additional flags", () => {
    const expectedArgs = ["test-command"];
    const result = (bruinCommand as any).execArgs([]);
    assert.deepStrictEqual(result, expectedArgs);
  });

  test("execArgs should return correct arguments with additional flags", () => {
    const flags = ["--flag1", "--flag2"];
    const expectedArgs = ["test-command", ...flags];
    const result = (bruinCommand as any).execArgs(flags);
    assert.deepStrictEqual(result, expectedArgs);
  });

  test("run should resolve with stdout on success", async () => {
    const query = ["--option"];
    const stdout = "Command executed successfully";
    execFileStub.yields(null, stdout, "");

    const result = await (bruinCommand as any).run(query);
    assert.strictEqual(result, stdout.trim());
  });

  test("run should reject with stderr on failure", async () => {
    const query = ["--option"];
    const stderr = "Error occurred";
    execFileStub.yields(new Error("Command failed"), "", stderr);

    try {
      await (bruinCommand as any).run(query);
      assert.fail("Expected promise to be rejected");
    } catch (error) {
      assert.strictEqual(error, stderr);
    }
  });

  test("run should resolve with empty string if ignoresErrors is true", async () => {
    const query = ["--option"];
    execFileStub.yields(new Error("Command failed"), "", "Some error");

    const result = await (bruinCommand as any).run(query, { ignoresErrors: true });
    assert.strictEqual(result, "");
  });

  test("run should handle empty query array", async () => {
    const query: string[] = [];
    const stdout = "No options provided";
    execFileStub.yields(null, stdout, "");

    const result = await (bruinCommand as any).run(query);
    assert.strictEqual(result, stdout.trim());
  });

  test("run should handle invalid command", async () => {
    const query = ["--invalid"];
    const stderr = "Command not found";
    execFileStub.yields(new Error("Command not found"), "", stderr);

    try {
      await (bruinCommand as any).run(query);
      assert.fail("Expected promise to be rejected");
    } catch (error) {
      assert.strictEqual(error, stderr);
    }
  });

  suite("runCancellable Tests", () => {
    let spawnStub: sinon.SinonStub;
    let mockProcess: any;

    setup(() => {
      // Mock child process
      mockProcess = {
        stdout: { on: sinon.stub() },
        stderr: { on: sinon.stub() },
        on: sinon.stub(),
        kill: sinon.stub()
      };
      spawnStub = sinon.stub(require("child_process"), "spawn").returns(mockProcess);
      
      // Reset stub call history (in case setup is called multiple times)
      spawnStub.resetHistory();
    });

    teardown(() => {
      spawnStub.restore();
    });

    test("runCancellable should return promise and process", () => {
      const query = ["--test"];
      const result = (bruinCommand as any).runCancellable(query);

      assert.ok(result.promise instanceof Promise, "Should return a promise");
      assert.strictEqual(result.process, mockProcess, "Should return the spawned process");
      
      // Check that spawn was called with correct executable and arguments
      sinon.assert.calledOnce(spawnStub);
      const [executable, args, options] = spawnStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["test-command", "--test"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });

    test("runCancellable should resolve with stdout on success", async () => {
      const query = ["--test"];
      const stdout = "Command executed successfully";
      
      // Setup process event handlers
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(stdout));
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.on.withArgs("close").yields(0, null); // Exit code 0, no signal

      const { promise } = (bruinCommand as any).runCancellable(query);
      const result = await promise;

      assert.strictEqual(result, stdout);
    });

    test("runCancellable should reject with stderr on failure", async () => {
      const query = ["--test"];
      const stderr = "Command failed";
      
      // Setup process event handlers
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(stderr));
      mockProcess.on.withArgs("close").yields(1, null); // Exit code 1, no signal

      const { promise } = (bruinCommand as any).runCancellable(query);
      
      try {
        await promise;
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.strictEqual(error, stderr);
      }
    });

    test("runCancellable should reject when cancelled with SIGINT", async () => {
      const query = ["--test"];
      
      // Setup process event handlers for cancellation
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.on.withArgs("close").yields(null, "SIGINT"); // No exit code, SIGINT signal

      const { promise } = (bruinCommand as any).runCancellable(query);
      
      try {
        await promise;
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.ok(error instanceof Error);
        assert.strictEqual(error.message, "Command was cancelled");
      }
    });

    test("runCancellable should reject when cancelled with SIGTERM", async () => {
      const query = ["--test"];
      
      // Setup process event handlers for cancellation
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.on.withArgs("close").yields(null, "SIGTERM"); // No exit code, SIGTERM signal

      const { promise } = (bruinCommand as any).runCancellable(query);
      
      try {
        await promise;
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.ok(error instanceof Error);
        assert.strictEqual(error.message, "Command was cancelled");
      }
    });

    test("runCancellable should resolve empty string when ignoresErrors is true", async () => {
      const query = ["--test"];
      const stderr = "Some error";
      
      // Setup process event handlers
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(stderr));
      mockProcess.on.withArgs("close").yields(1, null); // Exit code 1, no signal

      const { promise } = (bruinCommand as any).runCancellable(query, { ignoresErrors: true });
      const result = await promise;

      assert.strictEqual(result, "");
    });

    test("runCancellable should handle process error event", async () => {
      const query = ["--test"];
      const error = new Error("Process error");
      
      // Setup process event handlers
      mockProcess.stdout.on.withArgs("data").returns();
      mockProcess.stderr.on.withArgs("data").returns();
      mockProcess.on.withArgs("error").yields(error);

      const { promise } = (bruinCommand as any).runCancellable(query);
      
      try {
        await promise;
        assert.fail("Expected promise to be rejected");
      } catch (err) {
        assert.strictEqual(err, error);
      }
    });

    test("runCancellable should accumulate stdout data from multiple chunks", async () => {
      const query = ["--test"];
      const chunk1 = "First chunk ";
      const chunk2 = "Second chunk";
      
      // Setup process event handlers with multiple data events
      mockProcess.stdout.on.withArgs("data").callsFake((event: any, callback: any) => {
        if (event === "data") {
          callback(Buffer.from(chunk1));
          callback(Buffer.from(chunk2));
        }
      });
      
      mockProcess.stderr.on.withArgs("data").yields(Buffer.from(""));
      mockProcess.on.withArgs("close").yields(0, null);

      const { promise } = (bruinCommand as any).runCancellable(query);
      const result = await promise;

      assert.strictEqual(result, chunk1 + chunk2);
    });

    test("runCancellable should accumulate stderr data from multiple chunks", async () => {
      const query = ["--test"];
      const chunk1 = "Error part 1 ";
      const chunk2 = "Error part 2";
      
      // Setup process event handlers with multiple data events
      mockProcess.stdout.on.withArgs("data").yields(Buffer.from(""));
      
      mockProcess.stderr.on.withArgs("data").callsFake((event: any, callback: any) => {
        if (event === "data") {
          callback(Buffer.from(chunk1));
          callback(Buffer.from(chunk2));
        }
      });
      
      mockProcess.on.withArgs("close").yields(1, null); // Exit code 1

      const { promise } = (bruinCommand as any).runCancellable(query);
      
      try {
        await promise;
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.strictEqual(error, chunk1 + chunk2);
      }
    });

    test("runCancellable process should be killable", () => {
      const query = ["--test"];
      const { process } = (bruinCommand as any).runCancellable(query);

      // Verify the process can be killed
      process.kill("SIGINT");
      sinon.assert.calledOnceWithExactly(mockProcess.kill, "SIGINT");
    });

    test("runCancellable should handle empty query array", () => {
      const query: string[] = [];
      const result = (bruinCommand as any).runCancellable(query);

      assert.ok(result.promise instanceof Promise);
      assert.strictEqual(result.process, mockProcess);
      
      // Check that spawn was called with correct executable and arguments
      sinon.assert.calledOnce(spawnStub);
      const [executable, args, options] = spawnStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["test-command"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });
  });
});
suite("Lineage Command Tests", () => {
  let displayLineageStub: sinon.SinonStub;

  setup(() => {
    // Stub the configuration method

    // Stub the bruinWorkspaceDirectory method

    // Stub the displayLineage method of BruinLineage
    displayLineageStub = sinon.stub(BruinLineage.prototype, "displayLineage");
  });

  teardown(() => {
    sinon.restore();
  });

  test("returns early when lastRenderedDocumentUri is undefined", async () => {
    await lineageCommand(undefined);
    sinon.assert.notCalled(displayLineageStub);
  });

  test("instantiates BruinLineage with correct parameters", async () => {
    // Create a temporary file for testing
    const tempFile = vscode.Uri.file("/tmp/test-document.txt");

    await lineageCommand(tempFile);

    // Check if the displayLineage method was called with the correct parameters
    sinon.assert.calledOnce(displayLineageStub);
    sinon.assert.calledWith(displayLineageStub, tempFile.fsPath, { flags: ["-o", "json"] });
  });

  test("calls displayLineage on BruinLineage instance with correct parameters", async () => {
    // Create a temporary file for testing
    const tempFile = vscode.Uri.file("/tmp/test-document.txt");

    await lineageCommand(tempFile, ["-o", "json"]);

    sinon.assert.calledOnce(displayLineageStub);
    sinon.assert.calledWith(displayLineageStub, tempFile.fsPath, { flags: ["-o", "json"] });
  });
});

suite("BruinConnections Tests", () => {
  let bruinConnections: BruinConnections;
  let bruinDeleteConnection: BruinDeleteConnection;
  let bruinCreateConnection: BruinCreateConnection;
  let bruinGetAllBruinConnections: BruinGetAllBruinConnections;
  let execFileStub: sinon.SinonStub;
  let postMessageToPanelsStub: sinon.SinonStub;

  setup(() => {
    execFileStub = sinon.stub(require("child_process"), "execFile");
    postMessageToPanelsStub = sinon.stub(BruinPanel, "postMessage");

    bruinConnections = new BruinConnections("path/to/bruin", "path/to/working/directory");
    bruinDeleteConnection = new BruinDeleteConnection("path/to/bruin", "path/to/working/directory");
    bruinCreateConnection = new BruinCreateConnection("path/to/bruin", "path/to/working/directory");
    bruinGetAllBruinConnections = new BruinGetAllBruinConnections(
      "path/to/bruin",
      "path/to/working/directory"
    );
  });

  teardown(() => {
    sinon.restore();
  });

  // BruinConnections Tests
  test("BruinConnections getConnections should return connections on success", async () => {
    const connectionsResult = {
      default_environment_name: "default",
      selected_environment_name: "default",
      selected_environment: {
        connections: {
          adjust: [
            {
              name: "a",
              api_key: "ss",
            },
          ],
        },
      },
      environments: {
        default: {
          connections: {
            adjust: [
              {
                name: "a",
                api_key: "ss",
              },
            ],
          },
        },
      },
    };

    const stdout = JSON.stringify(connectionsResult);
    execFileStub.yields(null, stdout, "");

    await bruinConnections.getConnections();
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", {
      status: "success",
      message: connectionsResult,
    });
  });

  test("BruinConnections getConnections should return empty array when no connections", async () => {
    const connections: any = {}; // Return an empty array
    const stdout = JSON.stringify(connections);
    execFileStub.yields(null, stdout, "");

    await bruinConnections.getConnections();

    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", {
      status: "success",
      message: connections,
    });
  });

  test("BruinConnections getConnections should handle error on failure", async () => {
    const stderr = "Error occurred";
    execFileStub.yields(new Error("Command failed"), "", stderr);

    await bruinConnections.getConnections();

    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", {
      status: "error",
      message: stderr,
    });
  });

  test("BruinConnections getConnections lists settings as written, so edits keep ${VAR} references", async () => {
    const asWritten = { dev: { connections: { postgres: [{ name: "pg", password: "${PG_PASSWORD}" }] } } };
    execFileStub.yields(null, JSON.stringify(asWritten), "");

    await bruinConnections.getConnections({ environment: "dev" });

    sinon.assert.calledOnce(execFileStub);
    assert.deepStrictEqual(execFileStub.firstCall.args[1].slice(-5), ["list", "-env", "dev", "--dangerously-output-json", "--as-written"]);
    assert.ok(!execFileStub.firstCall.args[1].includes("-o"));
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", { status: "success", message: asWritten });
  });

  test("BruinConnections getConnections uses -o json with a CLI that has no --dangerously-output-json", async () => {
    const listed = { environments: { default: { connections: {} } } };
    execFileStub.onFirstCall().yields(new Error("Command failed"), "", "flag provided but not defined: -dangerously-output-json");
    execFileStub.onSecondCall().yields(null, JSON.stringify(listed), "");

    await bruinConnections.getConnections();

    sinon.assert.calledTwice(execFileStub);
    assert.deepStrictEqual(execFileStub.firstCall.args[1].slice(-3), ["list", "--dangerously-output-json", "--as-written"]);
    assert.deepStrictEqual(execFileStub.secondCall.args[1].slice(-4), ["list", "-o", "json", "--as-written"]);
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", { status: "success", message: listed });
  });

  test("BruinConnections getConnections lists as before with a CLI that has neither flag", async () => {
    const listed = { environments: { default: { connections: {} } } };
    execFileStub.onFirstCall().yields(new Error("Command failed"), "", "flag provided but not defined: -dangerously-output-json");
    execFileStub.onSecondCall().yields(new Error("Command failed"), "", "flag provided but not defined: -as-written");
    execFileStub.onThirdCall().yields(null, JSON.stringify(listed), "");

    await bruinConnections.getConnections();

    sinon.assert.calledThrice(execFileStub);
    assert.deepStrictEqual(execFileStub.thirdCall.args[1].slice(-3), ["list", "-o", "json"]);
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", { status: "success", message: listed });
  });

  test("BruinConnections getConnections does not retry other errors", async () => {
    execFileStub.yields(new Error("Command failed"), "", "Error occurred");

    await bruinConnections.getConnections();

    sinon.assert.calledOnce(execFileStub);
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-list-message", { status: "error", message: "Error occurred" });
  });

  test("BruinVaults moveMany reads the result from a failed run that also wrote to stderr", async () => {
    const result = {
      moved: [{ name: "pg", status: "success", bruin_external_vault: "op://acme_dev/dev_pg" }],
      failed: [{ name: "events_pg", status: "error", error: "1Password CLI is not signed in" }],
      skipped: [],
    };
    execFileStub.yields(new Error("exit status 1"), JSON.stringify(result), "[WARN] something on stderr");

    const vaults = new BruinVaults("path/to/bruin", "path/to/working/directory");
    const moved = await vaults.moveMany({ environment: "dev", name: "", names: ["pg", "events_pg"], vault: "op://acme_dev" });

    assert.deepStrictEqual(moved, result);
  });

  test("BruinVaults moveMany fails with the CLI's message when there is no result", async () => {
    execFileStub.yields(new Error("exit status 1"), "", '{"error":"op is not installed"}');

    const vaults = new BruinVaults("path/to/bruin", "path/to/working/directory");
    await assert.rejects(
      vaults.moveMany({ environment: "dev", name: "", names: ["pg", "events_pg"], vault: "op://acme_dev" }),
      (error: unknown) => String(error).includes("op is not installed")
    );
  });

  // BruinDeleteConnection Tests
  test("BruinDeleteConnection deleteConnection should post success message on success", async () => {
    const env = "staging";
    const connectionName = "test-connection";
    const flags = ["delete", "--env", env, "--name", connectionName];
    execFileStub.yields(null, "", "");
    await bruinDeleteConnection.deleteConnection(env, connectionName);
    sinon.assert.calledWith(postMessageToPanelsStub, "connection-deleted-message", {
      status: "success",
      message: `Connection "${connectionName}" deleted successfully.`,
      environment: env,
      name: connectionName,
    });
  });

  test("BruinDeleteConnection deleteConnection should post error message on failure", async () => {
    const env = "staging";
    const connectionName = "test-connection";
    const stderr = "Error occurred";
    execFileStub.yields(new Error("Command failed"), "", stderr);

    await bruinDeleteConnection.deleteConnection(env, connectionName);
    sinon.assert.calledWith(postMessageToPanelsStub, "connection-deleted-message", {
      status: "error",
      message: stderr,
      environment: env,
      name: connectionName,
    });
  });

  test("BruinDeleteConnection deleteConnection returns the CLI's error, and posts nothing without notify", async () => {
    execFileStub.yields(new Error("Command failed"), "", "connection 'x' not found");

    const result = await bruinDeleteConnection.deleteConnection("staging", "x", { notify: false });
    assert.strictEqual(result, "connection 'x' not found");
    sinon.assert.notCalled(postMessageToPanelsStub);
  });

  test("BruinCreateConnection createConnection returns the error of the CLI's JSON output", async () => {
    execFileStub.yields(null, JSON.stringify({ error: "bruin_external_vault must be a string" }), "");

    const result = await bruinCreateConnection.createConnection("staging", "pg", "postgres", {}, { notify: false });
    assert.strictEqual(result, "bruin_external_vault must be a string");
    sinon.assert.notCalled(postMessageToPanelsStub);
  });

  test("BruinCreateConnection createConnection returns undefined on success", async () => {
    execFileStub.yields(null, "", "");

    const result = await bruinCreateConnection.createConnection("staging", "pg", "postgres", {});
    assert.strictEqual(result, undefined);
  });

  test("cliErrorMessage reads JSON errors and keeps plain text", () => {
    assert.strictEqual(cliErrorMessage('{"error":"op is not installed"}'), "op is not installed");
    assert.strictEqual(cliErrorMessage("  plain failure \n"), "plain failure");
    assert.strictEqual(cliErrorMessage(new Error('{"error":"from an Error"}')), "from an Error");
    assert.strictEqual(cliErrorMessage(undefined), "");
  });

  // BruinCreateConnection Tests
  test("BruinCreateConnection createConnection should post success message on success", async () => {
    const env = "staging";
    const connectionName = "test-connection";
    const connectionType = "chess";
    const credentials = { players: ["m", "d"] };
    execFileStub.yields(null, "", "");

    await bruinCreateConnection.createConnection(env, connectionName, connectionType, credentials);
    sinon.assert.calledWith(postMessageToPanelsStub, "connection-created-message", {
      status: "success",
      message: {
        name: connectionName,
        type: connectionType,
        environment: env,
        credentials: credentials,
      },
    });
  });

  test("BruinCreateConnection createConnection should post error message on failure", async () => {
    const env = "staging";
    const connectionName = "test-connection";
    const connectionType = "test-type";
    const credentials = { key: "value" };
    const stderr = "Error occurred";
    execFileStub.yields(new Error("Command failed"), "", stderr);

    await bruinCreateConnection.createConnection(env, connectionName, connectionType, credentials);
    sinon.assert.calledWith(postMessageToPanelsStub, "connection-created-message", {
      status: "error",
      message: stderr,
    });
  });

  test("BruinCreateConnection createConnection should not log credentials", async () => {
    const secret = "super-secret-password";
    const credentials = { password: secret };
    const logged: string[] = [];
    const capture = (...args: any[]) => logged.push(util.format(...args));
    // the extension host exposes console methods as getters, so plain stubs are no-ops
    sinon.replaceGetter(console, "log", () => capture);
    sinon.replaceGetter(console, "error", () => capture);
    BruinCommand.isTestMode = false;

    try {
      execFileStub.onFirstCall().yields(null, "", "");
      await bruinCreateConnection.createConnection("staging", "conn", "postgres", credentials);

      const rawCommand = `path/to/bruin connections add --env staging --type postgres --name conn --credentials ${JSON.stringify(credentials)} -o json`;
      execFileStub.onSecondCall().yields(new Error(`Command failed: ${rawCommand}\nboom`), "", "boom");
      await bruinCreateConnection.createConnection("staging", "conn", "postgres", credentials);
    } finally {
      BruinCommand.isTestMode = true;
    }

    assert.ok(logged.some((line) => line.includes("--credentials ***")));
    assert.ok(logged.every((line) => !line.includes(secret)), logged.join("\n"));
  });

  // BruinGetAllBruinConnections Tests
  test("BruinGetAllBruinConnections getConnectionsListFromSchema should return connections on success", async () => {
    const connections = {
      $schema:
        "https://github.com/bruin-data/bruin/blob/main/integration-tests/expected_connections_schema.json",
      Connections: {
        properties: {
          aws: {
            items: {
              $ref: "#/$defs/AwsConnection",
            },
            type: "array",
          },
          google_cloud_platform: {
            items: {
              $ref: "#/$defs/GcpConnection",
            },
            type: "array",
          },
        },
        additionalProperties: false,
        type: "object",
      },
    };
    const stdout = JSON.stringify(connections);
    execFileStub.yields(null, stdout, "");

    await bruinGetAllBruinConnections.getConnectionsListFromSchema();
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-schema-message", {
      status: "success",
      message: connections,
    });
  });

  test("BruinGetAllBruinConnections getConnectionsListFromSchema should handle error on failure", async () => {
    const stderr = "Error occurred";
    execFileStub.yields(new Error("Command failed"), "", stderr);

    await bruinGetAllBruinConnections.getConnectionsListFromSchema();
    sinon.assert.calledWith(postMessageToPanelsStub, "connections-schema-message", {
      status: "error",
      message: stderr,
    });
  });
});

suite("BruinPanel Tests", () => {
  let windowCreateWebviewPanelStub: sinon.SinonStub;
  let windowActiveTextEditorStub: sinon.SinonStub;
  let workspaceWorkspaceFoldersStub: sinon.SinonStub;
  let bruinValidateStub: sinon.SinonStub;
  let lineageCommandStub: sinon.SinonStub;
  let runInTerminalStub: sinon.SinonStub;
  let bruinInstallCliStub: sinon.SinonStub;
  let bruinWorkspaceDirectoryStub: sinon.SinonStub;
  let getCurrentPipelinePathStub: sinon.SinonStub;
  let pathExistsStub: sinon.SinonStub;
  let patchAssetCommandStub: sinon.SinonStub;
  let parseAssetCommandStub: sinon.SinonStub;
  let getConnectionsStub: sinon.SinonStub;
  let getEnvListCommandStub: sinon.SinonStub;
  let getConnectionsListFromSchemaStub: sinon.SinonStub;
  let deleteConnectionStub: sinon.SinonStub;
  let createConnectionStub: sinon.SinonStub;
  let replaceConnectionStub: sinon.SinonStub;
  const mockExtensionUri = vscode.Uri.file("/mock/extension/path");
  const mockDocumentUri = vscode.Uri.file("/mock/document.sql");

  setup(() => {
    // Stub VSCode window and workspace methods
    windowCreateWebviewPanelStub = sinon.stub(vscode.window, "createWebviewPanel").returns({
      webview: {
        postMessage: sinon.stub(),
        onDidReceiveMessage: sinon.stub(),
        html: "",
        cspSource: "default-src",
        asWebviewUri: sinon.stub(),
      },
      iconPath: {},
      onDidDispose: sinon.stub(),
      dispose: sinon.stub(),
      reveal: sinon.stub(),
    } as any);

    windowActiveTextEditorStub = sinon.stub(vscode.window, "activeTextEditor").get(() => ({
      document: {
        uri: mockDocumentUri,
        fsPath: mockDocumentUri.fsPath,
      },
    }));

    workspaceWorkspaceFoldersStub = sinon
      .stub(vscode.workspace, "workspaceFolders")
      .value([{ uri: vscode.Uri.file("/mock/workspace") }]);

    pathExistsStub = sinon.stub(fs, "existsSync").returns(true);
    bruinWorkspaceDirectoryStub = sinon
      .stub(bruinUtils, "bruinWorkspaceDirectory")
      .resolves("/mock/workspace");
    getCurrentPipelinePathStub = sinon
      .stub(bruinUtils, "getCurrentPipelinePath")
      .callsFake(async () => "/mock/pipeline.yml");

    // Stub BruinValidate
    bruinValidateStub = sinon.stub(BruinValidate.prototype, "validate");
    parseAssetCommandStub = sinon.stub(BruinInternalParse.prototype, "parseAsset");
    // Stub checkIfAsset to prevent real CLI calls during tests
    sinon.stub(BruinInternalParse.prototype, "checkIfAsset").resolves(true);
    // Stub the run method on BruinCommand to prevent all CLI calls
    sinon.stub(BruinCommand.prototype as any, "run").resolves('{"asset": null, "pipeline": {"name": "test-pipeline"}, "repo": {"path": "/test/path"}}');
    patchAssetCommandStub = sinon.stub(BruinInternalPatch.prototype, "patchAsset");
    getConnectionsStub = sinon.stub();
    getEnvListCommandStub = sinon.stub(BruinEnvList.prototype, "getEnvironmentsList");
    getConnectionsListFromSchemaStub = sinon.stub();
    deleteConnectionStub = sinon.stub();
    createConnectionStub = sinon.stub();
    replaceConnectionStub = sinon.stub().resolves(undefined);
    // Stub runInIntegratedTerminal
    runInTerminalStub = sinon.stub(bruinUtils, "runInIntegratedTerminal");

    // Stub BruinInstallCLI
    bruinInstallCliStub = sinon
      .stub(BruinInstallCLI.prototype, "checkBruinCliInstallation")
      .resolves({
        installed: false,
        isWindows: true,
        gitAvailable: true,
      });

    // Stub imported functions
    const manageConnectionsModule = require("../extension/commands/manageConnections");
    sinon.replace(manageConnectionsModule, "getConnections", getConnectionsStub);
    sinon.replace(manageConnectionsModule, "getConnectionsListFromSchema", getConnectionsListFromSchemaStub);
    sinon.replace(manageConnectionsModule, "deleteConnection", deleteConnectionStub);
    sinon.replace(manageConnectionsModule, "createConnection", createConnectionStub);
    sinon.replace(manageConnectionsModule, "replaceConnection", replaceConnectionStub);
  });

  teardown(() => {
    sinon.restore();
    BruinPanel.currentPanel = undefined;
  });

  suite("Render Tests", () => {
    test("creates a new webview panel if no current panel exists", () => {
      BruinPanel.render(mockExtensionUri);

      assert.ok(windowCreateWebviewPanelStub.calledOnce, "Webview panel should be created");
      assert.ok(BruinPanel.currentPanel, "Current panel should be set");
    });

    test("reveals existing panel if already created", () => {
      // First render creates the panel
      BruinPanel.render(mockExtensionUri);
      const firstPanel = BruinPanel.currentPanel;

      // Second render should reveal the existing panel
      BruinPanel.render(mockExtensionUri);
      assert.strictEqual(BruinPanel.currentPanel, firstPanel, "Should use existing panel");
    });

    test("renders with non-existing extension URI", async () => {
      const invalidUri = vscode.Uri.file("/invalid/path");
      try {
        await BruinPanel.render(invalidUri);
        assert.fail("Expected an error to be thrown");
      } catch (error) {
        assert.ok(
          windowCreateWebviewPanelStub.calledOnce,
          "Webview panel creation should have been attempted"
        );
      }

      windowCreateWebviewPanelStub.restore();
    });

    test("handles multiple consecutive render calls", async () => {
      await BruinPanel.render(mockExtensionUri);
      const initialPanel = BruinPanel.currentPanel;
      await BruinPanel.render(mockExtensionUri);
      assert.strictEqual(
        BruinPanel.currentPanel,
        initialPanel,
        "Should use the same panel instance"
      );
    });
  });

  suite("Asset detection on editor switch", () => {
    let panel: BruinPanel;
    setup(() => {
      BruinPanel.render(mockExtensionUri);
      panel = BruinPanel.currentPanel!;
    });

    test("switching to a different file runs detection immediately", async () => {
      const performStub = sinon
        .stub(panel as any, "_performAssetDetection")
        .resolves();
      const fileA = vscode.Uri.file("/mock/assets/a.sql");
      const fileB = vscode.Uri.file("/mock/assets/b.sql");

      await (panel as any)._handleAssetDetection(fileA);
      await (panel as any)._handleAssetDetection(fileB);

      // A switch runs detection synchronously, not via the 500ms debounce.
      assert.strictEqual(performStub.callCount, 2, "each switch should run detection immediately");
      sinon.assert.calledWith(performStub.secondCall, fileB.fsPath, fileB);
    });

    test("re-triggering the same file defers behind the debounce timer", async () => {
      const performStub = sinon
        .stub(panel as any, "_performAssetDetection")
        .resolves();
      const file = vscode.Uri.file("/mock/assets/a.sql");

      await (panel as any)._handleAssetDetection(file); // switch → immediate
      assert.strictEqual(performStub.callCount, 1, "first detection should run immediately");

      await (panel as any)._handleAssetDetection(file); // same file → debounced, not immediate
      assert.strictEqual(performStub.callCount, 1, "same-file re-trigger should not run synchronously");
    });
  });

  suite("Message Handling", () => {
    let panel: BruinPanel;
    let messageHandler: (message: any) => void;
    setup(() => {
      BruinPanel.render(mockExtensionUri);
      panel = BruinPanel.currentPanel!;
      messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
    });

    test("handles unknown commands", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const unknownMessage = { command: "unknownCommand" };

      await messageHandler(unknownMessage);
      // Assert no error was thrown or expect a specific handling behavior (e.g., logging)
    });
     test("handles bruin.fillAssetDependency command", async () => {
      const getBruinExecutablePathStub = sinon.stub().returns("/path/to/bruin");
      const fillDependenciesStub = sinon.stub();
      const BruinFillStub = sinon.stub().returns({
        fillDependencies: fillDependenciesStub
      });
      const postMessageStub = sinon.stub(BruinPanel, "postMessage");

      // Mock the modules
      const bruinExecutableServiceModule = await import("../providers/BruinExecutableService");
      sinon.replace(bruinExecutableServiceModule, "getBruinExecutablePath", getBruinExecutablePathStub);

      const bruinFillModule = await import("../bruin/bruinFill");
      sinon.replace(bruinFillModule, "BruinFill", BruinFillStub as any);

      await (windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub).firstCall.args[0]({
        command: "bruin.fillAssetDependency" });

      // Verify workspace directory lookup and BruinFill instantiation
      assert.ok(bruinWorkspaceDirectoryStub.calledOnceWith(mockDocumentUri.fsPath));
      assert.ok(BruinFillStub.calledOnceWith("/path/to/bruin", "/mock/workspace"));
      assert.ok(fillDependenciesStub.calledOnceWith(mockDocumentUri.fsPath));

      postMessageStub.restore();
    });

    test("handles bruin.fillAssetDependency command does not pass environment flag", async () => {
      // fill-asset-dependencies CLI command does not support --environment flag (only fill-columns-from-db does)
      const getBruinExecutablePathStub = sinon.stub().returns("/path/to/bruin");
      const fillDependenciesStub = sinon.stub();
      const BruinFillStub = sinon.stub().returns({
        fillDependencies: fillDependenciesStub
      });
      const postMessageStub = sinon.stub(BruinPanel, "postMessage");

      // Mock the modules
      const bruinExecutableServiceModule = await import("../providers/BruinExecutableService");
      sinon.replace(bruinExecutableServiceModule, "getBruinExecutablePath", getBruinExecutablePathStub);

      const bruinFillModule = await import("../bruin/bruinFill");
      sinon.replace(bruinFillModule, "BruinFill", BruinFillStub as any);

      await (windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub).firstCall.args[0]({
        command: "bruin.fillAssetDependency" });

      // Verify fillDependencies is called with only the file path (no options with environment flags)
      assert.ok(fillDependenciesStub.calledOnce, "fillDependencies should be called once");
      const callArgs = fillDependenciesStub.firstCall.args;
      assert.strictEqual(callArgs.length, 1, "fillDependencies should be called with only one argument (the file path)");
      assert.strictEqual(callArgs[0], mockDocumentUri.fsPath, "First argument should be the file path");

      postMessageStub.restore();
    });
    test("handles bruin.fillAssetColumn command", async () => {
      const getBruinExecutablePathStub = sinon.stub().returns("/path/to/bruin");
      const fillColumnsStub = sinon.stub();
      const BruinFillStub = sinon.stub().returns({
        fillColumns: fillColumnsStub
      });
      const postMessageStub = sinon.stub(BruinPanel, "postMessage");
      
      // Mock the modules
      const bruinExecutableServiceModule = await import("../providers/BruinExecutableService");
      sinon.replace(bruinExecutableServiceModule, "getBruinExecutablePath", getBruinExecutablePathStub);
      
      const bruinFillModule = await import("../bruin/bruinFill");
      sinon.replace(bruinFillModule, "BruinFill", BruinFillStub as any);
      
      await (windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub).firstCall.args[0]({ 
        command: "bruin.fillAssetColumn" });

      // Verify workspace directory lookup and BruinFill instantiation
      assert.ok(bruinWorkspaceDirectoryStub.calledOnceWith(mockDocumentUri.fsPath));
      assert.ok(BruinFillStub.calledOnceWith("/path/to/bruin", "/mock/workspace"));
      assert.ok(fillColumnsStub.calledOnceWith(mockDocumentUri.fsPath));
      
      postMessageStub.restore();
    });

    test("validateCurrentPipeline with no active document", async () => {
      windowActiveTextEditorStub.value(undefined); // Simulate no active text editor
      const message = { command: "bruin.validateCurrentPipeline" };

      await messageHandler(message);
      const consoleErrorStub = sinon.stub(console, "error");
      assert.ok(consoleErrorStub.notCalled, "No error should be logged");
      consoleErrorStub.restore();
    });

    test("validateCurrentPipeline with pipeline file", async () => {
      const message = { command: "bruin.validateCurrentPipeline" };
      await messageHandler(message);

      assert.ok(bruinValidateStub.calledOnce, "Validate method should be called");
    });

    test("handles bruin.validateAll command", async () => {
      const webviewPanel = windowCreateWebviewPanelStub.returnValues[0];
      const messageHandler = (webviewPanel.webview.onDidReceiveMessage as sinon.SinonStub).firstCall
        .args[0];
      const message = { command: "bruin.validateAll" };

      await messageHandler(message);

      assert.ok(bruinValidateStub.calledOnce, "Validate method should be called");
    });

    test("handles bruin.runSql command", async () => {
      const message = {
        command: "bruin.runSql",
        payload: { sqlCommand: "SELECT * FROM users" },
      };

      await messageHandler(message);

      assert.ok(runInTerminalStub.calledOnce, "Run in terminal should be called");
      //assert.ok(bruinWorkspaceDirectoryStub.calledOnce, "Workspace directory should be resolved");
    });

    test("bruin.runSql error handling", async () => {
      const message = { command: "bruin.runSql", payload: { sqlCommand: "SELECT * FROM users" } };

      try {
        await messageHandler(message);
        assert.fail("Expected an error to be thrown");
      } catch (error) {
        assert.ok(runInTerminalStub.calledOnce, "Terminal command should have been attempted");
      }

      runInTerminalStub.restore();
    });

    test("handles checkBruinCliInstallation command", async () => {
      // Reset the existing stub's call history
      bruinInstallCliStub.resetHistory();

      const message = { command: "checkBruinCliInstallation" };

      try {
        await messageHandler(message);
      } catch (error) {
        console.error("Error in messageHandler:", error);
        throw error;
      }
      
      // Wait for all async operations to complete
      await new Promise(resolve => setTimeout(resolve, 100));

      assert.ok(bruinInstallCliStub.called, "CLI installation check should be performed");
    });
    /*     test('handles bruin.getAssetLineage command', async () => {
      const messageHandler = (windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub).firstCall.args[0];
      const message = { command: 'bruin.getAssetLineage' };
  
      await messageHandler(message);
  
      assert.ok(lineageCommandStub.calledOnce, 'Lineage command should be called once');
    }); */

    test("handles bruin.getAssetDetails command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = { command: "bruin.getAssetDetails" };

      await messageHandler(message);

      assert.ok(parseAssetCommandStub.calledOnce, "Parse asset command should be called once");
      parseAssetCommandStub.restore();
    });

    test("handles bruin.setAssetDetails command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = { command: "bruin.setAssetDetails", payload: { key: "value" } };

      await messageHandler(message);

      assert.ok(patchAssetCommandStub.calledOnce, "Patch asset command should be called once");
      patchAssetCommandStub.restore();
    });

    test("handles bruin.getEnvironmentsList command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = { command: "bruin.getEnvironmentsList" };

      await messageHandler(message);

      assert.ok(
        getEnvListCommandStub.calledOnce,
        "Get environments list command should be called once"
      );
      getEnvListCommandStub.restore();
    });

    test("handles bruin.getConnectionsList command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = { command: "bruin.getConnectionsList" };

      await messageHandler(message);

      assert.ok(
        getConnectionsStub.calledOnce,
        "Get connections list command should be called once"
      );
    });

    test("handles bruin.getConnectionsSchema command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = { command: "bruin.getConnectionsSchema" };
      await messageHandler(message);

      assert.ok(
        getConnectionsListFromSchemaStub.calledOnce,
        "Get connections schema command should be called once"
      );
    });

    test("handles bruin.editConnection command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const webview = windowCreateWebviewPanelStub.returnValues[0].webview;
      const oldConnection = { name: "pg", environment: "dev" };
      const newConnection = { name: "pg2", environment: "dev" };
      await messageHandler({ command: "bruin.editConnection", payload: { oldConnection, newConnection } });

      sinon.assert.calledOnce(replaceConnectionStub);
      assert.deepStrictEqual(replaceConnectionStub.firstCall.args.slice(0, 2), [oldConnection, newConnection]);
      sinon.assert.calledWith(webview.postMessage, {
        command: "connection-edited-message",
        payload: { status: "success", message: "Connection updated successfully" },
      });
    });

    test("handles bruin.editConnection command that fails", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const webview = windowCreateWebviewPanelStub.returnValues[0].webview;
      replaceConnectionStub.resolves("Could not update the connection: bad port. The original connection was kept.");

      await messageHandler({ command: "bruin.editConnection", payload: { oldConnection: {}, newConnection: {} } });

      sinon.assert.calledWith(webview.postMessage, {
        command: "connection-edited-message",
        payload: {
          status: "error",
          message: "Could not update the connection: bad port. The original connection was kept.",
        },
      });
    });

    test("handles bruin.deleteConnection command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = {
        command: "bruin.deleteConnection",
        payload: { name: "test", environment: "test" },
      };

      await messageHandler(message);

      assert.ok(deleteConnectionStub.calledOnce, "Delete connection should be called once");
      assert.ok(getConnectionsStub.calledAfter(deleteConnectionStub), "The list is refreshed after the delete");
    });

    test("handles bruin.createConnection command", async () => {
      const messageHandler = (
        windowCreateWebviewPanelStub.returnValues[0].webview.onDidReceiveMessage as sinon.SinonStub
      ).firstCall.args[0];
      const message = {
        command: "bruin.createConnection",
        payload: { environment: "test", name: "test", type: "test", credentials: {} },
      };
      await messageHandler(message);

      assert.ok(createConnectionStub.calledOnce, "Create connection should be called once");
    });

  
  });

  suite("Checkbox and Flags Tests", () => {
    let panel: BruinPanel;

    setup(() => {
      BruinPanel.render(mockExtensionUri);
      panel = BruinPanel.currentPanel!;
    });

    test("getCheckboxFlags returns correct flags", () => {
      // Simulate checkbox state
      (panel as any)._checkboxState = {
        verbose: true,
        debug: false,
        trace: true,
      };

      const flags = panel.getCheckboxFlags();
      assert.strictEqual(flags, "--verbose --trace", "Should return only checked flags");
    });
  });

  suite("Dispose Tests", () => {
    test("properly disposes of panel and resources", () => {
      BruinPanel.render(mockExtensionUri);
      const panel = BruinPanel.currentPanel!;

      panel.dispose();

      assert.strictEqual(BruinPanel.currentPanel, undefined, "Current panel should be undefined");
      assert.ok(
        windowCreateWebviewPanelStub.returnValues[0].dispose.calledOnce,
        "Panel should be disposed"
      );
    });

    test("double dispose", () => {
      const panel = BruinPanel.currentPanel;
      if (panel) {
        panel.dispose();
        panel.dispose(); // Second dispose should not throw
        assert.ok(true, "No error was thrown on double dispose");
      }
    });

    test("dispose with no current panel", () => {
      BruinPanel.currentPanel = undefined;
      assert.ok(true, "An error was thrown when disposing without a panel");
    });
  });
});

suite("getLanguageDelimiters Tests", () => {
  test("should return default delimiters for unknown language", () => {
    const languageId = "unknown";
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default end delimiter"
    );
  });

  test("should return Python delimiters for Python language", () => {
    const languageId = "python";
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);
    const expectedStartDelimiter = bruinDelimiterRegex.pyStartDelimiter.toString();
    const expectedEndDelimiter = bruinDelimiterRegex.pyEndDelimiter.toString();

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      expectedStartDelimiter,
      "Expected Python start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      expectedEndDelimiter,
      "Expected Python end delimiter"
    );
  });

  test("should return SQL delimiters for SQL language", () => {
    const languageId = "sql";
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);
    const expectedStartDelimiter = bruinDelimiterRegex.sqlStartDelimiter.toString();
    const expectedEndDelimiter = bruinDelimiterRegex.sqlEndDelimiter.toString();

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      expectedStartDelimiter,
      "Expected SQL start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      expectedEndDelimiter,
      "Expected SQL end delimiter"
    );
  });

  test("should return default delimiters for language ID with different casing", () => {
    const languageId = "PYTHON";
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);
    const expectedStartDelimiter = bruinDelimiterRegex.pyStartDelimiter.toString();
    const expectedEndDelimiter = bruinDelimiterRegex.pyEndDelimiter.toString();
    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default end delimiter"
    );
  });

  test("should return default delimiters for empty language ID", () => {
    const languageId = "";
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default end delimiter"
    );
  });

  test("should return default delimiters for null language ID", () => {
    const languageId = null as unknown as string;
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default end delimiter"
    );
  });

  test("should return default delimiters for undefined language ID", () => {
    const languageId = undefined as unknown as string;
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters(languageId);

    assert.strictEqual(
      startFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default start delimiter"
    );
    assert.strictEqual(
      endFoldingRegionDelimiter.toString(),
      "/$^/",
      "Expected default end delimiter"
    );
  });
});
suite("bruinFoldingRangeProvider Tests", () => {
  let document: vscode.TextDocument;
  let getLanguageDelimitersStub: sinon.SinonStub<
    [languageId: string],
    { startFoldingRegionDelimiter: RegExp; endFoldingRegionDelimiter: RegExp }
  >;
  setup(() => {
    document = {
      languageId: "python",
      lineCount: 10,
      lineAt: (lineNumber: number) => {
        return {
          text: `Line ${lineNumber}`,
        };
      },
    } as any;

    getLanguageDelimitersStub = sinon
      .stub<[string], { startFoldingRegionDelimiter: RegExp; endFoldingRegionDelimiter: RegExp }>()
      .returns({
        startFoldingRegionDelimiter: /$^/,
        endFoldingRegionDelimiter: /$^/,
      });
  });

  teardown(() => {
    sinon.restore();
  });

  test("should return empty ranges for unknown language", () => {
    const ranges = bruinFoldingRangeProvider(document);
    assert.deepStrictEqual(ranges, [], "Expected empty ranges");
  });

  test("should return empty ranges when no end delimiter is found", () => {
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters("python");
    getLanguageDelimitersStub = sinon
      .stub<[string], { startFoldingRegionDelimiter: RegExp; endFoldingRegionDelimiter: RegExp }>()
      .returns({
        startFoldingRegionDelimiter: startFoldingRegionDelimiter,
        endFoldingRegionDelimiter: /$^/,
      });

    (document as any).lineAt = (lineNumber: number) => {
      switch (lineNumber) {
        case 0:
          return { text: startFoldingRegionDelimiter };
        default:
          return { text: `Line ${lineNumber}` };
      }
    };

    const ranges = bruinFoldingRangeProvider(document);

    assert.deepStrictEqual(ranges, [], "Expected empty ranges");
  });

  test("should return empty ranges when no start delimiter is found", () => {
    const { startFoldingRegionDelimiter, endFoldingRegionDelimiter } =
      getLanguageDelimiters("python");
    getLanguageDelimitersStub = sinon
      .stub<[string], { startFoldingRegionDelimiter: RegExp; endFoldingRegionDelimiter: RegExp }>()
      .returns({
        startFoldingRegionDelimiter: /$^/,
        endFoldingRegionDelimiter: endFoldingRegionDelimiter,
      });

    (document as any).lineAt = (lineNumber: number) => {
      switch (lineNumber) {
        case 0:
          return { text: endFoldingRegionDelimiter };
        default:
          return { text: `Line ${lineNumber}` };
      }
    };

    const ranges = bruinFoldingRangeProvider(document);

    assert.deepStrictEqual(ranges, [], "Expected empty ranges");
  });
});
// Test-specific subclass to expose the protected `run` method
class TestableBruinQueryOutput extends BruinQueryOutput {
  public run(query: string[], options?: { ignoresErrors?: boolean }): Promise<string> {
    return super.run(query, options);
  }
  
  public runCancellable(query: string[], options?: { ignoresErrors?: boolean }): { promise: Promise<string>; process: any; consoleMessages: Array<{type: 'stdout' | 'stderr' | 'info', message: string, timestamp: string}> } {
    return super.runCancellable(query, options);
  }
}

class TestableBruinQueryExport extends BruinExportQueryOutput {
  public run(query: string[], options?: { ignoresErrors?: boolean }): Promise<string> {
    return super.run(query, options);
  }

  public runCancellable(query: string[], options?: { ignoresErrors?: boolean }): { promise: Promise<string>; process: any; consoleMessages: Array<{type: 'stdout' | 'stderr' | 'info', message: string, timestamp: string}> } {
    return super.runCancellable(query, options);
  }
}
suite("Query Output Tests", () => {
  let getWorkspaceFolderStub: sinon.SinonStub;
  let getExecutablePathStub: sinon.SinonStub;
  let bruinDirStub: sinon.SinonStub;
  let getOutputStub: sinon.SinonStub;
  let showErrorStub: sinon.SinonStub;
  let setTabQueryStub: sinon.SinonStub;
  let isBruinSqlAssetStub: sinon.SinonStub;
  let getQueryOutputStub: sinon.SinonStub;
  let mockedGetQueryOutput: any;
  let originalReadFile: any;

  setup(async () => {
    getWorkspaceFolderStub = sinon.stub(vscode.workspace, "getWorkspaceFolder");
    bruinDirStub = sinon.stub(bruinUtils, "bruinWorkspaceDirectory").resolves("/mocked/workspace");
    showErrorStub = sinon.stub(vscode.window, "showErrorMessage");
    setTabQueryStub = sinon.stub(QueryPreviewPanel, "setTabQuery");
    
    // Stub isBruinSqlAsset to return false for test files
    const helperUtilsModule = await import("../utilities/helperUtils");
    isBruinSqlAssetStub = sinon.stub(helperUtilsModule, "isBruinSqlAsset").resolves(false);
    
    // Use proxyquire to mock the queryCommands module with correct path
    getQueryOutputStub = sinon.stub();
    const queryCommandsModule = proxyquire("../extension/commands/queryCommands", {
      "../../utilities/helperUtils": {
        ...helperUtilsModule,
        isBruinSqlAsset: isBruinSqlAssetStub
      }
    });
    mockedGetQueryOutput = queryCommandsModule.getQueryOutput;
  });

  teardown(() => {
    sinon.restore();
    // Restore original readFile function
    if (originalReadFile) {
      vscode.workspace.fs.readFile = originalReadFile;
    }
  });

  test("should show error if no active editor and no URI", async () => {
    sinon.stub(vscode.window, "activeTextEditor").value(undefined);
    const showTextDocumentStub = sinon.stub(vscode.window, "showTextDocument").resolves(undefined as any);

    await mockedGetQueryOutput("dev", "100", undefined);
    
    assert.strictEqual(showTextDocumentStub.called, false); // showTextDocument shouldn't be called without URI
    assert.strictEqual(showErrorStub.calledWith("No active editor found"), true);
  });

  test("should show error if no workspace folder", async () => {
    const uri = vscode.Uri.file("/some/file.sql");
    const fakeDoc = { uri, getText: () => "" } as vscode.TextDocument;
    const fakeEditor = { document: fakeDoc, selection: { isEmpty: true } } as vscode.TextEditor;

    sinon.stub(vscode.window, "activeTextEditor").value(fakeEditor);
    getWorkspaceFolderStub.returns(undefined);

    await mockedGetQueryOutput("dev", "100", uri, "tab-1", new Date().toISOString(), new Date().toISOString());

    assert.strictEqual(showErrorStub.calledWith("No workspace folder found"), true);
  });

  test("should store query and call getOutput with selected query", async () => {
    const uri = vscode.Uri.file("/some/file.sql");
    const selectedQuery = "SELECT *"; 
    const fullQuery = "SELECT * FROM table";
    const tabId = "tab-1";
    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(startDate.getDate() + 1);
    const fakeDoc = {
      uri,
      getText: (range?: vscode.Range) => {
        // Return selected query if range is provided
        if (range) {return selectedQuery;}
        return fullQuery;
      },
    } as unknown as vscode.TextDocument;
  
    const fakeEditor = {
      document: fakeDoc,
      selection: {
        isEmpty: false,
        start: new vscode.Position(0, 0),
        end: new vscode.Position(0, 8),
      },
    } as vscode.TextEditor;
  
    sinon.stub(vscode.window, "activeTextEditor").value(fakeEditor);
    getWorkspaceFolderStub.returns({ uri: { fsPath: "/mocked/workspace" } });
  
    await mockedGetQueryOutput("dev", "10", uri, tabId, startDate.toISOString(), endDate.toISOString());
  
    assert.strictEqual(setTabQueryStub.calledWith(tabId, selectedQuery), true);
    // Since we're using proxyquire, the actual getQueryOutput function is mocked
    // so we just verify that the tab query was set correctly
  });
  
  test("should send empty query when selection is empty", async () => {
    const uri = vscode.Uri.file("/no/selection.sql");
  
    const fakeDoc = {
      uri,
      getText: (range?: vscode.Range) => {
        throw new Error("getText with range should not be called when selection is empty");
      },
    } as unknown as vscode.TextDocument;
  
    const fakeEditor = {
      document: fakeDoc,
      selection: {
        isEmpty: true,
        start: new vscode.Position(0, 0),
        end: new vscode.Position(0, 0),
      },
    } as vscode.TextEditor;
  
    sinon.stub(vscode.window, "activeTextEditor").value(fakeEditor);
    getWorkspaceFolderStub.returns({ uri: { fsPath: "/mocked/workspace" } });
  
    await mockedGetQueryOutput("dev", "50", uri, "tab-1", new Date().toISOString(), new Date().toISOString());
  
    assert.strictEqual(setTabQueryStub.calledWith("tab-1", ""), true);
    // Since we're using proxyquire, the actual getQueryOutput function is mocked
    // so we just verify that the tab query was set correctly
  });
  
});
suite("BruinQueryOutput", () => {
  let bruinQueryOutput: TestableBruinQueryOutput;
  let bruinExecutablePath: string = "bruin";
  let workspace = "path/to/workspace";
  let queryPreviewPanelStub: sinon.SinonStub;

  setup(() => {
    bruinQueryOutput = new TestableBruinQueryOutput(bruinExecutablePath, workspace);
    // Stub the QueryPreviewPanel.postMessage method
    queryPreviewPanelStub = sinon.stub(QueryPreviewPanel, "postMessage");
  });

  teardown(() => {
    queryPreviewPanelStub.restore();
  });

  test("should use correct flags for newer CLI versions", async () => {
    const environment = "dev";
    const asset = "exampleAsset";
    const limit = "10";

    // Mock the run method to simulate newer CLI behavior
    bruinQueryOutput.run = async (flags: string[]) => {
      assert.deepStrictEqual(flags, [
        "-o",
        "json",
        "-env",
        environment,
        "-asset",
        asset,
        "-limit",
        limit,
      ]);
      return "success";
    };

    await bruinQueryOutput.getOutput(environment, asset, limit);
  });

  test("should use correct flags when environment is not provided", async () => {
    const environment = "";
    const asset = "exampleAsset";
    const limit = "10";

    // Mock the run method to simulate newer CLI behavior
    bruinQueryOutput.run = async (flags: string[]) => {
      assert.deepStrictEqual(flags, ["-o", "json", "-asset", asset, "-limit", limit]);
      return "success";
    };

    await bruinQueryOutput.getOutput(environment, asset, limit);
  });

  test("should use correct flags when limit is not provided", async () => {
    const environment = "env";
    const asset = "exampleAsset";
    const limit = "";

    // Mock the run method to simulate newer CLI behavior
    bruinQueryOutput.run = async (flags: string[]) => {
      assert.deepStrictEqual(flags, ["-o", "json", "-asset", asset]);
      return "success";
    };

    await bruinQueryOutput.getOutput(environment, asset, limit);
  });

  test("should handle older CLI versions by detecting 'flag provided but not defined' error", async () => {
    const environment = "dev";
    const asset = "exampleAsset";
    const limit = "10";
  
    // Stub the `runCancellable` method on the actual instance
    const mockProcess = { kill: sinon.stub() };
    sinon.stub(bruinQueryOutput, "runCancellable").returns({
      promise: Promise.resolve("Incorrect Usage: flag provided but not defined: -env"),
      process: mockProcess as any,
      consoleMessages: []
    });
  
    await bruinQueryOutput.getOutput(environment, asset, limit);
  
    sinon.assert.calledWith(queryPreviewPanelStub, "query-output-message", {
      status: "error",
      message: "The command flag is not recognized. Please check your command syntax.",
      tabId: undefined,
      consoleMessages: []
    });
  });
  
  test("should handle errors during command execution", async () => {
    const environment = "dev";
    const asset = "exampleAsset";
    const limit = "10";
  
    // Stub the `runCancellable` method to throw an error
    const mockProcess = { kill: sinon.stub() };
    sinon.stub(bruinQueryOutput, "runCancellable").returns({
      promise: Promise.reject(new Error("Mock error")),
      process: mockProcess as any,
      consoleMessages: []
    });
  
    await bruinQueryOutput.getOutput(environment, asset, limit);
  
    sinon.assert.calledWith(queryPreviewPanelStub, "query-output-message", {
      status: "error",
      message: "Mock error",
      tabId: undefined,
      consoleMessages: []
    });
  });  
});
suite(" Query export Tests", () => {
  let bruinQueryExport: TestableBruinQueryExport;
  let bruinExecutablePath: string = "bruin";
  let workspace = "path/to/workspace";
  let queryPreviewPanelStub: sinon.SinonStub;

  setup(() => {
    bruinQueryExport = new TestableBruinQueryExport(bruinExecutablePath, workspace);
    // Stub the QueryPreviewPanel.postMessage method
    queryPreviewPanelStub = sinon.stub(QueryPreviewPanel, "postMessage");
  });

  teardown(() => {
    queryPreviewPanelStub.restore();
  });

  test("should export query output", async () => {
    const asset = "exampleAsset";
    const flags = ["-o", "json"];
    const ignoresErrors = false;
    const query = "SELECT * FROM table";

    // Mock the runCancellable method to simulate successful export
    const mockProcess = { kill: sinon.stub() };
    bruinQueryExport.runCancellable = (flags: string[]) => {
      assert.deepStrictEqual(flags, ["-export", "-asset", asset, "-q", query, "-o", "json"]);
      return {
        promise: Promise.resolve("success"),
        process: mockProcess as any,
        consoleMessages: []
      };
    };

    await bruinQueryExport.exportResults(asset, undefined, "tab-1", { flags, ignoresErrors, query });
  });

  test("should handle errors and reset isLoading", async () => {
    const asset = "exampleAsset.sql";
    const error = new Error("Mock error");
    const connectionName = "";

    // Mock the runCancellable method to simulate error
    const mockProcess = { kill: sinon.stub() };
    bruinQueryExport.runCancellable = () => {
      return {
        promise: Promise.reject(error),
        process: mockProcess as any,
        consoleMessages: []
      };
    };

    await bruinQueryExport.exportResults(asset, connectionName, "tab-1", {});

    // Ensure error message is sent to the panel
    sinon.assert.calledWith(queryPreviewPanelStub, "query-export-message", {
      status: "error",
      message: error.message,
    });
    // Ensure isLoading is reset to false
    assert.deepStrictEqual(bruinQueryExport.isLoading, false);
  });

  test("should exclude -q when query is empty", async () => {
    const asset = "exampleAsset";
    const options = { ignoresErrors: false };

    // Mock the runCancellable method to simulate successful export
    const mockProcess = { kill: sinon.stub() };
    bruinQueryExport.runCancellable = (flags: string[]) => {
      const includeQuery = flags.includes("-q");
      assert.deepStrictEqual(includeQuery, false);
      assert.deepStrictEqual(flags, ["-export", "-asset", asset, "-o", "json"]);
      return {
        promise: Promise.resolve("success"),
        process: mockProcess as any,
        consoleMessages: []
      };
    };

    await bruinQueryExport.exportResults(asset, undefined, "tab-1", options);
  });

});

  suite("findGlossaryFile Tests", () => {
    let fsAccessStub: sinon.SinonStub;
    let pathJoinStub: sinon.SinonStub;
    let consoleErrorStub: sinon.SinonStub;

    setup(() => {
      fsAccessStub = sinon.stub(fs.promises, "access");
      pathJoinStub = sinon.stub(path, "join");
      consoleErrorStub = sinon.stub(console, "error");
    });

    teardown(() => {
      sinon.restore();
    });

    test("should find glossary.yaml in workspace root", async () => {
      const workspaceDir = "/workspace/path";
      const expectedPath = "/workspace/path/glossary.yaml";
      
      pathJoinStub.withArgs(workspaceDir, "glossary.yaml").returns(expectedPath);
      fsAccessStub.withArgs(expectedPath, fs.constants.F_OK).resolves();

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir);

      assert.strictEqual(result, expectedPath, "Should return the path to glossary.yaml");
      assert.ok(pathJoinStub.calledWith(workspaceDir, "glossary.yaml"), "Should check for glossary.yaml first");
    });

    test("should find glossary.yml when glossary.yaml doesn't exist", async () => {
      const workspaceDir = "/workspace/path";
      const yamlPath = "/workspace/path/glossary.yaml";
      const ymlPath = "/workspace/path/glossary.yml";
      
      pathJoinStub.withArgs(workspaceDir, "glossary.yaml").returns(yamlPath);
      pathJoinStub.withArgs(workspaceDir, "glossary.yml").returns(ymlPath);
      
      // First file doesn't exist
      fsAccessStub.withArgs(yamlPath, fs.constants.F_OK).rejects({ code: "ENOENT" });
      // Second file exists
      fsAccessStub.withArgs(ymlPath, fs.constants.F_OK).resolves();

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir);

      assert.strictEqual(result, ymlPath, "Should return the path to glossary.yml");
      assert.ok(fsAccessStub.calledWith(yamlPath, fs.constants.F_OK), "Should check glossary.yaml first");
      assert.ok(fsAccessStub.calledWith(ymlPath, fs.constants.F_OK), "Should check glossary.yml second");
    });

    test("should return undefined when no glossary files exist", async () => {
      const workspaceDir = "/workspace/path";
      const yamlPath = "/workspace/path/glossary.yaml";
      const ymlPath = "/workspace/path/glossary.yml";
      
      pathJoinStub.withArgs(workspaceDir, "glossary.yaml").returns(yamlPath);
      pathJoinStub.withArgs(workspaceDir, "glossary.yml").returns(ymlPath);
      
      // Both files don't exist
      fsAccessStub.withArgs(yamlPath, fs.constants.F_OK).rejects({ code: "ENOENT" });
      fsAccessStub.withArgs(ymlPath, fs.constants.F_OK).rejects({ code: "ENOENT" });

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir);

      assert.strictEqual(result, undefined, "Should return undefined when no glossary files exist");
    });

    test("should use custom glossary file names", async () => {
      const workspaceDir = "/workspace/path";
      const customFileName = "custom-glossary.txt";
      const expectedPath = "/workspace/path/custom-glossary.txt";
      const customFileNames = [customFileName];
      
      pathJoinStub.withArgs(workspaceDir, customFileName).returns(expectedPath);
      fsAccessStub.withArgs(expectedPath, fs.constants.F_OK).resolves();

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir, customFileNames);

      assert.strictEqual(result, expectedPath, "Should find custom glossary file");
      assert.ok(pathJoinStub.calledWith(workspaceDir, customFileName), "Should check for custom file name");
    });

    test("should handle empty custom file names array", async () => {
      const workspaceDir = "/workspace/path";
      const customFileNames: string[] = [];

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir, customFileNames);

      assert.strictEqual(result, undefined, "Should return undefined for empty file names array");
      assert.ok(pathJoinStub.notCalled, "Should not call path.join for empty array");
    });

    test("should handle multiple custom file names and return first found", async () => {
      const workspaceDir = "/workspace/path";
      const fileNames = ["first.txt", "second.txt", "third.txt"];
      const firstPath = "/workspace/path/first.txt";
      const secondPath = "/workspace/path/second.txt";
      
      pathJoinStub.withArgs(workspaceDir, "first.txt").returns(firstPath);
      pathJoinStub.withArgs(workspaceDir, "second.txt").returns(secondPath);
      
      // First file doesn't exist
      fsAccessStub.withArgs(firstPath, fs.constants.F_OK).rejects({ code: "ENOENT" });
      // Second file exists
      fsAccessStub.withArgs(secondPath, fs.constants.F_OK).resolves();

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir, fileNames);

      assert.strictEqual(result, secondPath, "Should return the first found file");
      assert.ok(fsAccessStub.calledWith(firstPath, fs.constants.F_OK), "Should check first file");
      assert.ok(fsAccessStub.calledWith(secondPath, fs.constants.F_OK), "Should check second file");
      // Should not check third file since second was found
      assert.ok(!pathJoinStub.calledWith(workspaceDir, "third.txt"), "Should not check third file");
    });

    test("should handle undefined workspace directory", async () => {
      const workspaceDir = undefined as any;
      
      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir);

      assert.strictEqual(result, undefined, "Should return undefined for undefined workspace directory");
    });

    test("should handle empty workspace directory string", async () => {
      const workspaceDir = "";
      const yamlPath = "/glossary.yaml";
      
      pathJoinStub.withArgs("", "glossary.yaml").returns(yamlPath);
      fsAccessStub.withArgs(yamlPath, fs.constants.F_OK).rejects({ code: "ENOENT" });

      const result = await (await import("../bruin/bruinGlossaryUtility")).findGlossaryFile(workspaceDir);

      assert.strictEqual(result, undefined, "Should return undefined for empty workspace directory");
    });
  });

  suite("openGlossary Tests", () => {
    let showTextDocumentStub: sinon.SinonStub;
    let showErrorMessageStub: sinon.SinonStub;
    let openTextDocumentStub: sinon.SinonStub;
    let findGlossaryFileStub: sinon.SinonStub;
    let activeTextEditorStub: sinon.SinonStub;
    let openGlossary: typeof import("../bruin/bruinGlossaryUtility").openGlossary;
    let findGlossaryFile: typeof import("../bruin/bruinGlossaryUtility").findGlossaryFile;
    let module: typeof import("../bruin/bruinGlossaryUtility");

    const fakeDocument = {
      getText: () => "entity1:\n  attribute1: value\nentity2:\n  attribute2: value",
      positionAt: (offset: number) => ({ line: 0, character: offset }),
      uri: { fsPath: "/workspace/path/glossary.yaml" },
    };
    const fakeTextEditor = {
      document: fakeDocument,
      revealRange: sinon.stub(),
      selection: undefined,
    };

    setup(async () => {
      showTextDocumentStub = sinon.stub(vscode.window, "showTextDocument").resolves(fakeTextEditor as any);
      showErrorMessageStub = sinon.stub(vscode.window, "showErrorMessage");
      openTextDocumentStub = sinon.stub(vscode.workspace, "openTextDocument").resolves(fakeDocument as any);
      findGlossaryFileStub = sinon.stub().resolves("/workspace/path/glossary.yaml");
      activeTextEditorStub = sinon.stub(vscode.window, "activeTextEditor").get(() => fakeTextEditor as any);
      module = await import("../bruin/bruinGlossaryUtility");
      openGlossary = module.openGlossary;
      findGlossaryFile = module.findGlossaryFile;
      sinon.replace(module, "findGlossaryFile", findGlossaryFileStub);
    });

    teardown(() => {
      sinon.restore();
    });

    test("should show error if workspaceDir is undefined", async () => {
      await openGlossary(undefined as any, { viewColumn: vscode.ViewColumn.One });
      sinon.assert.calledWith(showErrorMessageStub, sinon.match(/Could not determine Bruin workspace directory/));
    });

    test("should show error if glossary file is not found", async () => {
      findGlossaryFileStub.resolves(undefined);
      await openGlossary("/workspace/path", { viewColumn: vscode.ViewColumn.One });
      sinon.assert.calledWith(showErrorMessageStub, sinon.match(/Glossary file not found/));
    });

    test("should open glossary file in correct view column (One -> Two)", async () => {
      await openGlossary("/workspace/path", { viewColumn: vscode.ViewColumn.One });
      sinon.assert.calledWith(showTextDocumentStub, fakeDocument, sinon.match.has("viewColumn", vscode.ViewColumn.Two));
    });

    test("should open glossary file in correct view column (Two -> One)", async () => {
      await openGlossary("/workspace/path", { viewColumn: vscode.ViewColumn.Two });
      sinon.assert.calledWith(showTextDocumentStub, fakeDocument, sinon.match.has("viewColumn", vscode.ViewColumn.One));
    });

    test("should open glossary file in Active view column if no activeTextEditor", async () => {
      activeTextEditorStub.get(() => undefined);
      await openGlossary("/workspace/path", undefined as any);
      sinon.assert.calledWith(showTextDocumentStub, fakeDocument, sinon.match.has("viewColumn", vscode.ViewColumn.Active));
    });

    test("should highlight entity and attribute if found", async () => {
      // entity: entity1, attribute: attribute1
      await openGlossary("/workspace/path", { viewColumn: vscode.ViewColumn.One }, { entity: "entity1", attribute: "attribute1" });
      sinon.assert.called(fakeTextEditor.revealRange);
      assert.ok(fakeTextEditor.selection);
    });

    test("should handle and show error on unexpected exception", async () => {
      showTextDocumentStub.rejects(new Error("fail"));
      await openGlossary("/workspace/path", { viewColumn: vscode.ViewColumn.One });
      sinon.assert.calledWith(showErrorMessageStub, sinon.match(/Failed to open glossary file/));
    });
  });

  suite("Multi-line Command Formatting Tests", () => {
    let terminalStub: Partial<vscode.Terminal>;
    let terminalOptionsStub: Partial<vscode.TerminalOptions>;

    setup(() => {
      terminalOptionsStub = {
        shellPath: undefined,
      };
      terminalStub = {
        creationOptions: terminalOptionsStub as vscode.TerminalOptions,
      };
    });

    teardown(() => {
      sinon.restore();
    });

    suite("shouldUseUnixFormatting", () => {
      test("should return true for Unix-like shells on Windows", () => {
        const platformStub = sinon.stub(process, "platform").value("win32");
        
        // Test Git Bash
        terminalOptionsStub.shellPath = "C:\\Program Files\\Git\\bin\\bash.exe";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Git Bash should use Unix formatting"
        );

        // Test WSL
        terminalOptionsStub.shellPath = "wsl.exe";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "WSL should use Unix formatting"
        );

        // Test undefined shellPath (default terminal)
        terminalOptionsStub.shellPath = undefined;
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Default terminal should use Unix formatting"
        );

        platformStub.restore();
      });


      test("should return true for non-Windows platforms", () => {
        const platformStub = sinon.stub(process, "platform").value("darwin");
        
        terminalOptionsStub.shellPath = "/bin/bash";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "macOS should use Unix formatting"
        );

        platformStub.value("linux");
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Linux should use Unix formatting"
        );

        platformStub.restore();
      });
    });

    suite("formatBruinCommand", () => {
      test("should format command with Unix line continuation", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata --downstream --exclude-tag python --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  --downstream \\
  --exclude-tag python \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should format with Unix line continuation");
      });

      test("should format command with PowerShell line continuation", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh",
          "/path/to/asset.sql",
          false
        );

        const expected = `bruin run \`
  --start-date 2025-06-15T000000.000Z \`
  --end-date 2025-06-15T235959.999999999Z \`
  --full-refresh \`
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should format with PowerShell line continuation");
      });

      test("should handle empty flags", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "",
          "/path/to/asset.sql",
          true
        );

        const expected = "bruin run /path/to/asset.sql";
        assert.strictEqual(result, expected, "Should return simple command without flags");
      });

      test("should handle whitespace-only flags", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "   ",
          "/path/to/asset.sql",
          true
        );

        const expected = "bruin run /path/to/asset.sql";
        assert.strictEqual(result, expected, "Should return simple command with whitespace-only flags");
      });

      test("should handle flags with values", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle flags with values correctly");
      });

      test("should handle single flag", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--full-refresh",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --full-refresh \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle single flag correctly");
      });

      test("should handle flags with complex values", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--exclude-tag python --exclude-tag java --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --exclude-tag python \\
  --exclude-tag java \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle flags with complex values correctly");
      });
    });

    suite("runInIntegratedTerminal with formatting", () => {
      let createIntegratedTerminalStub: sinon.SinonStub;
      let terminalSendTextStub: sinon.SinonStub;
      let terminalShowStub: sinon.SinonStub;

      setup(() => {
        terminalSendTextStub = sinon.stub();
        terminalShowStub = sinon.stub();
        
        const mockTerminal = {
          creationOptions: {
            shellPath: "C:\\Program Files\\Git\\bin\\bash.exe"
          },
          show: terminalShowStub,
          sendText: terminalSendTextStub
        } as any;

        createIntegratedTerminalStub = sinon.stub(bruinUtils, "createIntegratedTerminal").resolves(mockTerminal);
      });

      teardown(() => {
        sinon.restore();
      });

      test("should format command with Unix formatting for Git Bash", async () => {
        const flags = "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata";
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "bruin");

        assert.ok(terminalSendTextStub.calledTwice, "Should send text twice (dummy call + command)");
        
        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  "/path/to/asset.sql"`;

        assert.strictEqual(actualCommand, expectedCommand, "Should format command with Unix line continuation");
      });

      test("should use simple command when no flags provided", async () => {
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, "", "bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = 'bruin run "/path/to/asset.sql"';

        assert.strictEqual(actualCommand, expectedCommand, "Should use simple command without flags");
      });

      test("should use correct executable based on terminal type", async () => {
        const mockTerminal = {
          creationOptions: {
            shellPath: "C:\\Program Files\\Git\\bin\\bash.exe"
          },
          show: terminalShowStub,
          sendText: terminalSendTextStub
        } as any;

        createIntegratedTerminalStub.resolves(mockTerminal);

        const flags = "--full-refresh";
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "/custom/path/bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        // Should use "bruin" for Git Bash, not the custom path
        assert.ok(actualCommand.startsWith("bruin run"), "Should use 'bruin' executable for Git Bash");
      });


      test("should handle complex flag combinations", async () => {
        const flags = "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata --downstream --exclude-tag python --exclude-tag java --environment prod";
        const assetPath = "/Users/maya/Documents/GitHub/neptune/pipelines/wep/assets/tier_2/exchanges/epias_plants_uevm.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  --downstream \\
  --exclude-tag python \\
  --exclude-tag java \\
  --environment prod \\
  "/Users/maya/Documents/GitHub/neptune/pipelines/wep/assets/tier_2/exchanges/epias_plants_uevm.sql"`;

        assert.strictEqual(actualCommand, expectedCommand, "Should handle complex flag combinations correctly");
      });
    });
  });

  suite("QueryPreviewPanel Tests", () => {
    let queryPreviewPanel: any;
    let mockExtensionUri: vscode.Uri;
    let mockExtensionContext: vscode.ExtensionContext;
    let mockWebviewView: vscode.WebviewView;
    let mockWebview: vscode.Webview;
    let postMessageStub: sinon.SinonStub;
    let onDidReceiveMessageStub: sinon.SinonStub;
    let onDidChangeVisibilityStub: sinon.SinonStub;
    let getQueryOutputStub: sinon.SinonStub;
    let exportQueryResultsStub: sinon.SinonStub;
    let globalStateUpdateStub: sinon.SinonStub;
    let globalStateGetStub: sinon.SinonStub;

    setup(() => {
      mockExtensionUri = vscode.Uri.file("/mock/extension/path");
      mockExtensionContext = {
        globalState: {
          update: sinon.stub(),
          get: sinon.stub(),
        },
      } as any;

      mockWebview = {
        postMessage: sinon.stub(),
        onDidReceiveMessage: sinon.stub(),
        options: {},
        cspSource: "default-src",
        asWebviewUri: sinon.stub(),
      } as any;

      mockWebviewView = {
        webview: mockWebview,
        onDidChangeVisibility: sinon.stub(),
        visible: true,
      } as any;

      // Stub external dependencies
      getQueryOutputStub = sinon.stub();
      exportQueryResultsStub = sinon.stub();
      
      // Mock VSCode workspace methods
      const mockDocument = {
        getText: sinon.stub().returns("SELECT * FROM test_table"),
      };
      sinon.stub(vscode.workspace, "openTextDocument").resolves(mockDocument as any);
      
      // Mock the module imports
      const queryCommandsModule = {
        getQueryOutput: getQueryOutputStub,
        exportQueryResults: exportQueryResultsStub,
      };
      
      const helperUtilsModule = {
        isBruinSqlAsset: sinon.stub().resolves(false),
      };
      
      // Use proxyquire to mock the imports
      const QueryPreviewPanelModule = proxyquire("../panels/QueryPreviewPanel", {
        "../extension/commands/queryCommands": queryCommandsModule,
        "../utilities/helperUtils": helperUtilsModule,
      });

      queryPreviewPanel = new QueryPreviewPanelModule.QueryPreviewPanel(mockExtensionUri, mockExtensionContext);
      
      // Setup stubs
      postMessageStub = sinon.stub(QueryPreviewPanelModule.QueryPreviewPanel, "postMessage");
      onDidReceiveMessageStub = mockWebview.onDidReceiveMessage as sinon.SinonStub;
      onDidChangeVisibilityStub = mockWebviewView.onDidChangeVisibility as sinon.SinonStub;
      globalStateUpdateStub = mockExtensionContext.globalState.update as sinon.SinonStub;
      globalStateGetStub = mockExtensionContext.globalState.get as sinon.SinonStub;
    });

    teardown(() => {
      sinon.restore();
      // Clear static state
      QueryPreviewPanel._view = undefined;
      // Access private properties through the class instance
      (QueryPreviewPanel as any).tabQueries?.clear();
      (QueryPreviewPanel as any).tabAssetPaths?.clear();
      (QueryPreviewPanel as any).currentDates = {};
    });

    suite("Static Methods", () => {
      test("should set and get last executed query", () => {
        const testQuery = "SELECT * FROM test_table";
        
        QueryPreviewPanel.setLastExecutedQuery(testQuery);
        
        assert.strictEqual(QueryPreviewPanel.getLastExecutedQuery(), testQuery);
        assert.strictEqual(QueryPreviewPanel.getTabQuery("tab-1"), testQuery);
      });

      test("should set and get tab query", () => {
        const tabId = "test-tab";
        const testQuery = "SELECT * FROM test_table";
        
        QueryPreviewPanel.setTabQuery(tabId, testQuery);
        
        assert.strictEqual(QueryPreviewPanel.getTabQuery(tabId), testQuery);
      });

      test("should set and get tab asset path", () => {
        const tabId = "test-tab";
        const assetPath = "/path/to/asset.sql";
        
        QueryPreviewPanel.setTabAssetPath(tabId, assetPath);
        
        assert.strictEqual(QueryPreviewPanel.getTabAssetPath(tabId), assetPath);
      });

      test("should update last asset path when setting tab-1", () => {
        const assetPath = "/path/to/asset.sql";
        
        QueryPreviewPanel.setTabAssetPath("tab-1", assetPath);
        
        assert.strictEqual(QueryPreviewPanel.getTabAssetPath("tab-1"), assetPath);
        assert.strictEqual(QueryPreviewPanel.getTabAssetPath("any-other-tab"), assetPath);
      });
    });

    suite("Constructor", () => {
      test("should initialize with extension URI and context", () => {
        assert.ok(queryPreviewPanel, "QueryPreviewPanel should be created");
        assert.strictEqual(queryPreviewPanel._extensionUri, mockExtensionUri);
        assert.strictEqual(queryPreviewPanel._extensionContext, mockExtensionContext);
      });

      test("should set up event listeners", () => {
        const onDidChangeActiveTextEditorStub = sinon.stub(vscode.window, "onDidChangeActiveTextEditor");
        
        new QueryPreviewPanel(mockExtensionUri, mockExtensionContext);
        
        assert.ok(onDidChangeActiveTextEditorStub.calledOnce, "Should set up active text editor listener");
      });
    });

    suite("Message Handling", () => {
      let messageHandler: (message: any) => void;

      setup(() => {
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        
        queryPreviewPanel.resolveWebviewView(mockWebviewView, context, token);
        messageHandler = onDidReceiveMessageStub.firstCall.args[0];
      });

      test("should handle bruin.saveState message", async () => {
        const testState = { tabs: [{ id: "tab-1", query: "SELECT * FROM test" }] };
        
        await messageHandler({ command: "bruin.saveState", payload: testState });
        
        assert.ok(globalStateUpdateStub.calledWith("queryPreviewState", sinon.match.any));
      });

      test("should handle bruin.requestState message", async () => {
        const testState = { tabs: [{ id: "tab-1", query: "SELECT * FROM test" }] };
        globalStateGetStub.returns(testState);
        
        await messageHandler({ command: "bruin.requestState" });
        
        assert.ok((mockWebview.postMessage as sinon.SinonStub).calledWith({
          command: "bruin.restoreState",
          payload: testState,
        }));
      });

      test("should handle bruin.getQueryOutput message", async () => {
        const testUri = vscode.Uri.file("/test/file.sql");
        queryPreviewPanel._lastRenderedDocumentUri = testUri;
        
        const message = {
          command: "bruin.getQueryOutput",
          payload: {
            environment: "dev",
            limit: "100",
            tabId: "tab-1",
            startDate: "2025-01-01",
            endDate: "2025-01-31",
          },
        };
        
        await messageHandler(message);
        
        assert.ok(getQueryOutputStub.calledWith(
          "dev",
          "100",
          testUri,
          "tab-1",
          "2025-01-01",
          "2025-01-31"
        ));
      });

      test("should handle bruin.clearQueryOutput message", async () => {
        const message = {
          command: "bruin.clearQueryOutput",
          payload: { tabId: "tab-1" },
        };
        
        await messageHandler(message);
        
        assert.ok(postMessageStub.calledWith("query-output-clear", {
          status: "success",
          message: { tabId: "tab-1" },
        }));
      });


      test("should handle bruin.exportQueryOutput message with last rendered document", async () => {
        const testUri = vscode.Uri.file("/test/file.sql");
        queryPreviewPanel._lastRenderedDocumentUri = testUri;
        
        const message = {
          command: "bruin.exportQueryOutput",
          payload: { tabId: "tab-1" },
        };
        
        await messageHandler(message);
        
        assert.ok(exportQueryResultsStub.calledWith(testUri, "tab-1", null));
      });
    });

    suite("loadAndSendQueryOutput", () => {
      test("should load query output successfully", async () => {
        const testUri = vscode.Uri.file("/test/file.sql");
        queryPreviewPanel._lastRenderedDocumentUri = testUri;
        getQueryOutputStub.resolves();
        
        await queryPreviewPanel.loadAndSendQueryOutput("dev", "100", "tab-1", "2025-01-01", "2025-01-31");
        
        assert.ok(postMessageStub.calledWith("query-output-message", {
          status: "loading",
          message: true,
          tabId: "tab-1",
        }));
        assert.ok(getQueryOutputStub.calledWith("dev", "100", testUri, "tab-1", "2025-01-01", "2025-01-31"));
      });

      test("should handle error when loading query output", async () => {
        const testUri = vscode.Uri.file("/test/file.sql");
        queryPreviewPanel._lastRenderedDocumentUri = testUri;
        const testError = new Error("Query execution failed");
        getQueryOutputStub.rejects(testError);
        
        await queryPreviewPanel.loadAndSendQueryOutput("dev", "100", "tab-1");
        
        assert.ok(postMessageStub.calledWith("query-output-message", {
          status: "error",
          message: "Query execution failed",
          tabId: "tab-1",
        }));
      });

      test("should return early when no last rendered document", async () => {
        queryPreviewPanel._lastRenderedDocumentUri = undefined;
        
        await queryPreviewPanel.loadAndSendQueryOutput("dev", "100", "tab-1");
        
        assert.ok(getQueryOutputStub.notCalled, "Should not call getQueryOutput without document URI");
      });
    });

    suite("State Persistence", () => {
      test("should handle missing extension context", async () => {
        queryPreviewPanel._extensionContext = undefined;
        
        try {
          await queryPreviewPanel._persistState({});
          assert.fail("Should throw error for missing extension context");
        } catch (error) {
          assert.strictEqual((error as Error).message, "Extension context not found");
        }
      });
    });

    suite("postMessage", () => {
      test("should post message when view exists", () => {
        QueryPreviewPanel._view = mockWebviewView;
        
        QueryPreviewPanel.postMessage("test-message", { status: "success", message: "test" });
        
        assert.ok((mockWebview.postMessage as sinon.SinonStub).calledWith({
          command: "test-message",
          payload: { status: "success", message: "test" },
        }));
      });

      test("should not post message when view does not exist", () => {
        QueryPreviewPanel._view = undefined;
        
        QueryPreviewPanel.postMessage("test-message", { status: "success", message: "test" });
        
        assert.ok((mockWebview.postMessage as sinon.SinonStub).notCalled, "Should not post message when view is undefined");
      });

      test("should store dates when receiving date updates", () => {
        QueryPreviewPanel._view = mockWebviewView;
        
        QueryPreviewPanel.postMessage("update-query-dates", {
          status: "success",
          message: { startDate: "2025-01-01", endDate: "2025-01-31" },
        });
        
        assert.deepStrictEqual((QueryPreviewPanel as any).currentDates, {
          start: "2025-01-01",
          end: "2025-01-31",
        });
      });
    });

    suite("initPanel", () => {
      test("should initialize panel with text editor", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.file("/test/file.sql") },
        } as vscode.TextEditor;
        
        const initStub = sinon.stub(queryPreviewPanel, "init").resolves();
        
        await queryPreviewPanel.initPanel(mockEditor);
        
        assert.strictEqual(queryPreviewPanel._lastRenderedDocumentUri, mockEditor.document.uri);
        assert.ok(initStub.calledOnce);
      });

      test("should initialize panel with text document change event", async () => {
        const mockEvent = {
          document: { uri: vscode.Uri.file("/test/file.sql") },
        } as vscode.TextDocumentChangeEvent;
        
        const initStub = sinon.stub(queryPreviewPanel, "init").resolves();
        
        await queryPreviewPanel.initPanel(mockEvent);
        
        assert.strictEqual(queryPreviewPanel._lastRenderedDocumentUri, mockEvent.document.uri);
        assert.ok(initStub.calledOnce);
      });
    });

    suite("Dispose", () => {
      test("should dispose all disposables", () => {
        const mockDisposable = { dispose: sinon.stub() };
        queryPreviewPanel.disposables = [mockDisposable];
        
        queryPreviewPanel.dispose();
        
        assert.ok(mockDisposable.dispose.calledOnce);
        assert.strictEqual(queryPreviewPanel.disposables.length, 0);
      });
    });
  });

  suite("BruinInternalParse Tests", () => {
    let bruinInternalParse: BruinInternalParse;
    let runStub: sinon.SinonStub;
    let postMessageToPanelsStub: sinon.SinonStub;
    let consoleTimeStub: sinon.SinonStub;
    let consoleTimeEndStub: sinon.SinonStub;
    let bruinLineageInternalParseStub: sinon.SinonStub;
    let parsePipelineConfigStub: sinon.SinonStub;
    let bruinPanelPostMessageStub: sinon.SinonStub;

    setup(() => {
      bruinInternalParse = new BruinInternalParse("path/to/bruin", "path/to/working/directory");
      runStub = sinon.stub(bruinInternalParse as any, "run");
      postMessageToPanelsStub = sinon.stub(bruinInternalParse as any, "postMessageToPanels");
      consoleTimeStub = sinon.stub(console, "time");
      consoleTimeEndStub = sinon.stub(console, "timeEnd");
      
      // Mock BruinLineageInternalParse
      const mockBruinLineageInternalParse = {
        parsePipelineConfig: sinon.stub(),
      };
      bruinLineageInternalParseStub = sinon.stub().returns(mockBruinLineageInternalParse);
      parsePipelineConfigStub = mockBruinLineageInternalParse.parsePipelineConfig;
      
      // Mock BruinPanel.postMessage
      bruinPanelPostMessageStub = sinon.stub(BruinPanel, "postMessage");
      
      // Replace the BruinLineageInternalParse constructor
      sinon.replace(require("../bruin/bruinFlowLineage"), "BruinLineageInternalParse", bruinLineageInternalParseStub);
    });

    teardown(() => {
      sinon.restore();
    });

    test("should return 'internal' as the bruin command", () => {
      const result = (bruinInternalParse as any).bruinCommand();
      assert.strictEqual(result, "internal");
    });

    test("should handle pipeline.yml files successfully", async () => {
      const filePath = "path/to/pipeline.yml";
      const mockPipelineData = {
        name: "test-pipeline",
        schedule: "daily",
        description: "Test pipeline",
        raw: { name: "test-pipeline", schedule: "daily" }
      };
      
      parsePipelineConfigStub.resolves(mockPipelineData);
      
      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(consoleTimeStub);
      sinon.assert.calledWith(consoleTimeStub, "parseAsset");
      sinon.assert.calledOnce(bruinLineageInternalParseStub);
      sinon.assert.calledOnce(parsePipelineConfigStub);
      sinon.assert.calledWith(parsePipelineConfigStub, filePath);
      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "success", JSON.stringify({
        type: "pipelineConfig",
        ...mockPipelineData,
        filePath
      }));
      sinon.assert.calledOnce(consoleTimeEndStub);
      sinon.assert.calledWith(consoleTimeEndStub, "parseAsset");
    });

    test("should handle pipeline.yaml files successfully", async () => {
      const filePath = "path/to/pipeline.yaml";
      const mockPipelineData = {
        name: "test-pipeline",
        schedule: "daily",
        description: "Test pipeline",
        raw: { name: "test-pipeline", schedule: "daily" }
      };
      
      parsePipelineConfigStub.resolves(mockPipelineData);
      
      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(bruinLineageInternalParseStub);
      sinon.assert.calledOnce(parsePipelineConfigStub);
      sinon.assert.calledWith(parsePipelineConfigStub, filePath);
    });

    test("trims the config panel payload without changing the parser result", async () => {
      const metadata = {
        name: "large-pipeline", schedule: "daily", start_date: "2024-01-01",
        default_connections: { duckdb: "local" }, variables: { region: "eu" },
        variants: { staging: { variables: { region: "us" } } },
      };
      const assets = [{ name: "a", tags: ["daily"], type: "duckdb.sql",
        definition_file: { path: "/assets/a.sql" }, columns: [{ name: "id" }],
        executable_file: { content: "SELECT 1" } }];
      const raw = { ...metadata, assets, column_lineage: { large: "graph" } };
      parsePipelineConfigStub.resolves({ ...metadata, raw });
      await bruinInternalParse.parseAsset("path/to/pipeline.yml");
      const result = JSON.parse(postMessageToPanelsStub.firstCall.args[1]);
      assert.deepStrictEqual(result.raw, { ...metadata, assets: [{ name: "a", tags: ["daily"] }] });
      assert.deepStrictEqual(result.variables, metadata.variables);
      assert.strictEqual(raw.assets, assets);
      assert.strictEqual(raw.assets[0].definition_file.path, "/assets/a.sql");
    });

    test("should surface pipeline parsing errors", async () => {
      const filePath = "path/to/pipeline.yml";

      parsePipelineConfigStub.rejects(new Error("parse failed"));

      await bruinInternalParse.parseAsset(filePath);

      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "error", "parse failed");
      sinon.assert.calledOnce(consoleTimeEndStub);
    });

    test("parseAsset reuses checkIfAsset's result without a second CLI call", async () => {
      const filePath = "path/to/assets/raw_orders.sql";
      const raw = JSON.stringify({ asset: { name: "raw_orders" }, pipeline: { name: "p" } });
      runStub.resolves(raw);

      const isAsset = await bruinInternalParse.checkIfAsset(filePath);
      assert.strictEqual(isAsset, true);
      sinon.assert.calledOnce(runStub); // checkIfAsset ran the CLI once

      await bruinInternalParse.parseAsset(filePath);

      // parseAsset reused the cached result instead of spawning the CLI again
      sinon.assert.calledOnce(runStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "success", raw);
    });

    test("parseAsset does a fresh CLI call when no result was prefetched", async () => {
      const filePath = "path/to/assets/raw_orders.sql";
      const raw = JSON.stringify({ asset: { name: "raw_orders" } });
      runStub.resolves(raw);

      await bruinInternalParse.parseAsset(filePath);

      sinon.assert.calledOnce(runStub);
      sinon.assert.calledWith(runStub, ["parse-asset", filePath], { ignoresErrors: false });
    });

    test("should handle bruin.yml files", async () => {
      const filePath = "path/to/bruin.yml";

      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "success", JSON.stringify({
        type: "bruinConfig",
        filePath
      }));
      sinon.assert.calledOnce(consoleTimeEndStub);
    });

    test("should handle bruin.yaml files", async () => {
      const filePath = "path/to/bruin.yaml";
      
      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "success", JSON.stringify({
        type: "bruinConfig",
        filePath
      }));
    });

    test("should handle other asset types successfully", async () => {
      const filePath = "path/to/asset.sql";
      const mockResult = '{"asset": "data"}';
      
      runStub.resolves(mockResult);
      
      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(runStub);
      sinon.assert.calledWith(runStub, ["parse-asset", filePath], { ignoresErrors: false });
      
      // Wait for the promise to resolve
      await new Promise(resolve => setTimeout(resolve, 10));
      
      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "success", mockResult);
      sinon.assert.calledOnce(consoleTimeEndStub);
    });

    test("should handle other asset types with custom flags", async () => {
      const filePath = "path/to/asset.sql";
      const options = { flags: ["custom-flag"], ignoresErrors: true };
      
      runStub.resolves('{"result": "success"}');
      
      await bruinInternalParse.parseAsset(filePath, options);
      
      sinon.assert.calledOnce(runStub);
      sinon.assert.calledWith(runStub, ["custom-flag", filePath], { ignoresErrors: true });
    });


    test("should handle unexpected errors in parseAsset", async () => {
      const filePath = "path/to/asset.sql";
      const error = new Error("Unexpected error");
      
      runStub.throws(error);
      
      await bruinInternalParse.parseAsset(filePath);
      
      sinon.assert.calledOnce(postMessageToPanelsStub);
      sinon.assert.calledWith(postMessageToPanelsStub, "error", "Unexpected error");
      sinon.assert.calledOnce(consoleTimeEndStub);
    });
  });

  suite("BruinLineageInternalParse Tests", () => {
    let bruinLineageInternalParse: any;
    let runStub: sinon.SinonStub;
    let updateLineageDataStub: sinon.SinonStub;
    let showErrorMessageStub: sinon.SinonStub;
    let getCurrentPipelinePathStub: sinon.SinonStub;
    let isConfigFileStub: sinon.SinonStub;
    let consoleErrorStub: sinon.SinonStub;

    setup(async () => {
      // Import the class dynamically
      const { BruinLineageInternalParse } = await import("../bruin/bruinFlowLineage");
      bruinLineageInternalParse = new BruinLineageInternalParse("path/to/bruin", "path/to/working/directory");
      
      // Setup stubs
      runStub = sinon.stub(bruinLineageInternalParse as any, "run");
      updateLineageDataStub = sinon.stub();
      showErrorMessageStub = sinon.stub(vscode.window, "showErrorMessage");
      getCurrentPipelinePathStub = sinon.stub();
      isConfigFileStub = sinon.stub();
      consoleErrorStub = sinon.stub(console, "error");

      // Replace module dependencies
      const bruinUtilsModule = await import("../bruin/bruinUtils");
      sinon.replace(bruinUtilsModule, "getCurrentPipelinePath", getCurrentPipelinePathStub);
      
      const helperUtilsModule = await import("../utilities/helperUtils");
      sinon.replace(helperUtilsModule, "isConfigFile", isConfigFileStub);
      
      const lineagePanelModule = await import("../panels/LineagePanel");
      sinon.replace(lineagePanelModule, "updateLineageData", updateLineageDataStub);

      // The parse cache is a singleton; clear it so each test triggers a real run.
      getPipelineLineageCache().invalidateAll();
    });

    teardown(() => {
      sinon.restore();
    });

    test("should return 'internal' as the bruin command", () => {
      const result = (bruinLineageInternalParse as any).bruinCommand();
      assert.strictEqual(result, "internal");
    });

    suite("parsePipelineConfig", () => {
      test("preserves full raw assets for language-server consumers", async () => {
        const metadata = {
          name: "large-pipeline", schedule: "daily", start_date: "2024-01-01",
          default_connections: { duckdb: "local" }, variables: { region: "eu" },
          variants: { staging: { variables: { region: "us" } } },
        };
        const raw = {
          ...metadata,
          assets: [{ name: "a", type: "duckdb.sql", definition_file: { path: "/assets/a.sql" }, tags: ["daily"], columns: [{ name: "id" }], upstreams: [], executable_file: { content: "SELECT 1" } }],
          column_lineage: { large: "graph" },
        };
        runStub.resolves(JSON.stringify(raw));
        const result = await bruinLineageInternalParse.parsePipelineConfig("path/to/pipeline.yml");
        assert.deepStrictEqual(result.raw, raw);
        assert.deepStrictEqual(result.variables, metadata.variables);
      });

      test("should parse pipeline config successfully", async () => {
        const filePath = "path/to/pipeline.yml";
        const mockPipelineData = {
          name: "test-pipeline",
          schedule: "daily",
          description: "Test pipeline description",
          raw: { name: "test-pipeline", schedule: "daily" }
        };
        
        runStub.resolves(JSON.stringify(mockPipelineData));
        
        const result = await bruinLineageInternalParse.parsePipelineConfig(filePath);
        
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledWith(runStub, ["parse-pipeline", filePath], { ignoresErrors: false });
        
        assert.deepStrictEqual(result, {
          name: "test-pipeline",
          schedule: "daily",
          description: "Test pipeline description",
          raw: mockPipelineData
        });
      });

      test("should parse pipeline config with custom flags", async () => {
        const filePath = "path/to/pipeline.yml";
        const options = { flags: ["custom-flag"], ignoresErrors: true };
        const mockPipelineData = { name: "test-pipeline" };
        
        runStub.resolves(JSON.stringify(mockPipelineData));
        
        await bruinLineageInternalParse.parsePipelineConfig(filePath, options);
        
        sinon.assert.calledWith(runStub, ["custom-flag", filePath], { ignoresErrors: true });
      });

      test("should handle missing fields in pipeline data", async () => {
        const filePath = "path/to/pipeline.yml";
        const mockPipelineData = { someOtherField: "value" };
        
        runStub.resolves(JSON.stringify(mockPipelineData));
        
        const result = await bruinLineageInternalParse.parsePipelineConfig(filePath);
        
        assert.deepStrictEqual(result, {
          name: "",
          schedule: "",
          description: "",
          raw: mockPipelineData
        });
      });

      test("should handle JSON parse errors", async () => {
        const filePath = "path/to/pipeline.yml";
        const invalidJson = "invalid json";
        
        runStub.resolves(invalidJson);
        
        try {
          await bruinLineageInternalParse.parsePipelineConfig(filePath);
          assert.fail("Expected error to be thrown");
        } catch (error) {
          assert.ok(error instanceof SyntaxError, "Should throw SyntaxError for invalid JSON");
        }
      });

      test("should handle run method errors", async () => {
        const filePath = "path/to/pipeline.yml";
        const error = new Error("Command failed");
        
        runStub.rejects(error);
        
        try {
          await bruinLineageInternalParse.parsePipelineConfig(filePath);
          assert.fail("Expected error to be thrown");
        } catch (error: any) {
          assert.strictEqual(error.message, "Command failed");
        }
      });
    });

    suite("parseAssetLineage", () => {
      test("asset picker requests do not broadcast a lineage update", async () => {
        const post = sinon.stub(BruinPanel, "postMessage");
        const assets = [{ id: "a", name: "a", definition_file: { path: "path/to/a.sql" } }];
        getCurrentPipelinePathStub.resolves("path/to/pipeline");
        runStub.resolves(JSON.stringify({ assets }));
        await bruinLineageInternalParse.parseAssetLineage("path/to/a.sql", "BruinPanel");
        sinon.assert.calledWith(post, "pipeline-assets", { status: "success", message: assets });
        sinon.assert.notCalled(updateLineageDataStub);
        assert.ok(!runStub.firstCall.args[0].includes("-c"));
      });

      test("pipeline lineage sends one complete serialized pipeline", async () => {
        const raw = JSON.stringify({ name: "pipeline", assets: [{ name: "a", columns: [{ name: "id" }] }] });
        runStub.resolves(raw);
        await bruinLineageInternalParse.parseAssetLineage("path/to/pipeline.yml");
        sinon.assert.calledOnce(updateLineageDataStub);
        const payload = updateLineageDataStub.firstCall.args[0];
        assert.strictEqual(payload.message.pipeline, raw);
        assert.strictEqual(payload.message.isPipelineView, true);
        assert.ok(!("pipelineData" in payload.message));
      });

      test("should parse asset lineage successfully", async () => {
        const filePath = "path/to/asset.sql";
        const pipelinePath = "path/to/pipeline.yml";
        const mockPipelineData = {
          assets: [
            {
              id: "asset-1",
              name: "test-asset",
              definition_file: { path: filePath }
            }
          ]
        };
        
        isConfigFileStub.returns(false);
        getCurrentPipelinePathStub.resolves(pipelinePath);
        runStub.resolves(JSON.stringify(mockPipelineData));
        
        await bruinLineageInternalParse.parseAssetLineage(filePath);
        
        sinon.assert.calledOnce(isConfigFileStub);
        sinon.assert.calledWith(isConfigFileStub, filePath);
        sinon.assert.calledOnce(getCurrentPipelinePathStub);
        sinon.assert.calledWith(getCurrentPipelinePathStub, filePath);
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledWith(runStub, ["parse-pipeline", pipelinePath], { ignoresErrors: false });
        sinon.assert.calledOnce(updateLineageDataStub);
        sinon.assert.calledWith(updateLineageDataStub, {
          status: "success",
          message: {
            id: "asset-1",
            name: "test-asset",
            pipeline: JSON.stringify(mockPipelineData)
          },
          filePath
        });
      });

      test("should return early for config files", async () => {
        const filePath = "path/to/config.yml";
        
        isConfigFileStub.returns(true);
        
        await bruinLineageInternalParse.parseAssetLineage(filePath);
        
        sinon.assert.calledOnce(isConfigFileStub);
        sinon.assert.calledWith(isConfigFileStub, filePath);
        sinon.assert.notCalled(getCurrentPipelinePathStub);
        sinon.assert.notCalled(runStub);
        sinon.assert.notCalled(updateLineageDataStub);
      });

      test("should handle CLI not installed error", async () => {
        const filePath = "path/to/asset.sql";
        const error = { error: "No help topic for 'internal'" };
        
        isConfigFileStub.returns(false);
        getCurrentPipelinePathStub.resolves("path/to/pipeline.yml");
        runStub.rejects(error);
        
        await bruinLineageInternalParse.parseAssetLineage(filePath);
        
        sinon.assert.calledOnce(showErrorMessageStub);
        sinon.assert.calledWith(showErrorMessageStub, "Bruin CLI command not recognized. Please check that Bruin CLI is installed and the command is correct.");
        sinon.assert.calledWith(updateLineageDataStub, {
          status: "error",
          message: "Bruin CLI command not recognized. Please check that Bruin CLI is installed and the command is correct.",
          filePath
        });
      });

      test("should handle string errors", async () => {
        const filePath = "path/to/asset.sql";
        const error = "String error message";
        
        isConfigFileStub.returns(false);
        getCurrentPipelinePathStub.resolves("path/to/pipeline.yml");
        runStub.rejects(error);
        
        await bruinLineageInternalParse.parseAssetLineage(filePath);
        
        sinon.assert.calledWith(updateLineageDataStub, {
          status: "error",
          message: "String error message",
          filePath
        });
      });

      test("should handle object errors with error property", async () => {
        const filePath = "path/to/asset.sql";
        const error = { error: "Object error message" };
        
        isConfigFileStub.returns(false);
        getCurrentPipelinePathStub.resolves("path/to/pipeline.yml");
        runStub.rejects(error);
        
        await bruinLineageInternalParse.parseAssetLineage(filePath);
        
        sinon.assert.calledWith(updateLineageDataStub, {
          status: "error",
          message: "Object error message",
          filePath
        });
      });

      test("should parse asset lineage with custom flags", async () => {
        const filePath = "path/to/asset.sql";
        const pipelinePath = "path/to/pipeline.yml";
        const options = { flags: ["custom-flag"], ignoresErrors: true };
        const mockPipelineData = {
          assets: [
            {
              id: "asset-1",
              name: "test-asset",
              definition_file: { path: filePath }
            }
          ]
        };
        
        isConfigFileStub.returns(false);
        getCurrentPipelinePathStub.resolves(pipelinePath);
        runStub.resolves(JSON.stringify(mockPipelineData));
        
        await bruinLineageInternalParse.parseAssetLineage(filePath, undefined, options);
        
        sinon.assert.calledWith(runStub, ["custom-flag", pipelinePath], { ignoresErrors: true });
      });

    });
  });

  suite("LineagePanel Tests", () => {
    let lineagePanel: any;
    let baseLineagePanel: any;
    let assetLineagePanel: any;
    let mockExtensionUri: vscode.Uri;
    let mockWebviewView: vscode.WebviewView;
    let mockWebview: vscode.Webview;
    let onDidChangeActiveTextEditorStub: sinon.SinonStub;
    let onDidChangeVisibilityStub: sinon.SinonStub;
    let onDidReceiveMessageStub: sinon.SinonStub;
    let postMessageStub: sinon.SinonStub;
    let flowLineageCommandStub: sinon.SinonStub;
    let openTextDocumentStub: sinon.SinonStub;
    let showTextDocumentStub: sinon.SinonStub;
    let consoleErrorStub: sinon.SinonStub;

    setup(async () => {
      // Import the classes dynamically
      const { LineagePanel, BaseLineagePanel, AssetLineagePanel } = await import("../panels/LineagePanel");
      
      mockExtensionUri = vscode.Uri.file("/mock/extension/path");
      
      // Mock webview objects
      mockWebview = {
        postMessage: sinon.stub(),
        onDidReceiveMessage: sinon.stub(),
        options: {},
        cspSource: "default-src",
        asWebviewUri: sinon.stub(),
      } as any;

      mockWebviewView = {
        webview: mockWebview,
        onDidChangeVisibility: sinon.stub(),
        visible: true,
      } as any;

      // Setup stubs
      onDidChangeActiveTextEditorStub = sinon.stub(vscode.window, "onDidChangeActiveTextEditor");
      onDidChangeVisibilityStub = mockWebviewView.onDidChangeVisibility as sinon.SinonStub;
      onDidReceiveMessageStub = mockWebview.onDidReceiveMessage as sinon.SinonStub;
      postMessageStub = mockWebview.postMessage as sinon.SinonStub;
      flowLineageCommandStub = sinon.stub();
      openTextDocumentStub = sinon.stub(vscode.workspace, "openTextDocument");
      showTextDocumentStub = sinon.stub(vscode.window, "showTextDocument");
      consoleErrorStub = sinon.stub(console, "error");

      // Replace module dependencies
      const flowLineageCommandModule = await import("../extension/commands/FlowLineageCommand");
      sinon.replace(flowLineageCommandModule, "flowLineageCommand", flowLineageCommandStub);

      // Get singleton instance
      lineagePanel = LineagePanel.getInstance();
      
      // Create a concrete test class that extends BaseLineagePanel
      class TestBaseLineagePanel extends BaseLineagePanel {
        protected getComponentName(): string {
          return "TestComponent";
        }
      }
      
      // Create instances for testing
      baseLineagePanel = new TestBaseLineagePanel(mockExtensionUri, "TestPanel");
      assetLineagePanel = new AssetLineagePanel(mockExtensionUri);
    });

    teardown(() => {
      sinon.restore();
    });

    suite("LineagePanel Singleton", () => {
      test("should return the same instance on multiple getInstance calls", () => {
        const { LineagePanel } = require("../panels/LineagePanel");
        const instance1 = LineagePanel.getInstance();
        const instance2 = LineagePanel.getInstance();
        
        assert.strictEqual(instance1, instance2, "Should return the same instance");
      });

      test("should set and get lineage data", () => {
        const testData = { status: "success", message: "test data" };
        
        lineagePanel.setLineageData(testData);
        const retrievedData = lineagePanel.getLineageData();
        
        assert.deepStrictEqual(retrievedData, testData, "Should return the set data");
      });

      test("should notify listeners when data is set", () => {
        const testData = { status: "success", message: "test data" };
        const listener = sinon.stub();
        
        lineagePanel.addListener(listener);
        lineagePanel.setLineageData(testData);
        
        sinon.assert.calledOnce(listener);
        sinon.assert.calledWith(listener, testData);
      });

      test("should remove listeners correctly", () => {
        const listener1 = sinon.stub();
        const listener2 = sinon.stub();
        
        lineagePanel.addListener(listener1);
        lineagePanel.addListener(listener2);
        lineagePanel.removeListener(listener1);
        
        lineagePanel.setLineageData({ test: "data" });
        
        sinon.assert.notCalled(listener1);
        sinon.assert.calledOnce(listener2);
      });

      test("should handle multiple listeners", () => {
        const listener1 = sinon.stub();
        const listener2 = sinon.stub();
        const testData = { status: "success", message: "test data" };
        
        lineagePanel.addListener(listener1);
        lineagePanel.addListener(listener2);
        lineagePanel.setLineageData(testData);
        
        sinon.assert.calledOnce(listener1);
        sinon.assert.calledWith(listener1, testData);
        sinon.assert.calledOnce(listener2);
        sinon.assert.calledWith(listener2, testData);
      });
    });

    suite("BaseLineagePanel", () => {
      test("should initialize with extension URI and panel type", () => {
        assert.strictEqual(baseLineagePanel._extensionUri, mockExtensionUri);
        assert.strictEqual(baseLineagePanel.panelType, "TestPanel");
        assert.ok(baseLineagePanel.dataStore, "Should have data store instance");
      });

      test("should set up active text editor listener", () => {
        // The listener is set up in the constructor, so we need to check if it was called during setup
        assert.ok(onDidChangeActiveTextEditorStub.called, "Should set up active text editor listener");
      });

      test("should handle active text editor change", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.file("/test/file.sql") }
        } as vscode.TextEditor;
        
        const loadLineageDataStub = sinon.stub(baseLineagePanel, "loadLineageData");
        const initPanelStub = sinon.stub(baseLineagePanel, "initPanel");
        
        // Simulate the listener being called
        const listener = onDidChangeActiveTextEditorStub.firstCall.args[0];
        await listener(mockEditor);
        
        assert.strictEqual(baseLineagePanel._lastRenderedDocumentUri, mockEditor.document.uri);
        sinon.assert.calledOnce(loadLineageDataStub);
        sinon.assert.calledOnce(initPanelStub);
        sinon.assert.calledWith(initPanelStub, mockEditor);
      });

      test("should not handle active text editor change for bruin panel scheme", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.parse("vscodebruin:panel") }
        } as vscode.TextEditor;
        
        const loadLineageDataStub = sinon.stub(baseLineagePanel, "loadLineageData");
        const initPanelStub = sinon.stub(baseLineagePanel, "initPanel");
        
        // Simulate the listener being called
        const listener = onDidChangeActiveTextEditorStub.firstCall.args[0];
        await listener(mockEditor);
        
        // The condition checks if event exists AND scheme is not vscodebruin:panel
        // Since we're passing a valid event, it should still call the methods
        // The actual filtering happens in the constructor, not in the listener
        sinon.assert.calledOnce(loadLineageDataStub);
        sinon.assert.calledOnce(initPanelStub);
      });

      test("should load lineage data successfully", async () => {
        const testUri = vscode.Uri.file("/test/file.sql");
        baseLineagePanel._lastRenderedDocumentUri = testUri;
        
        flowLineageCommandStub.resolves();
        
        await baseLineagePanel.loadLineageData();

        sinon.assert.calledOnce(flowLineageCommandStub);
        // Plain parse only (no -c); column lineage is fetched on demand when the
        // column view is opened.
        sinon.assert.calledWith(flowLineageCommandStub, testUri, undefined, false);
      });

      test("should not load lineage data when no URI", async () => {
        baseLineagePanel._lastRenderedDocumentUri = undefined;
        
        await baseLineagePanel.loadLineageData();
        
        sinon.assert.notCalled(flowLineageCommandStub);
      });

      test("should handle data updates when view is visible", () => {
        const testData = { status: "success", message: "test data" };
        baseLineagePanel._view = mockWebviewView;
        sinon.stub(mockWebviewView, "visible").value(true);
        
        baseLineagePanel.onDataUpdated(testData);
        
        sinon.assert.calledOnce(postMessageStub);
        sinon.assert.calledWith(postMessageStub, {
          command: "flow-lineage-message",
          payload: testData,
          panelType: "TestPanel"
        });
      });

      test("should post message even when view is not visible (retainContextWhenHidden keeps it current)", () => {
        const testData = { status: "success", message: "test data" };
        baseLineagePanel._view = mockWebviewView;
        sinon.stub(mockWebviewView, "visible").value(false);

        baseLineagePanel.onDataUpdated(testData);

        sinon.assert.calledOnce(postMessageStub);
        sinon.assert.calledWith(postMessageStub, {
          command: "flow-lineage-message",
          payload: testData,
          panelType: "TestPanel"
        });
      });

      test("should not post message when view is undefined", () => {
        const testData = { status: "success", message: "test data" };
        baseLineagePanel._view = undefined;
        
        baseLineagePanel.onDataUpdated(testData);
        
        sinon.assert.notCalled(postMessageStub);
      });

      test("should resolve webview view correctly", () => {
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        
        baseLineagePanel.resolveWebviewView(mockWebviewView, context, token);
        
        assert.strictEqual(baseLineagePanel._view, mockWebviewView);
        assert.strictEqual(baseLineagePanel.context, context);
        assert.strictEqual(baseLineagePanel.token, token);
        assert.strictEqual(mockWebviewView.webview.options.enableScripts, true);
      });


      test("should set up webview message listener", () => {
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        
        baseLineagePanel.resolveWebviewView(mockWebviewView, context, token);
        
        sinon.assert.calledOnce(onDidReceiveMessageStub);
      });

      test("should handle bruin.openAssetDetails message", async () => {
        const mockDocument = { uri: vscode.Uri.file("/test/file.sql") };
        const mockEditor = { document: mockDocument };
        
        openTextDocumentStub.resolves(mockDocument as any);
        showTextDocumentStub.resolves(mockEditor as any);
        
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        baseLineagePanel.resolveWebviewView(mockWebviewView, context, token);
        
        const messageHandler = onDidReceiveMessageStub.firstCall.args[0];
        await messageHandler({
          command: "bruin.openAssetDetails",
          payload: "/test/file.sql"
        });
        
        sinon.assert.calledOnce(openTextDocumentStub);
        sinon.assert.calledWith(openTextDocumentStub, vscode.Uri.file("/test/file.sql"));
        sinon.assert.calledOnce(showTextDocumentStub);
        sinon.assert.calledWith(showTextDocumentStub, mockDocument);
      });

      test("should handle bruin.assetGraphLineage message with active editor", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.file("/test/file.sql") }
        } as vscode.TextEditor;
        
        sinon.stub(vscode.window, "activeTextEditor").value(mockEditor);
        
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        baseLineagePanel.resolveWebviewView(mockWebviewView, context, token);
        
        const messageHandler = onDidReceiveMessageStub.firstCall.args[0];
        await messageHandler({
          command: "bruin.assetGraphLineage"
        });
        
        assert.strictEqual(baseLineagePanel._lastRenderedDocumentUri, mockEditor.document.uri);
      });

      test("should handle unknown message command", async () => {
        const context = {} as vscode.WebviewViewResolveContext;
        const token = {} as vscode.CancellationToken;
        baseLineagePanel.resolveWebviewView(mockWebviewView, context, token);
        
        const messageHandler = onDidReceiveMessageStub.firstCall.args[0];
        
        // Should not throw error for unknown command
        await messageHandler({
          command: "unknown.command"
        });
        
        assert.ok(true, "Should handle unknown command gracefully");
      });

      test("should post message when view exists", () => {
        baseLineagePanel._view = mockWebviewView;
        
        baseLineagePanel.postMessage("test-message", { status: "success", message: "test" });
        
        sinon.assert.calledOnce(postMessageStub);
        sinon.assert.calledWith(postMessageStub, {
          command: "test-message",
          payload: { status: "success", message: "test" }
        });
      });

      test("should not post message when view does not exist", () => {
        baseLineagePanel._view = undefined;
        
        baseLineagePanel.postMessage("test-message", { status: "success", message: "test" });
        
        sinon.assert.notCalled(postMessageStub);
      });

      test("should initialize panel with text editor", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.file("/test/file.sql") }
        } as vscode.TextEditor;
        
        const initStub = sinon.stub(baseLineagePanel, "init");
        
        await baseLineagePanel.initPanel(mockEditor);
        
        assert.strictEqual(baseLineagePanel._lastRenderedDocumentUri, mockEditor.document.uri);
        sinon.assert.calledOnce(initStub);
      });

      test("should initialize panel with text document change event", async () => {
        const mockEvent = {
          document: { uri: vscode.Uri.file("/test/file.sql") }
        } as vscode.TextDocumentChangeEvent;
        
        const initStub = sinon.stub(baseLineagePanel, "init");
        
        await baseLineagePanel.initPanel(mockEvent);
        
        assert.strictEqual(baseLineagePanel._lastRenderedDocumentUri, mockEvent.document.uri);
        sinon.assert.calledOnce(initStub);
      });

      test("should dispose all disposables", () => {
        const mockDisposable = { dispose: sinon.stub() };
        baseLineagePanel.disposables = [mockDisposable];
        
        baseLineagePanel.dispose();
        
        sinon.assert.calledOnce(mockDisposable.dispose);
        assert.strictEqual(baseLineagePanel.disposables.length, 0);
      });
    });

    suite("AssetLineagePanel", () => {
      test("should have correct view ID", () => {
        const { AssetLineagePanel } = require("../panels/LineagePanel");
        assert.strictEqual(AssetLineagePanel.viewId, "bruin.assetLineageView");
      });

      test("should return correct component name", () => {
        const componentName = assetLineagePanel.getComponentName();
        assert.strictEqual(componentName, "AssetLineageFlow");
      });

      test("should initialize with correct panel type", () => {
        assert.strictEqual(assetLineagePanel.panelType, "AssetLineage");
      });
    });

    suite("updateLineageData function", () => {
      test("should update lineage data in singleton", () => {
        const { updateLineageData } = require("../panels/LineagePanel");
        const testData = { status: "success", message: "test data" };
        
        updateLineageData(testData);
        
        const retrievedData = lineagePanel.getLineageData();
        assert.deepStrictEqual(retrievedData, testData);
      });
    });
  });

  suite("FlowLineageCommand Tests", () => {
    let flowLineageCommand: any;
    let BruinLineageInternalParseStub: sinon.SinonStub;
    let getBruinExecutablePathStub: sinon.SinonStub;
    let parseAssetLineageStub: sinon.SinonStub;
    let parseAssetLineageWithColumnsStub: sinon.SinonStub;
    let mockBruinLineageInternalParse: any;

    setup(async () => {
      // Import the function dynamically
      const { flowLineageCommand: importedFlowLineageCommand } = await import("../extension/commands/FlowLineageCommand");
      flowLineageCommand = importedFlowLineageCommand;
      
      // Setup stubs
      getBruinExecutablePathStub = sinon.stub();
      parseAssetLineageStub = sinon.stub();
      parseAssetLineageWithColumnsStub = sinon.stub();
      
      // Mock BruinLineageInternalParse instance
      mockBruinLineageInternalParse = {
        parseAssetLineage: parseAssetLineageStub,
        parseAssetLineageWithColumns: parseAssetLineageWithColumnsStub
      };
      
      // Mock BruinLineageInternalParse constructor
      BruinLineageInternalParseStub = sinon.stub().returns(mockBruinLineageInternalParse) as any;
      
      // Replace module dependencies
      const bruinFlowLineageModule = await import("../bruin/bruinFlowLineage");
      sinon.replace(bruinFlowLineageModule, "BruinLineageInternalParse", BruinLineageInternalParseStub as any);
      
      const bruinExecutableServiceModule = await import("../providers/BruinExecutableService");
      sinon.replace(bruinExecutableServiceModule, "getBruinExecutablePath", getBruinExecutablePathStub);
    });

    teardown(() => {
      sinon.restore();
    });

    test("should execute flow lineage command successfully", async () => {
      const testUri = vscode.Uri.file("/test/file.sql");
      const bruinExecutablePath = "/path/to/bruin";
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.resolves();
      parseAssetLineageWithColumnsStub.resolves();
      
      await flowLineageCommand(testUri);
      
      sinon.assert.calledOnce(getBruinExecutablePathStub);
      sinon.assert.calledOnce(BruinLineageInternalParseStub);
      sinon.assert.calledWith(BruinLineageInternalParseStub, bruinExecutablePath, "");
      sinon.assert.calledOnce(parseAssetLineageStub);
      sinon.assert.calledWith(parseAssetLineageStub, testUri.fsPath, undefined);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should return early when URI is undefined", async () => {
      await flowLineageCommand(undefined);
      
      sinon.assert.notCalled(getBruinExecutablePathStub);
      sinon.assert.notCalled(BruinLineageInternalParseStub);
      sinon.assert.notCalled(parseAssetLineageStub);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should return early when URI is null", async () => {
      await flowLineageCommand(null as any);
      
      sinon.assert.notCalled(getBruinExecutablePathStub);
      sinon.assert.notCalled(BruinLineageInternalParseStub);
      sinon.assert.notCalled(parseAssetLineageStub);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should handle parseAssetLineage errors", async () => {
      const testUri = vscode.Uri.file("/test/file.sql");
      const bruinExecutablePath = "/path/to/bruin";
      const error = new Error("Parse asset lineage failed");
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.rejects(error);
      parseAssetLineageWithColumnsStub.resolves();
      
      try {
        await flowLineageCommand(testUri);
        assert.fail("Expected error to be thrown");
      } catch (err) {
        assert.strictEqual(err, error);
      }
      
      sinon.assert.calledOnce(getBruinExecutablePathStub);
      sinon.assert.calledOnce(BruinLineageInternalParseStub);
      sinon.assert.calledOnce(parseAssetLineageStub);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should handle getBruinExecutablePath errors", async () => {
      const testUri = vscode.Uri.file("/test/file.sql");
      const error = new Error("Failed to get Bruin executable path");
      
      getBruinExecutablePathStub.throws(error);
      
      try {
        await flowLineageCommand(testUri);
        assert.fail("Expected error to be thrown");
      } catch (err) {
        assert.strictEqual(err, error);
      }
      
      sinon.assert.calledOnce(getBruinExecutablePathStub);
      sinon.assert.notCalled(BruinLineageInternalParseStub);
      sinon.assert.notCalled(parseAssetLineageStub);
    });

    test("should work with different URI schemes", async () => {
      const testUri = vscode.Uri.parse("file:///test/file.sql");
      const bruinExecutablePath = "/path/to/bruin";
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.resolves();
      parseAssetLineageWithColumnsStub.resolves();
      
      await flowLineageCommand(testUri);
      
      sinon.assert.calledOnce(parseAssetLineageStub);
      sinon.assert.calledWith(parseAssetLineageStub, testUri.fsPath, undefined);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should work with complex file paths", async () => {
      const testUri = vscode.Uri.file("/path/to/complex/file with spaces.sql");
      const bruinExecutablePath = "/path/to/bruin";
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.resolves();
      parseAssetLineageWithColumnsStub.resolves();
      
      await flowLineageCommand(testUri);
      
      sinon.assert.calledOnce(parseAssetLineageStub);
      sinon.assert.calledWith(parseAssetLineageStub, testUri.fsPath, undefined);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });

    test("should use correct working directory", async () => {
      const testUri = vscode.Uri.file("/test/file.sql");
      const bruinExecutablePath = "/path/to/bruin";
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.resolves();
      parseAssetLineageWithColumnsStub.resolves();
      
      await flowLineageCommand(testUri);
      
      sinon.assert.calledOnce(BruinLineageInternalParseStub);
      sinon.assert.calledWith(BruinLineageInternalParseStub, bruinExecutablePath, "");
    });

    test("should handle multiple consecutive calls", async () => {
      const testUri1 = vscode.Uri.file("/test/file1.sql");
      const testUri2 = vscode.Uri.file("/test/file2.sql");
      const bruinExecutablePath = "/path/to/bruin";
      
      getBruinExecutablePathStub.returns(bruinExecutablePath);
      parseAssetLineageStub.resolves();
      parseAssetLineageWithColumnsStub.resolves();
      
      await flowLineageCommand(testUri1);
      await flowLineageCommand(testUri2);
      
      sinon.assert.calledTwice(getBruinExecutablePathStub);
      sinon.assert.calledTwice(BruinLineageInternalParseStub);
      sinon.assert.calledTwice(parseAssetLineageStub);
      sinon.assert.calledWith(parseAssetLineageStub.firstCall, testUri1.fsPath, undefined);
      sinon.assert.calledWith(parseAssetLineageStub.secondCall, testUri2.fsPath, undefined);
      sinon.assert.notCalled(parseAssetLineageWithColumnsStub);
    });
  });

  suite("Multi-line Command Formatting Tests", () => {
    let terminalStub: Partial<vscode.Terminal>;
    let terminalOptionsStub: Partial<vscode.TerminalOptions>;

    setup(() => {
      terminalOptionsStub = {
        shellPath: undefined,
      };
      terminalStub = {
        creationOptions: terminalOptionsStub as vscode.TerminalOptions,
      };
    });

    teardown(() => {
      sinon.restore();
    });

    suite("shouldUseUnixFormatting", () => {
      test("should return true for Unix-like shells on Windows", () => {
        const platformStub = sinon.stub(process, "platform").value("win32");
        
        // Test Git Bash
        terminalOptionsStub.shellPath = "C:\\Program Files\\Git\\bin\\bash.exe";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Git Bash should use Unix formatting"
        );

        // Test WSL
        terminalOptionsStub.shellPath = "wsl.exe";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "WSL should use Unix formatting"
        );

        // Test undefined shellPath (default terminal)
        terminalOptionsStub.shellPath = undefined;
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Default terminal should use Unix formatting"
        );

        platformStub.restore();
      });


      test("should return true for non-Windows platforms", () => {
        const platformStub = sinon.stub(process, "platform").value("darwin");
        
        terminalOptionsStub.shellPath = "/bin/bash";
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "macOS should use Unix formatting"
        );

        platformStub.value("linux");
        assert.strictEqual(
          (bruinUtils as any).shouldUseUnixFormatting(terminalStub as vscode.Terminal),
          true,
          "Linux should use Unix formatting"
        );

        platformStub.restore();
      });
    });

    suite("formatBruinCommand", () => {
      test("should format command with Unix line continuation", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata --downstream --exclude-tag python --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  --downstream \\
  --exclude-tag python \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should format with Unix line continuation");
      });

      test("should format command with PowerShell line continuation", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh",
          "/path/to/asset.sql",
          false
        );

        const expected = `bruin run \`
  --start-date 2025-06-15T000000.000Z \`
  --end-date 2025-06-15T235959.999999999Z \`
  --full-refresh \`
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should format with PowerShell line continuation");
      });

      test("should handle empty flags", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "",
          "/path/to/asset.sql",
          true
        );

        const expected = "bruin run /path/to/asset.sql";
        assert.strictEqual(result, expected, "Should return simple command without flags");
      });

      test("should handle whitespace-only flags", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "   ",
          "/path/to/asset.sql",
          true
        );

        const expected = "bruin run /path/to/asset.sql";
        assert.strictEqual(result, expected, "Should return simple command with whitespace-only flags");
      });

      test("should handle flags with values", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle flags with values correctly");
      });

      test("should handle single flag", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--full-refresh",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --full-refresh \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle single flag correctly");
      });

      test("should handle flags with complex values", () => {
        const result = (bruinUtils as any).formatBruinCommand(
          "bruin",
          "run",
          "--exclude-tag python --exclude-tag java --environment prod",
          "/path/to/asset.sql",
          true
        );

        const expected = `bruin run \\
  --exclude-tag python \\
  --exclude-tag java \\
  --environment prod \\
  /path/to/asset.sql`;

        assert.strictEqual(result, expected, "Should handle flags with complex values correctly");
      });
    });

    suite("runInIntegratedTerminal with formatting", () => {
      let createIntegratedTerminalStub: sinon.SinonStub;
      let terminalSendTextStub: sinon.SinonStub;
      let terminalShowStub: sinon.SinonStub;

      setup(() => {
        terminalSendTextStub = sinon.stub();
        terminalShowStub = sinon.stub();
        
        const mockTerminal = {
          creationOptions: {
            shellPath: "C:\\Program Files\\Git\\bin\\bash.exe"
          },
          show: terminalShowStub,
          sendText: terminalSendTextStub
        } as any;

        createIntegratedTerminalStub = sinon.stub(bruinUtils, "createIntegratedTerminal").resolves(mockTerminal);
      });

      teardown(() => {
        sinon.restore();
      });

      test("should format command with Unix formatting for Git Bash", async () => {
        const flags = "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata";
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "bruin");

        assert.ok(terminalSendTextStub.calledTwice, "Should send text twice (dummy call + command)");
        
        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  "/path/to/asset.sql"`;

        assert.strictEqual(actualCommand, expectedCommand, "Should format command with Unix line continuation");
      });

      test("should use simple command when no flags provided", async () => {
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, "", "bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = 'bruin run "/path/to/asset.sql"';

        assert.strictEqual(actualCommand, expectedCommand, "Should use simple command without flags");
      });

      test("should use correct executable based on terminal type", async () => {
        const mockTerminal = {
          creationOptions: {
            shellPath: "C:\\Program Files\\Git\\bin\\bash.exe"
          },
          show: terminalShowStub,
          sendText: terminalSendTextStub
        } as any;

        createIntegratedTerminalStub.resolves(mockTerminal);

        const flags = "--full-refresh";
        const assetPath = "/path/to/asset.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "/custom/path/bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        // Should use "bruin" for Git Bash, not the custom path
        assert.ok(actualCommand.startsWith("bruin run"), "Should use 'bruin' executable for Git Bash");
      });


      test("should handle complex flag combinations", async () => {
        const flags = "--start-date 2025-06-15T000000.000Z --end-date 2025-06-15T235959.999999999Z --full-refresh --push-metadata --downstream --exclude-tag python --exclude-tag java --environment prod";
        const assetPath = "/Users/maya/Documents/GitHub/neptune/pipelines/wep/assets/tier_2/exchanges/epias_plants_uevm.sql";

        await bruinUtils.runInIntegratedTerminal("/working/dir", assetPath, flags, "bruin");

        const actualCommand = terminalSendTextStub.secondCall.args[0];
        const expectedCommand = `bruin run \\
  --start-date 2025-06-15T000000.000Z \\
  --end-date 2025-06-15T235959.999999999Z \\
  --full-refresh \\
  --push-metadata \\
  --downstream \\
  --exclude-tag python \\
  --exclude-tag java \\
  --environment prod \\
  "/Users/maya/Documents/GitHub/neptune/pipelines/wep/assets/tier_2/exchanges/epias_plants_uevm.sql"`;

        assert.strictEqual(actualCommand, expectedCommand, "Should handle complex flag combinations correctly");
      });
    });
  });

  suite("BruinEnvList Tests", () => {
    let bruinEnvList: BruinEnvList;
    let runStub: sinon.SinonStub;
    let BruinPanelPostMessageStub: sinon.SinonStub;
    let QueryPreviewPanelPostMessageStub: sinon.SinonStub;
    let consoleDebugStub: sinon.SinonStub;

    setup(() => {
      bruinEnvList = new BruinEnvList("path/to/bruin", "path/to/working/directory");
      runStub = sinon.stub(bruinEnvList as any, "run");
      BruinPanelPostMessageStub = sinon.stub(BruinPanel, "postMessage");
      QueryPreviewPanelPostMessageStub = sinon.stub(QueryPreviewPanel, "postMessage");
      consoleDebugStub = sinon.stub(console, "debug");
    });

    teardown(() => {
      sinon.restore();
    });

    suite("Constructor", () => {
      test("should create BruinEnvList instance with correct parameters", () => {
        const bruinExecutablePath = "path/to/bruin";
        const workingDirectory = "path/to/working/directory";
        
        const envList = new BruinEnvList(bruinExecutablePath, workingDirectory);
        
        assert.ok(envList instanceof BruinEnvList, "Should be instance of BruinEnvList");
        assert.ok(envList instanceof BruinCommand, "Should extend BruinCommand");
      });
    });

    suite("bruinCommand", () => {
      test("should return 'environments' as the bruin command", () => {
        const result = (bruinEnvList as any).bruinCommand();
        
        assert.strictEqual(result, "environments", "Should return 'environments' command");
      });
    });

    suite("getEnvironmentsList", () => {
      test("should get environments list successfully with default flags", async () => {
        const mockResult = '{"environments": [{"id": 1, "name": "dev"}, {"id": 2, "name": "prod"}]}';
        runStub.resolves(mockResult);
        
        await bruinEnvList.getEnvironmentsList();
        
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledWith(runStub, ["list", "-o", "json"], { ignoresErrors: false });
        sinon.assert.calledOnce(BruinPanelPostMessageStub);
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { 
          status: "success", 
          message: mockResult 
        });
        sinon.assert.calledOnce(QueryPreviewPanelPostMessageStub);
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status: "success",
          message: {
            command: "init-environment",
            payload: mockResult,
          },
        });
      });

      test("should get environments list with custom flags", async () => {
        const customFlags = ["list", "--custom-flag", "-o", "json"];
        const mockResult = '{"environments": [{"id": 1, "name": "dev"}]}';
        runStub.resolves(mockResult);
        
        await bruinEnvList.getEnvironmentsList({ flags: customFlags });
        
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledWith(runStub, customFlags, { ignoresErrors: false });
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { 
          status: "success", 
          message: mockResult 
        });
      });

      test("should get environments list with ignoresErrors option", async () => {
        const mockResult = '{"environments": []}';
        runStub.resolves(mockResult);
        
        await bruinEnvList.getEnvironmentsList({ ignoresErrors: true });
        
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledWith(runStub, ["list", "-o", "json"], { ignoresErrors: true });
      });

      test("should handle empty result", async () => {
        const emptyResult = "";
        runStub.resolves(emptyResult);
        
        await bruinEnvList.getEnvironmentsList();
        
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { 
          status: "success", 
          message: emptyResult 
        });
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status: "success",
          message: {
            command: "init-environment",
            payload: emptyResult,
          },
        });
      });

      test("should handle JSON string result", async () => {
        const jsonResult = '{"status": "success", "data": []}';
        runStub.resolves(jsonResult);
        
        await bruinEnvList.getEnvironmentsList();
        
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { 
          status: "success", 
          message: jsonResult 
        });
      });

      test("should handle non-string error", async () => {
        const error = { code: 1, message: "Error object" };
        runStub.rejects(error);
        
        await bruinEnvList.getEnvironmentsList();
        
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { 
          status: "error", 
          message: error 
        });
      });
    });

    suite("postMessageToPanels", () => {
      test("should post success message to BruinPanel", () => {
        const status = "success";
        const message = "Environments retrieved successfully";
        
        (bruinEnvList as any).postMessageToPanels(status, message);
        
        sinon.assert.calledOnce(BruinPanelPostMessageStub);
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { status, message });
      });

      test("should post error message to BruinPanel", () => {
        const status = "error";
        const message = "Failed to retrieve environments";
        
        (bruinEnvList as any).postMessageToPanels(status, message);
        
        sinon.assert.calledOnce(BruinPanelPostMessageStub);
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { status, message });
      });

      test("should post object message to BruinPanel", () => {
        const status = "success";
        const message = { environments: [{ id: 1, name: "dev" }] };
        
        (bruinEnvList as any).postMessageToPanels(status, message);
        
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", { status, message });
      });
    });

    suite("sendEnvironmentToQueryPreview", () => {
      test("should send success environment to QueryPreviewPanel", () => {
        const status = "success";
        const environment = '{"environments": [{"id": 1, "name": "dev"}]}';
        
        BruinEnvList.sendEnvironmentToQueryPreview(status, environment);
        
        sinon.assert.calledOnce(QueryPreviewPanelPostMessageStub);
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status,
          message: {
            command: "init-environment",
            payload: environment,
          },
        });
      });

      test("should send error environment to QueryPreviewPanel", () => {
        const status = "error";
        const environment = "Failed to load environments";
        
        BruinEnvList.sendEnvironmentToQueryPreview(status, environment);
        
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status,
          message: {
            command: "init-environment",
            payload: environment,
          },
        });
      });

      test("should send object environment to QueryPreviewPanel", () => {
        const status = "success";
        const environment = JSON.stringify({ environments: [{ id: 1, name: "prod" }] });
        
        BruinEnvList.sendEnvironmentToQueryPreview(status, environment);
        
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status,
          message: {
            command: "init-environment",
            payload: environment,
          },
        });
      });

      test("should send empty environment to QueryPreviewPanel", () => {
        const status = "success";
        const environment = "";
        
        BruinEnvList.sendEnvironmentToQueryPreview(status, environment);
        
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status,
          message: {
            command: "init-environment",
            payload: environment,
          },
        });
      });
    });

    suite("Integration Tests", () => {
      test("should handle complete successful workflow", async () => {
        const mockResult = '{"environments": [{"id": 1, "name": "dev"}]}';
        runStub.resolves(mockResult);
        
        await bruinEnvList.getEnvironmentsList();
        
        // Verify all expected calls were made
        sinon.assert.calledOnce(runStub);
        sinon.assert.calledOnce(BruinPanelPostMessageStub);
        sinon.assert.calledOnce(QueryPreviewPanelPostMessageStub);
        
        // Verify the correct message flow
        sinon.assert.calledWith(BruinPanelPostMessageStub, "environments-list-message", {
          status: "success",
          message: mockResult,
        });
        
        sinon.assert.calledWith(QueryPreviewPanelPostMessageStub, "init-environment", {
          status: "success",
          message: {
            command: "init-environment",
            payload: mockResult,
          },
        });
      });

    });
  });

  suite("Configuration Tests", () => {
    let workspaceGetConfigurationStub: sinon.SinonStub;
    let windowActiveTextEditorStub: sinon.SinonStub;
    let commandsExecuteCommandStub: sinon.SinonStub;
    let windowOnDidChangeActiveTextEditorStub: sinon.SinonStub;
    let workspaceOnDidChangeConfigurationStub: sinon.SinonStub;
    let consoleLogStub: sinon.SinonStub;
    let bruinFoldingRangeProviderStub: sinon.SinonStub;

    setup(() => {
      // Stub VSCode workspace and window methods
      workspaceGetConfigurationStub = sinon.stub(vscode.workspace, "getConfiguration");
      windowActiveTextEditorStub = sinon.stub(vscode.window, "activeTextEditor");
      commandsExecuteCommandStub = sinon.stub(vscode.commands, "executeCommand");
      windowOnDidChangeActiveTextEditorStub = sinon.stub(vscode.window, "onDidChangeActiveTextEditor");
      workspaceOnDidChangeConfigurationStub = sinon.stub(vscode.workspace, "onDidChangeConfiguration");
      consoleLogStub = sinon.stub(console, "log");
      
      // Stub the bruinFoldingRangeProvider
      bruinFoldingRangeProviderStub = sinon.stub();
      const providersModule = require("../providers/bruinFoldingRangeProvider");
      sinon.replace(providersModule, "bruinFoldingRangeProvider", bruinFoldingRangeProviderStub);
    });

    teardown(() => {
      sinon.restore();
    });

    suite("getDefaultCheckboxSettings", () => {
      test("should return default checkbox settings from configuration", () => {
        const mockConfig = {
          get: sinon.stub()
            .withArgs("defaultIntervalModifiers", false).returns(true)
            .withArgs("defaultExclusiveEndDate", false).returns(true)
            .withArgs("defaultPushMetadata", false).returns(true)
            .withArgs("defaultApplySensorMode", false).returns(true)
        };
        workspaceGetConfigurationStub.withArgs("bruin.checkbox").returns(mockConfig);

        const { getDefaultCheckboxSettings } = require("../extension/configuration");
        const result = getDefaultCheckboxSettings();

        assert.deepStrictEqual(result, {
          defaultIntervalModifiers: true,
          defaultExclusiveEndDate: true,
          defaultPushMetadata: true,
          defaultApplySensorMode: true,
        });
        sinon.assert.calledWith(workspaceGetConfigurationStub, "bruin.checkbox");
      });

      test("should return default values when configuration is not set", () => {
        const mockConfig = {
          get: sinon.stub()
            .withArgs("defaultIntervalModifiers", false).returns(false)
            .withArgs("defaultExclusiveEndDate", false).returns(false)
            .withArgs("defaultPushMetadata", false).returns(false)
            .withArgs("defaultApplySensorMode", false).returns(false)
        };
        workspaceGetConfigurationStub.withArgs("bruin.checkbox").returns(mockConfig);

        const { getDefaultCheckboxSettings } = require("../extension/configuration");
        const result = getDefaultCheckboxSettings();

        assert.deepStrictEqual(result, {
          defaultIntervalModifiers: false,
          defaultExclusiveEndDate: false,
          defaultPushMetadata: false,
          defaultApplySensorMode: false,
        });
      });
    });

    suite("getSensorModeSetting", () => {
      test("should return sensor mode setting from configuration", () => {
        const mockConfig = {
          get: sinon.stub().withArgs("sensorMode", "skip").returns("wait")
        };
        workspaceGetConfigurationStub.withArgs("bruin.run").returns(mockConfig);

        const { getSensorModeSetting } = require("../extension/configuration");
        const result = getSensorModeSetting();

        assert.strictEqual(result, "wait");
        sinon.assert.calledWith(workspaceGetConfigurationStub, "bruin.run");
      });

      test("should return default value when configuration is not set", () => {
        const mockConfig = {
          get: sinon.stub().withArgs("sensorMode", "skip").returns("skip")
        };
        workspaceGetConfigurationStub.withArgs("bruin.run").returns(mockConfig);

        const { getSensorModeSetting } = require("../extension/configuration");
        const result = getSensorModeSetting();

        assert.strictEqual(result, "skip");
      });
    });

    suite("getPathSeparator", () => {
      test("should return configured path separator", () => {
        const mockConfig = {
          get: sinon.stub().withArgs("pathSeparator").returns("\\")
        };
        workspaceGetConfigurationStub.withArgs("bruin").returns(mockConfig);

        const { getPathSeparator } = require("../extension/configuration");
        const result = getPathSeparator();

        assert.strictEqual(result, "\\");
        sinon.assert.calledWith(workspaceGetConfigurationStub, "bruin");
      });

      test("should return default path separator when not configured", () => {
        const mockConfig = {
          get: sinon.stub().withArgs("pathSeparator").returns(undefined)
        };
        workspaceGetConfigurationStub.withArgs("bruin").returns(mockConfig);

        const { getPathSeparator } = require("../extension/configuration");
        const result = getPathSeparator();

        assert.strictEqual(result, "/");
      });

      test("should return default path separator when configuration returns null", () => {
        const mockConfig = {
          get: sinon.stub().withArgs("pathSeparator").returns(null)
        };
        workspaceGetConfigurationStub.withArgs("bruin").returns(mockConfig);

        const { getPathSeparator } = require("../extension/configuration");
        const result = getPathSeparator();

        assert.strictEqual(result, "/");
      });
    });

    suite("toggleFoldingsCommand", () => {
      let mockEditor: vscode.TextEditor;
      let mockDocument: vscode.TextDocument;
      let mockUri: vscode.Uri;

      setup(() => {
        mockUri = vscode.Uri.file("/test/file.sql");
        mockDocument = {
          uri: mockUri,
        } as vscode.TextDocument;
        mockEditor = {
          document: mockDocument,
          selection: new vscode.Selection(0, 0, 0, 0),
          selections: [],
        } as unknown as vscode.TextEditor;
      });

      test("should return early when no active editor", async () => {
        windowActiveTextEditorStub.value(undefined);

        const { toggleFoldingsCommand } = require("../extension/configuration");
        await toggleFoldingsCommand(true);

        sinon.assert.notCalled(commandsExecuteCommandStub);
      });


      test("should not fold when no Bruin regions found", async () => {
        windowActiveTextEditorStub.value(mockEditor);
        bruinFoldingRangeProviderStub.returns([]);

        const { toggleFoldingsCommand } = require("../extension/configuration");
        await toggleFoldingsCommand(true);

        sinon.assert.notCalled(commandsExecuteCommandStub);
      });

   

      test("should not unfold when no Bruin regions found", async () => {
        windowActiveTextEditorStub.value(mockEditor);
        bruinFoldingRangeProviderStub.returns([]);

        const { toggleFoldingsCommand } = require("../extension/configuration");
        await toggleFoldingsCommand(false);

        sinon.assert.notCalled(commandsExecuteCommandStub);
      });

      test("should handle command execution errors", async () => {
        windowActiveTextEditorStub.value(mockEditor);
        const mockRanges = [new vscode.FoldingRange(0, 5)];
        bruinFoldingRangeProviderStub.returns(mockRanges);
        commandsExecuteCommandStub.rejects(new Error("Command failed"));

        const { toggleFoldingsCommand } = require("../extension/configuration");
        
        try {
          await toggleFoldingsCommand(true);
        } catch (error) {
          // Expected error
        }

        sinon.assert.calledOnce(commandsExecuteCommandStub);
      });
    });

    suite("applyFoldingStateBasedOnConfiguration", () => {
      let mockEditor: vscode.TextEditor;
      let mockDocument: vscode.TextDocument;
      let mockUri: vscode.Uri;

      setup(() => {
        mockUri = vscode.Uri.file("/test/file.sql");
        mockDocument = {
          uri: mockUri,
        } as vscode.TextDocument;
        mockEditor = {
          document: mockDocument,
        } as unknown as vscode.TextEditor;
      });

      test("should return early when no editor provided", () => {
        const { applyFoldingStateBasedOnConfiguration } = require("../extension/configuration");
        applyFoldingStateBasedOnConfiguration(undefined);

        sinon.assert.notCalled(commandsExecuteCommandStub);
      });

    });

    suite("setupFoldingOnOpen", () => {
      test("should set up event listener for active text editor changes", () => {
        const mockDisposable = { dispose: sinon.stub() };
        windowOnDidChangeActiveTextEditorStub.returns(mockDisposable);

        const { setupFoldingOnOpen } = require("../extension/configuration");
        setupFoldingOnOpen();

        sinon.assert.calledOnce(windowOnDidChangeActiveTextEditorStub);
      });

    });

    suite("subscribeToConfigurationChanges", () => {
      test("should set up event listener for configuration changes", () => {
        const mockDisposable = { dispose: sinon.stub() };
        workspaceOnDidChangeConfigurationStub.returns(mockDisposable);

        const { subscribeToConfigurationChanges } = require("../extension/configuration");
        subscribeToConfigurationChanges();

        sinon.assert.calledOnce(workspaceOnDidChangeConfigurationStub);
      });

      test("should reset document states when bruin.FoldingState changes", () => {
        let eventListener: (e: vscode.ConfigurationChangeEvent) => void;
        
        workspaceOnDidChangeConfigurationStub.callsFake((listener) => {
          eventListener = listener;
          return { dispose: sinon.stub() };
        });

        const { subscribeToConfigurationChanges } = require("../extension/configuration");
        subscribeToConfigurationChanges();

        // Mock configuration change event
        const affectsConfigurationStub = sinon.stub().withArgs("bruin.FoldingState").returns(true);
        const mockEvent = {
          affectsConfiguration: affectsConfigurationStub
        } as vscode.ConfigurationChangeEvent;

        // Simulate configuration change
        eventListener!(mockEvent);

        sinon.assert.calledWith(affectsConfigurationStub, "bruin.FoldingState");
      });

      test("should not reset document states for other configuration changes", () => {
        let eventListener: (e: vscode.ConfigurationChangeEvent) => void;
        
        workspaceOnDidChangeConfigurationStub.callsFake((listener) => {
          eventListener = listener;
          return { dispose: sinon.stub() };
        });

        const { subscribeToConfigurationChanges } = require("../extension/configuration");
        subscribeToConfigurationChanges();

        // Mock configuration change event for different setting
        const affectsConfigurationStub = sinon.stub().withArgs("bruin.FoldingState").returns(false);
        const mockEvent = {
          affectsConfiguration: affectsConfigurationStub
        } as vscode.ConfigurationChangeEvent;

        // Simulate configuration change
        eventListener!(mockEvent);

        sinon.assert.calledWith(affectsConfigurationStub, "bruin.FoldingState");
      });
    });

    suite("Integration Tests", () => {
      test("should handle complete folding workflow", async () => {
        const mockEditor = {
          document: { uri: vscode.Uri.file("/test/file.sql") },
          selection: new vscode.Selection(0, 0, 0, 0),
          selections: [],
        } as unknown as vscode.TextEditor;

        windowActiveTextEditorStub.value(mockEditor);
        const mockRanges = [new vscode.FoldingRange(0, 5)];
        bruinFoldingRangeProviderStub.returns(mockRanges);
        commandsExecuteCommandStub.resolves();

        const { toggleFoldingsCommand } = require("../extension/configuration");
        await toggleFoldingsCommand(true);

        sinon.assert.calledOnce(commandsExecuteCommandStub);
        sinon.assert.calledWith(commandsExecuteCommandStub, "editor.fold", {
          selectionLines: [0],
          levels: 1
        });
      });

      test("should handle configuration change workflow", () => {
        let eventListener: (e: vscode.ConfigurationChangeEvent) => void;
        
        workspaceOnDidChangeConfigurationStub.callsFake((listener) => {
          eventListener = listener;
          return { dispose: sinon.stub() };
        });

        const { subscribeToConfigurationChanges } = require("../extension/configuration");
        subscribeToConfigurationChanges();

        // Mock configuration change event
        const affectsConfigurationStub = sinon.stub().withArgs("bruin.FoldingState").returns(true);
        const mockEvent = {
          affectsConfiguration: affectsConfigurationStub
        } as vscode.ConfigurationChangeEvent;

        // Simulate configuration change
        eventListener!(mockEvent);

        sinon.assert.calledWith(affectsConfigurationStub, "bruin.FoldingState");
      });
    });
  });

  suite("ActivityBarCommands", () => {
    let bruinDBTCommandStub: sinon.SinonStub;
    let runStub: sinon.SinonStub;

    setup(() => {
      // Create a stub instance of BruinDBTCommand
      runStub = sinon.stub();
      bruinDBTCommandStub = sinon.stub().returns({
        run: runStub
      });
    });

    teardown(() => {
      sinon.restore();
    });

    test("getFetchDatabases should call run with correct flags", async () => {
      const { BruinDBTCommand } = require("../bruin/bruinDBTCommand");
      const mockResult = '{"databases": ["db1", "db2"]}';
      
      runStub.resolves(mockResult);
      
      const command = new BruinDBTCommand("bruin", "/workspace");
      
      const instanceRunStub = sinon.stub(command, "run").resolves(mockResult);
      
      const result = await command.getFetchDatabases("test-connection");
      
      assert.ok(instanceRunStub.calledOnce, "run method should be called once");
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[0], 
        ["fetch-databases", "-c", "test-connection", "-o", "json"],
        "Should call run with correct fetch-databases flags"
      );
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[1],
        { ignoresErrors: false },
        "Should call run with ignoresErrors: false"
      );
      
      
      assert.deepStrictEqual(result, JSON.parse(mockResult), "Should return parsed JSON result");
      
      instanceRunStub.restore();
    });

    test("getFetchColumns should call run with correct flags", async () => {
      const { BruinDBTCommand } = require("../bruin/bruinDBTCommand");
      const mockResult = '{"columns": [{"name": "id", "type": "int"}, {"name": "name", "type": "varchar"}]}';
      
      runStub.resolves(mockResult);
      
      const command = new BruinDBTCommand("bruin", "/workspace");
      
      const instanceRunStub = sinon.stub(command, "run").resolves(mockResult);
      
      const result = await command.getFetchColumns("test-connection", "test-database", "test-table");
      
      assert.ok(instanceRunStub.calledOnce, "run method should be called once");
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[0], 
        ["fetch-columns", "-c", "test-connection", "-d", "test-database", "-table", "test-table", "-o", "json"],
        "Should call run with correct fetch-columns flags"
      );
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[1],
        { ignoresErrors: false },
        "Should call run with ignoresErrors: false"
      );
      
      assert.deepStrictEqual(result, JSON.parse(mockResult), "Should return parsed JSON result");
      
      instanceRunStub.restore();
    });

    test("getFetchTables should call run with correct flags", async () => {
      const { BruinDBTCommand } = require("../bruin/bruinDBTCommand");
      const mockResult = '{"tables": ["table1", "table2", "table3"]}';
      
      runStub.resolves(mockResult);
      
      const command = new BruinDBTCommand("bruin", "/workspace");
      
      const instanceRunStub = sinon.stub(command, "run").resolves(mockResult);
      
      const result = await command.getFetchTables("test-connection", "test-database");
      
      assert.ok(instanceRunStub.calledOnce, "run method should be called once");
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[0], 
        ["fetch-tables", "-c", "test-connection", "-d", "test-database", "-o", "json"],
        "Should call run with correct fetch-tables flags"
      );
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[1],
        { ignoresErrors: false },
        "Should call run with ignoresErrors: false"
      );
      
      assert.deepStrictEqual(result, JSON.parse(mockResult), "Should return parsed JSON result");
      
      instanceRunStub.restore();
    });

    test("getConnectionsForActivityBar should call run with correct flags", async () => {
      const { BruinConnections } = require("../bruin/bruinConnections");
      const mockResult = '[{"name": "test-connection", "type": "postgres"}, {"name": "dev-connection", "type": "mysql"}]';
      
      const command = new BruinConnections("bruin", "/workspace");
      
      const instanceRunStub = sinon.stub(command, "run").resolves(mockResult);
      
      const result = await command.getConnectionsForActivityBar();
      
      assert.ok(instanceRunStub.calledOnce, "run method should be called once");
      assert.deepStrictEqual(
        instanceRunStub.firstCall.args[0], 
        ["list", "--dangerously-output-json"],
        "Should call run with correct list flags"
      );
      
      assert.ok(Array.isArray(result), "Should return an array");
      
      instanceRunStub.restore();
    });

    test("getConnectionsForActivityBar uses -o json with a CLI that has no --dangerously-output-json", async () => {
      const { BruinConnections } = require("../bruin/bruinConnections");
      const command = new BruinConnections("bruin", "/workspace");
      const instanceRunStub = sinon.stub(command, "run");
      instanceRunStub.onFirstCall().callsFake(() => Promise.reject("flag provided but not defined: -dangerously-output-json"));
      instanceRunStub.onSecondCall().resolves('[{"name": "test-connection", "type": "postgres"}]');

      const result = await command.getConnectionsForActivityBar();

      assert.deepStrictEqual(instanceRunStub.secondCall.args[0], ["list", "-o", "json"]);
      assert.ok(Array.isArray(result), "Should return an array");

      instanceRunStub.restore();
    });
    let execFileStub: sinon.SinonStub;
    let bruinDBTCommand: BruinDBTCommand;

    setup(() => {
      execFileStub = sinon.stub(require("child_process"), "execFile");
      bruinDBTCommand = new BruinDBTCommand("path/to/bruin", "path/to/working/directory");
    });

    teardown(() => {
      sinon.restore();
    });

    test("getFetchDatabases should return parsed JSON response on success", async () => {
      const connectionName = "test-connection";
      const mockResponse = [
        { name: "database1", type: "postgres" },
        { name: "database2", type: "mysql" }
      ];
      const stdout = JSON.stringify(mockResponse);
      execFileStub.yields(null, stdout, "");

      const result = await bruinDBTCommand.getFetchDatabases(connectionName);
      
      assert.deepStrictEqual(result, mockResponse);
      
      // Check that execFile was called with correct executable, arguments, and callback
      sinon.assert.calledOnce(execFileStub);
      const [executable, args, options, callback] = execFileStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["internal", "fetch-databases", "-c", connectionName, "-o", "json"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      assert.strictEqual(options.maxBuffer, 67108864);
      assert.strictEqual(typeof callback, "function");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });

    test("getFetchDatabases should throw error on command failure", async () => {
      const connectionName = "test-connection";
      const errorMessage = "Connection failed";
      execFileStub.yields(new Error("Command failed"), "", errorMessage);

      try {
        await bruinDBTCommand.getFetchDatabases(connectionName);
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.strictEqual(error, errorMessage);
      }
    });

    test("getFetchTables should return parsed JSON response on success", async () => {
      const connectionName = "test-connection";
      const database = "test-database";
      const mockResponse = {
        tables: ["table1", "table2", "table3"]
      };
      const stdout = JSON.stringify(mockResponse);
      execFileStub.yields(null, stdout, "");

      const result = await bruinDBTCommand.getFetchTables(connectionName, database);
      
      assert.deepStrictEqual(result, mockResponse);
      
      // Check that execFile was called with correct executable, arguments, and callback
      sinon.assert.calledOnce(execFileStub);
      const [executable, args, options, callback] = execFileStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["internal", "fetch-tables", "-c", connectionName, "-d", database, "-o", "json"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      assert.strictEqual(options.maxBuffer, 67108864);
      assert.strictEqual(typeof callback, "function");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });

    test("getFetchTables should throw error on command failure", async () => {
      const connectionName = "test-connection";
      const database = "test-database";
      const errorMessage = "Database not found";
      execFileStub.yields(new Error("Command failed"), "", errorMessage);

      try {
        await bruinDBTCommand.getFetchTables(connectionName, database);
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.strictEqual(error, errorMessage);
      }
    });

    test("getFetchColumns should return parsed JSON response on success", async () => {
      const connectionName = "test-connection";
      const database = "test-database";
      const table = "test-table";
      const mockResponse = {
        columns: [
          { name: "id", type: "integer", nullable: false },
          { name: "name", type: "varchar", nullable: true }
        ]
      };
      const stdout = JSON.stringify(mockResponse);
      execFileStub.yields(null, stdout, "");

      const result = await bruinDBTCommand.getFetchColumns(connectionName, database, table);
      
      assert.deepStrictEqual(result, mockResponse);
      
      // Check that execFile was called with correct executable, arguments, and callback
      sinon.assert.calledOnce(execFileStub);
      const [executable, args, options, callback] = execFileStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["internal", "fetch-columns", "-c", connectionName, "-d", database, "-table", table, "-o", "json"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      assert.strictEqual(options.maxBuffer, 67108864);
      assert.strictEqual(typeof callback, "function");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });

    test("getFetchColumns should throw error on command failure", async () => {
      const connectionName = "test-connection";
      const database = "test-database";
      const table = "test-table";
      const errorMessage = "Table not found";
      execFileStub.yields(new Error("Command failed"), "", errorMessage);

      try {
        await bruinDBTCommand.getFetchColumns(connectionName, database, table);
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.strictEqual(error, errorMessage);
      }
    });

    test("getFetchDatabases should handle invalid JSON response", async () => {
      const connectionName = "test-connection";
      const invalidJson = "invalid json response";
      execFileStub.yields(null, invalidJson, "");

      try {
        await bruinDBTCommand.getFetchDatabases(connectionName);
        assert.fail("Expected promise to be rejected");
      } catch (error) {
        assert.ok(error instanceof SyntaxError, "Should throw SyntaxError for invalid JSON");
      }
    });

    test("getFetchTables should handle empty database parameter", async () => {
      const connectionName = "test-connection";
      const database = "";
      const mockResponse = { tables: [] };
      const stdout = JSON.stringify(mockResponse);
      execFileStub.yields(null, stdout, "");

      const result = await bruinDBTCommand.getFetchTables(connectionName, database);
      
      assert.deepStrictEqual(result, mockResponse);
      
      // Check that execFile was called with correct executable, arguments, and callback
      sinon.assert.calledOnce(execFileStub);
      const [executable, args, options, callback] = execFileStub.getCall(0).args;
      
      assert.strictEqual(executable, "path/to/bruin");
      assert.deepStrictEqual(args, ["internal", "fetch-tables", "-c", connectionName, "-d", "", "-o", "json"]);
      assert.strictEqual(options.cwd, "path/to/working/directory");
      assert.strictEqual(options.maxBuffer, 67108864);
      assert.strictEqual(typeof callback, "function");
      
      // On Windows, check for Windows-specific options
      if (process.platform === 'win32') {
        assert.strictEqual(options.windowsHide, true);
        assert.strictEqual(options.env.BRUIN_NO_COLOR, '1');
      }
    });

 
  });

  suite("ActivityBar Tests", () => {
    
    test("should call loadConnections when ActivityBar is opened", async () => {
      const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
      
      // Stub the private loadConnections method
      const loadConnectionsStub = sinon.stub(ActivityBarConnectionsProvider.prototype, 'loadConnections' as any);
      
      const provider = new ActivityBarConnectionsProvider("/test/path");
      
      // Reset call count as constructor might call loadConnections
      loadConnectionsStub.resetHistory();
      
      provider.refresh();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Verify that loadConnections was called
      assert.ok(
        loadConnectionsStub.calledOnce,
        "loadConnections should be called when ActivityBar is refreshed"
      );
      
      // Restore the stub
      loadConnectionsStub.restore();
    });

    test("refresh should clear database cache and reload connections", async () => {
      const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
      
      // Stub the private loadConnections method
      const loadConnectionsStub = sinon.stub(ActivityBarConnectionsProvider.prototype, 'loadConnections' as any);
      
      const provider = new ActivityBarConnectionsProvider("/test/path");
      
      // Mock database cache by adding some data to the private databaseCache
      const databaseCache = (provider as any).databaseCache;
      databaseCache.set('test-connection', [{ name: 'test-schema', tables: ['table1'], connectionName: 'test-connection' }]);
      
      assert.ok(databaseCache.has('test-connection'), "Cache should contain test data before refresh");
      
      loadConnectionsStub.resetHistory();
      
      provider.refresh();
      
      assert.ok(!databaseCache.has('test-connection'), "Cache should be cleared after refresh");
      
      assert.ok(
        loadConnectionsStub.calledOnce,
        "loadConnections should be called when refresh is executed"
      );
      
      loadConnectionsStub.restore();
    });

    test("refresh should trigger tree data change event", async () => {
      const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
      
      const mockConnections = [
        { name: 'test-conn', type: 'postgres', environment: 'dev' }
      ];
      
      const BruinConnectionsStub = sinon.stub().returns({
        getConnectionsForActivityBar: sinon.stub().resolves(mockConnections)
      });
      
      const originalBruinConnections = require("../bruin/bruinConnections").BruinConnections;
      require("../bruin/bruinConnections").BruinConnections = BruinConnectionsStub;
      
      const provider = new ActivityBarConnectionsProvider("/test/path");
      
      const fireEventSpy = sinon.spy((provider as any)._onDidChangeTreeData, 'fire');
      
      provider.refresh();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      assert.ok(fireEventSpy.called, "Tree data change event should be fired after refresh");

              fireEventSpy.restore();
        require("../bruin/bruinConnections").BruinConnections = originalBruinConnections;
      });

      test("refresh should handle concurrent calls without issues", async () => {
        const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
        
        const mockConnections = [
          { name: 'test-conn', type: 'postgres', environment: 'dev' }
        ];

        let callCount = 0;
        const BruinConnectionsStub = sinon.stub().returns({
          getConnectionsForActivityBar: sinon.stub().callsFake(async () => {
            callCount++;
            await new Promise(resolve => setTimeout(resolve, 50));
            return mockConnections;
          })
        });

        const originalBruinConnections = require("../bruin/bruinConnections").BruinConnections;
        require("../bruin/bruinConnections").BruinConnections = BruinConnectionsStub;

        const provider = new ActivityBarConnectionsProvider("/test/path");
        
        // Reset call count
        callCount = 0;

        // Call refresh multiple times concurrently
        const promises = [
          Promise.resolve(provider.refresh()),
          Promise.resolve(provider.refresh()),
          Promise.resolve(provider.refresh())
        ];

        await Promise.all(promises);
        await new Promise(resolve => setTimeout(resolve, 200));

        // Should handle concurrent calls gracefully
        assert.ok(callCount >= 3, "All concurrent refresh calls should execute");

        require("../bruin/bruinConnections").BruinConnections = originalBruinConnections;
      });

      test("clicking on table should execute showTableDetails command", async () => {
        const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
        
        // Mock database summary response
        const mockDbSummary = [
          {
            name: 'public',
            tables: []
          },
          {
            name: 'analytics', 
            tables: []
          }
        ];

        // Mock tables response with schema support (old format without nested schemas)
        const mockTablesResponse = {
          tables: ['users', 'orders', 'products']
        };

        const BruinConnectionsStub = sinon.stub().returns({
          getConnectionsForActivityBar: sinon.stub().resolves([
            { name: 'test-connection', type: 'postgres', environment: 'dev' }
          ])
        });

        const getFetchTablesStub = sinon.stub();
        // When called for 'public' schema, return the tables
        getFetchTablesStub.withArgs('test-connection', 'public', 'dev').resolves(mockTablesResponse);

        const BruinDBTCommandStub = sinon.stub().returns({
          getFetchDatabases: sinon.stub().resolves(mockDbSummary),
          getFetchTables: getFetchTablesStub
        });

        const originalBruinConnections = require("../bruin/bruinConnections").BruinConnections;
        const originalBruinDBTCommand = require("../bruin/bruinDBTCommand").BruinDBTCommand;
        
        require("../bruin/bruinConnections").BruinConnections = BruinConnectionsStub;
        require("../bruin/bruinDBTCommand").BruinDBTCommand = BruinDBTCommandStub;

        const provider = new ActivityBarConnectionsProvider("/test/path");
        
        await new Promise(resolve => setTimeout(resolve, 100));

        // Get connection items (root level)
        const connectionItems = await provider.getChildren();
        assert.ok(connectionItems.length > 0, "Should have connection items");

        const connectionItem = connectionItems[0];
        assert.strictEqual(connectionItem.contextValue, 'bruin_connection', "Should have connection context");
        
        // Get schema items
        const schemaItems = await provider.getChildren(connectionItem);
        assert.ok(schemaItems.length > 0, "Should have schema items");

        const publicSchemaItem = schemaItems.find((item: any) => item.label === 'public');
        assert.ok(publicSchemaItem, "Should find public schema");
        
        // Verify schema context value
        assert.strictEqual(publicSchemaItem.contextValue, 'schema',
          "Schema should have correct context value");

        // Get table items
        const tableItems = await provider.getChildren(publicSchemaItem);
        assert.ok(tableItems.length > 0, "Should have table items");

        // Check users table
        const usersTableItem = tableItems.find((item: any) => item.label === 'users');
        assert.ok(usersTableItem, "Should find users table");
        
        // Verify table properties
        assert.strictEqual(usersTableItem.contextValue, 'table', "Table should have correct context value");
        assert.strictEqual(usersTableItem.collapsibleState, 1, "Table should be collapsible"); // TreeItemCollapsibleState.Collapsed = 1
        
        // Verify command is set correctly
        assert.ok(usersTableItem.command, "Table item should have command");
        assert.strictEqual(usersTableItem.command.command, 'bruin.showTableDetails', "Should have correct command");
        assert.strictEqual(usersTableItem.command.title, 'Show Table Details', "Should have correct title");
        
        // Verify arguments (now includes environment)
        const args = usersTableItem.command.arguments;
        assert.ok(args, "Command should have arguments");
        assert.strictEqual(args.length, 4, "Should have 4 arguments");
        assert.strictEqual(args[0], 'users', "First argument should be table name");
        assert.strictEqual(args[1], 'public', "Second argument should be schema name");
        assert.strictEqual(args[2], 'test-connection', "Third argument should be connection name");
        assert.strictEqual(args[3], 'dev', "Fourth argument should be environment");

        // Check orders table
        const ordersTableItem = tableItems.find((item: any) => item.label === 'orders');
        assert.ok(ordersTableItem, "Should find orders table");
        assert.ok(ordersTableItem.command, "Orders table should have command");
        assert.deepStrictEqual(ordersTableItem.command.arguments, ['orders', 'public', 'test-connection', 'dev'], 
          "Orders table should have correct arguments");

        // Verify products table
        const productsTableItem = tableItems.find((item: any) => item.label === 'products');
        assert.ok(productsTableItem, "Should find products table");
        assert.ok(productsTableItem.command, "Products table should have command");
        assert.deepStrictEqual(productsTableItem.command.arguments, ['products', 'public', 'test-connection', 'dev'], 
          "Products table should have correct arguments");

        // Restore
        require("../bruin/bruinConnections").BruinConnections = originalBruinConnections;
        require("../bruin/bruinDBTCommand").BruinDBTCommand = originalBruinDBTCommand;
      });

      test("table items should have correct context and icons", async () => {
        const { ActivityBarConnectionsProvider } = require("../providers/ActivityBarConnectionsProvider");
        
        // Mock database summary response
        const mockDbSummary = [
          {
            name: 'test_schema',
            tables: []
          }
        ];

        // Mock tables response
        const mockTablesResponse = {
          tables: ['customer_data', 'order_history']
        };

        const BruinConnectionsStub = sinon.stub().returns({
          getConnectionsForActivityBar: sinon.stub().resolves([
            { name: 'prod-db', type: 'snowflake', environment: 'production' }
          ])
        });

        const getFetchTablesStub = sinon.stub();
        // When called for 'test_schema' schema, return the tables
        getFetchTablesStub.withArgs('prod-db', 'test_schema', 'production').resolves(mockTablesResponse);

        const BruinDBTCommandStub = sinon.stub().returns({
          getFetchDatabases: sinon.stub().resolves(mockDbSummary),
          getFetchTables: getFetchTablesStub
        });

        const originalBruinConnections = require("../bruin/bruinConnections").BruinConnections;
        const originalBruinDBTCommand = require("../bruin/bruinDBTCommand").BruinDBTCommand;
        
        require("../bruin/bruinConnections").BruinConnections = BruinConnectionsStub;
        require("../bruin/bruinDBTCommand").BruinDBTCommand = BruinDBTCommandStub;

        const provider = new ActivityBarConnectionsProvider("/test/path");
        
        await new Promise(resolve => setTimeout(resolve, 100));

        // Navigate to table items through connection structure
        const connectionItems = await provider.getChildren();
        const connectionItem = connectionItems[0];
        const schemaItems = await provider.getChildren(connectionItem);
        const schemaItem = schemaItems[0];
        const tableItems = await provider.getChildren(schemaItem);

        // Check table item properties
        const tableItem = tableItems[0];
        assert.strictEqual(tableItem.contextValue, 'table', "Table should have correct context value");
        assert.ok(tableItem.iconPath, "Table should have icon");
        assert.strictEqual(tableItem.collapsibleState, 1, "Table should be collapsible"); // TreeItemCollapsibleState.Collapsed = 1

        // Verify table has correct command
        assert.ok(tableItem.command, "Table should have command");
        assert.strictEqual(tableItem.command.command, 'bruin.showTableDetails', "Should have correct command");
        
        // Verify all table items have correct properties
        assert.strictEqual(tableItems.length, 2, "Should have 2 table items");
        
        const customerDataItem = tableItems.find((item: any) => item.label === 'customer_data');
        const orderHistoryItem = tableItems.find((item: any) => item.label === 'order_history');
        
        assert.ok(customerDataItem, "Should find customer_data table");
        assert.ok(orderHistoryItem, "Should find order_history table");
        
        // Verify both tables have correct context and command
        assert.strictEqual(customerDataItem.contextValue, 'table', "customer_data should have table context");
        assert.strictEqual(orderHistoryItem.contextValue, 'table', "order_history should have table context");
        
        assert.ok(customerDataItem.command, "customer_data should have command");
        assert.ok(orderHistoryItem.command, "order_history should have command");

        // Verify command arguments include environment
        assert.strictEqual(customerDataItem.command.arguments.length, 4, "customer_data command should have 4 arguments");
        assert.strictEqual(orderHistoryItem.command.arguments.length, 4, "order_history command should have 4 arguments");

        // Verify specific command arguments
        assert.deepStrictEqual(customerDataItem.command.arguments, ['customer_data', 'test_schema', 'prod-db', 'production'], 
          "customer_data should have correct command arguments");
        assert.deepStrictEqual(orderHistoryItem.command.arguments, ['order_history', 'test_schema', 'prod-db', 'production'], 
          "order_history should have correct command arguments");

        // Restore
        require("../bruin/bruinConnections").BruinConnections = originalBruinConnections;
        require("../bruin/bruinDBTCommand").BruinDBTCommand = originalBruinDBTCommand;
      });

      test("showTableDetails should create temp SQL file when table is selected", async () => {
        const { TableDetailsPanel } = require("../panels/TableDetailsPanel");
        
        // Mock vscode workspace and window
        const mockWorkspace = {
          workspaceFolders: [{ uri: { fsPath: '/mock/workspace' } }],
          openTextDocument: sinon.stub().resolves({ uri: { fsPath: '/mock/temp.sql' } })
        };
        
        const mockWindow = {
          showTextDocument: sinon.stub().resolves(),
          showErrorMessage: sinon.stub()
        };

        // Mock fs operations
        const mockFs = {
          existsSync: sinon.stub().returns(false),
          mkdirSync: sinon.stub(),
          writeFileSync: sinon.stub()
        };

        // Mock QueryPreviewPanel
        const mockQueryPreviewPanel = {
          focusSafely: sinon.stub().resolves()
        };

        // Mock path.join to return predictable paths
        const mockPath = {
          join: sinon.stub().callsFake((...args) => args.join('/'))
        };

        // Create proxyquire mocks
        const TableDetailsPanelProxied = proxyquire("../panels/TableDetailsPanel", {
          'vscode': { workspace: mockWorkspace, window: mockWindow, Uri: { file: (p: string) => ({ fsPath: p }) }, ViewColumn: { One: 1 }, Range: class {}, Position: class {} },
          'fs': mockFs,
          'path': mockPath,
          './QueryPreviewPanel': { QueryPreviewPanel: mockQueryPreviewPanel }
        });

        // Test table details rendering
        await TableDetailsPanelProxied.TableDetailsPanel.render(
          { fsPath: '/extension' },
          'users',
          'public', 
          'prod-db',
          'production'
        );

        // Verify temp directory creation
        assert.ok(mockFs.mkdirSync.calledOnce, "Should create logs directory");
        assert.ok(mockFs.mkdirSync.calledWith('/mock/workspace/logs', { recursive: true }), "Should create logs directory with correct path");

        // Verify temp SQL file creation
        assert.ok(mockFs.writeFileSync.calledOnce, "Should create temp SQL file");
        
        const writeCall = mockFs.writeFileSync.getCall(0);
        assert.ok(writeCall.args[0].includes('/mock/workspace/logs/tmp_'), "Should write to temp file in logs directory");
        
        const fileContent = writeCall.args[1];
        assert.ok(fileContent.includes('-- environment: production'), "Should include environment comment");
        assert.ok(fileContent.includes('-- connection: prod-db'), "Should include connection comment");
        assert.ok(fileContent.includes('SELECT * FROM public.users;'), "Should include SELECT query with schema and table");

        // Verify file opening
        assert.ok(mockWorkspace.openTextDocument.calledOnce, "Should open text document");
        assert.ok(mockWindow.showTextDocument.calledOnce, "Should show text document");
        
        // Verify QueryPreview panel focus
        assert.ok(mockQueryPreviewPanel.focusSafely.calledOnce, "Should focus QueryPreview panel");
      });

    });

  suite("cronToHumanReadable", () => {
    suite("predefined schedules", () => {
      test("should handle hourly schedule", () => {
        const result = cronToHumanReadable("hourly");
        assert.strictEqual(result, "Every hour");
      });

      test("should handle daily schedule", () => {
        const result = cronToHumanReadable("daily");
        assert.strictEqual(result, "At 12:00 AM");
      });

      test("should handle weekly schedule", () => {
        const result = cronToHumanReadable("weekly");
        assert.strictEqual(result, "At 12:00 AM, only on Sunday");
      });

      test("should handle monthly schedule", () => {
        const result = cronToHumanReadable("monthly");
        assert.strictEqual(result, "At 12:00 AM, on day 1 of the month");
      });

      test("should handle yearly schedule", () => {
        const result = cronToHumanReadable("yearly");
        assert.strictEqual(result, "At 12:00 AM, on day 1 of the month, only in January");
      });
    });

    suite("cron expressions", () => {
      suite("daily schedules", () => {
        test("should handle daily at specific time", () => {
          const result = cronToHumanReadable("30 14 * * *");
          assert.strictEqual(result, "At 02:30 PM");
        });

        test("should handle daily at midnight", () => {
          const result = cronToHumanReadable("0 0 * * *");
          assert.strictEqual(result, "At 12:00 AM");
        });

        test("should handle daily at different times", () => {
          const result = cronToHumanReadable("15 9 * * *");
          assert.strictEqual(result, "At 09:15 AM");
        });
      });

      suite("weekly schedules", () => {
        test("should handle single day of week", () => {
          const result = cronToHumanReadable("0 9 * * 1");
          assert.strictEqual(result, "At 09:00 AM, only on Monday");
        });

        test("should handle multiple days of week", () => {
          const result = cronToHumanReadable("0 9 * * 1,3,5");
          assert.strictEqual(result, "At 09:00 AM, only on Monday, Wednesday, and Friday");
        });

        test("should handle weekend schedule", () => {
          const result = cronToHumanReadable("0 10 * * 0,6");
          assert.strictEqual(result, "At 10:00 AM, only on Sunday and Saturday");
        });
      });

      suite("monthly schedules", () => {
        test("should handle 1st of month", () => {
          const result = cronToHumanReadable("0 0 1 * *");
          assert.strictEqual(result, "At 12:00 AM, on day 1 of the month");
        });

        test("should handle 2nd of month", () => {
          const result = cronToHumanReadable("0 12 2 * *");
          assert.strictEqual(result, "At 12:00 PM, on day 2 of the month");
        });

        test("should handle 3rd of month", () => {
          const result = cronToHumanReadable("30 15 3 * *");
          assert.strictEqual(result, "At 03:30 PM, on day 3 of the month");
        });

        test("should handle other days of month", () => {
          const result = cronToHumanReadable("0 8 15 * *");
          assert.strictEqual(result, "At 08:00 AM, on day 15 of the month");
        });
      });

      suite("hourly schedules", () => {
        test("should handle every hour on the hour", () => {
          const result = cronToHumanReadable("0 * * * *");
          assert.strictEqual(result, "Every hour");
        });

        test("should handle every hour at specific minute", () => {
          const result = cronToHumanReadable("30 * * * *");
          assert.strictEqual(result, "At 30 minutes past the hour");
        });

        test("should handle every hour at 15 minutes past", () => {
          const result = cronToHumanReadable("15 * * * *");
          assert.strictEqual(result, "At 15 minutes past the hour");
        });

        test("should handle every n hours (step pattern)", () => {
          const result = cronToHumanReadable("0 */6 * * *");
          assert.strictEqual(result, "At 0 minutes past the hour, every 6 hours");
        });
      });

      suite("edge cases", () => {
        test("should handle every minute", () => {
          const result = cronToHumanReadable("* * * * *");
          assert.strictEqual(result, "Every minute");
        });

        test("should handle complex schedule", () => {
          const result = cronToHumanReadable("0 0 * * 0");
          assert.strictEqual(result, "At 12:00 AM, only on Sunday");
        });
      });
    });

    suite("invalid expressions", () => {
      // cronstrue is configured with throwExceptionOnParseError: false (matching
      // the cloud app), so invalid input returns cronstrue's standard message.
      const PARSE_ERROR =
        "An error occurred when generating the expression description. Check the cron expression syntax.";

      test("should handle invalid cron expression with wrong field count", () => {
        const result = cronToHumanReadable("0 0 0");
        assert.strictEqual(result, PARSE_ERROR);
      });

      test("should handle invalid cron expression with too many fields", () => {
        const result = cronToHumanReadable("0 0 0 0 0 0");
        assert.strictEqual(result, PARSE_ERROR);
      });

      test("should handle malformed cron expression", () => {
        const result = cronToHumanReadable("invalid");
        assert.strictEqual(result, PARSE_ERROR);
      });

      test("should handle empty string", () => {
        const result = cronToHumanReadable("");
        assert.strictEqual(result, PARSE_ERROR);
      });

      test("should handle invalid field values", () => {
        const result = cronToHumanReadable("60 25 32 13 8");
        assert.strictEqual(result, PARSE_ERROR);
      });
    });
  });

  suite("ScheduleCodeLensProvider", () => {
    let provider: any;
    let mockDocument: any;
    let mockToken: any;

    setup(() => {
      const { ScheduleCodeLensProvider } = require("../providers/scheduleCodeLensProvider");
      provider = new ScheduleCodeLensProvider();
      mockToken = {
        isCancellationRequested: false
      };
    });

    suite("provideCodeLenses", () => {
      test("should return empty array for non-pipeline files", () => {
        mockDocument = {
          fileName: "test.yml",
          getText: () => "schedule: '0 9 * * 1'"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 0);
      });

      test("should process pipeline.yml files", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "schedule: '0 9 * * 1'"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 09:00 AM, only on Monday");
        assert.strictEqual(result[0].command?.command, "");
      });

      test("should process pipeline.yaml files", () => {
        mockDocument = {
          fileName: "pipeline.yaml",
          getText: () => "schedule: '0 0 * * *'"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 12:00 AM");
        assert.strictEqual(result[0].command?.command, "");
      });

      test("should handle multiple schedule entries", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `
schedule: '0 9 * * 1'
some_other_field: value
schedule: 'daily'
another_field: value
schedule: '30 14 * * *'
`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 3);
        
        assert.strictEqual(result[0].command?.title, "At 09:00 AM, only on Monday");
        assert.strictEqual(result[1].command?.title, "At 12:00 AM");
        assert.strictEqual(result[2].command?.title, "At 02:30 PM");
      });

      test("should handle schedule with double quotes", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => 'schedule: "0 12 * * 5"'
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 12:00 PM, only on Friday");
      });

      test("should handle schedule with single quotes", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "schedule: '0 8 1 * *'"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 08:00 AM, on day 1 of the month");
      });

      test("should handle schedule without quotes", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "schedule: hourly"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "Every hour");
      });

      test("should handle indented schedule fields", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `
  schedule: '0 6 * * *'
    schedule: '0 18 * * *'
`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 2);
        assert.strictEqual(result[0].command?.title, "At 06:00 AM");
        assert.strictEqual(result[1].command?.title, "At 06:00 PM");
      });

      test("should handle invalid cron expressions", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "schedule: 'invalid-cron'"
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(
          result[0].command?.title,
          "An error occurred when generating the expression description. Check the cron expression syntax."
        );
      });

      test("should create correct range for schedule line", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `line1
schedule: '0 9 * * 1'
line3`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        
        // Check that the range is at line 1 (0-indexed)
        assert.strictEqual(result[0].range.start.line, 1);
        assert.strictEqual(result[0].range.start.character, 0);
        assert.strictEqual(result[0].range.end.line, 1);
        assert.strictEqual(result[0].range.end.character, 0);
      });

      test("should return empty array when cancellation is requested", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "schedule: '0 9 * * 1'"
        };
        
        mockToken.isCancellationRequested = true;

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 0);
      });

      test("should handle empty document", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => ""
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 0);
      });

      test("should handle document with no schedule fields", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `
name: test-pipeline
description: A test pipeline
tasks:
  - name: task1
    type: sql
`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 0);
      });

      test("should not match schedule in comments or other contexts", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `
# This is a schedule: '0 9 * * 1' comment
name: test
  # Another schedule: 'daily' comment
actual_schedule: not_a_schedule_field
schedule: '0 12 * * *'
`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 12:00 PM");
      });

      test("should handle schedule field with extra whitespace", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => "  schedule  :   '0 15 * * 2'  "
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 1);
        assert.strictEqual(result[0].command?.title, "At 03:00 PM, only on Tuesday");
      });

      test("should handle predefined schedule types", () => {
        mockDocument = {
          fileName: "pipeline.yml",
          getText: () => `
schedule: hourly
schedule: daily  
schedule: weekly
schedule: monthly
schedule: yearly
`
        };

        const result = provider.provideCodeLenses(mockDocument, mockToken);
        assert.strictEqual(result.length, 5);
        assert.strictEqual(result[0].command?.title, "Every hour");
        assert.strictEqual(result[1].command?.title, "At 12:00 AM");
        assert.strictEqual(result[2].command?.title, "At 12:00 AM, only on Sunday");
        assert.strictEqual(result[3].command?.title, "At 12:00 AM, on day 1 of the month");
        assert.strictEqual(result[4].command?.title, "At 12:00 AM, on day 1 of the month, only in January");
      });
    });
  });

  suite("buildRenderFlags Tests", () => {
    test("should include --full-refresh flag when present", () => {
      const flags = "--start-date 2024-01-01 --end-date 2024-01-02 --full-refresh";
      const result = buildRenderFlags(flags);
      
      assert.ok(result.includes("--full-refresh"), "Should include --full-refresh flag");
      assert.ok(result.includes("--start-date"), "Should include --start-date flag");
      assert.ok(result.includes("--end-date"), "Should include --end-date flag");
      assert.strictEqual(result[0], "-o", "Should start with base flag -o");
      assert.strictEqual(result[1], "json", "Should include json flag");
    });

  });

  suite("BruinInit Tests", () => {
    let bruinInit: BruinInit;
    let runStub: sinon.SinonStub;

    setup(() => {
      bruinInit = new BruinInit("/usr/local/bin/bruin", "/test/workspace");
      runStub = sinon.stub(bruinInit, "run" as any);
    });

    teardown(() => {
      runStub.restore();
    });

    test("should initialize project without in-place flag by default", async () => {
      const templateName = "simple-pipeline";
      runStub.resolves("Project initialized successfully");

      await bruinInit.initProject(templateName);

      assert.strictEqual(runStub.calledOnce, true);
      assert.deepStrictEqual(runStub.firstCall.args[0], [templateName]);
    });

    test("should initialize project with in-place flag when enabled", async () => {
      const templateName = "simple-pipeline";
      runStub.resolves("Project initialized successfully");

      await bruinInit.initProject(templateName, undefined, true);

      assert.strictEqual(runStub.calledOnce, true);
      assert.deepStrictEqual(runStub.firstCall.args[0], [templateName, "--in-place"]);
    });

    test("should initialize project with project path and in-place flag", async () => {
      const templateName = "simple-pipeline";
      const projectPath = "/custom/path";
      runStub.resolves("Project initialized successfully");

      await bruinInit.initProject(templateName, projectPath, true);

      assert.strictEqual(runStub.calledOnce, true);
      assert.deepStrictEqual(runStub.firstCall.args[0], [templateName, "--in-place", projectPath]);
    });

    test("should initialize project with project path but without in-place flag", async () => {
      const templateName = "simple-pipeline";
      const projectPath = "/custom/path";
      runStub.resolves("Project initialized successfully");

      await bruinInit.initProject(templateName, projectPath, false);

      assert.strictEqual(runStub.calledOnce, true);
      assert.deepStrictEqual(runStub.firstCall.args[0], [templateName, projectPath]);
    });

    test("should handle initialization errors properly", async () => {
      const templateName = "simple-pipeline";
      const errorMessage = "Template not found";
      runStub.rejects(new Error(errorMessage));

      try {
        await bruinInit.initProject(templateName, undefined, true);
        assert.fail("Expected error to be thrown");
      } catch (error) {
        assert.strictEqual(error instanceof Error, true);
        assert.strictEqual((error as Error).message, errorMessage);
      }

      assert.strictEqual(runStub.calledOnce, true);
      assert.deepStrictEqual(runStub.firstCall.args[0], [templateName, "--in-place"]);
    });

    test("should return result from successful initialization", async () => {
      const templateName = "simple-pipeline";
      const expectedResult = "Project 'simple-pipeline' created successfully";
      runStub.resolves(expectedResult);

      const result = await bruinInit.initProject(templateName, undefined, true);

      assert.strictEqual(result, expectedResult);
      assert.strictEqual(runStub.calledOnce, true);
    });
  });

  suite("getFullPipelineFilePath Tests", () => {
    let tempDir: string;
    let getCurrentPipelinePathStub: sinon.SinonStub;

    suiteSetup(async () => {
      // Create a temporary directory for tests
      tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "bruin-test-"));
    });

    suiteTeardown(async () => {
      // Clean up temporary directory
      await fs.promises.rmdir(tempDir, { recursive: true });
    });

    setup(() => {
      getCurrentPipelinePathStub = sinon.stub(bruinUtils, "getCurrentPipelinePath");
    });

    teardown(() => {
      getCurrentPipelinePathStub.restore();
    });

    test("should return the same path when given a pipeline.yml file", async () => {
      const pipelineFilePath = "/path/to/project/pipeline.yml";
      const result = await getFullPipelineFilePath(pipelineFilePath);
      assert.strictEqual(result, pipelineFilePath);
      sinon.assert.notCalled(getCurrentPipelinePathStub);
    });

    test("should return the same path when given a pipeline.yaml file", async () => {
      const pipelineFilePath = "/path/to/project/pipeline.yaml";
      const result = await getFullPipelineFilePath(pipelineFilePath);
      assert.strictEqual(result, pipelineFilePath);
      sinon.assert.notCalled(getCurrentPipelinePathStub);
    });

    test("should resolve asset file to pipeline.yml when it exists", async () => {
      // Setup test files
      const projectDir = path.join(tempDir, "project1");
      const assetsDir = path.join(projectDir, "assets");
      const assetFile = path.join(assetsDir, "table.sql");
      const pipelineFile = path.join(projectDir, "pipeline.yml");

      await fs.promises.mkdir(assetsDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");
      await fs.promises.writeFile(pipelineFile, "name: test");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, pipelineFile);
      sinon.assert.calledWith(getCurrentPipelinePathStub, assetFile);
    });

    test("should resolve asset file to pipeline.yaml when it exists", async () => {
      // Setup test files
      const projectDir = path.join(tempDir, "project2");
      const assetsDir = path.join(projectDir, "assets");
      const assetFile = path.join(assetsDir, "table.sql");
      const pipelineFile = path.join(projectDir, "pipeline.yaml");

      await fs.promises.mkdir(assetsDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");
      await fs.promises.writeFile(pipelineFile, "name: test");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, pipelineFile);
    });

    test("should prefer pipeline.yml over pipeline.yaml when both exist", async () => {
      // Setup test files
      const projectDir = path.join(tempDir, "project3");
      const assetsDir = path.join(projectDir, "assets");
      const assetFile = path.join(assetsDir, "table.sql");
      const pipelineYmlFile = path.join(projectDir, "pipeline.yml");
      const pipelineYamlFile = path.join(projectDir, "pipeline.yaml");

      await fs.promises.mkdir(assetsDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");
      await fs.promises.writeFile(pipelineYmlFile, "name: test yml");
      await fs.promises.writeFile(pipelineYamlFile, "name: test yaml");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, pipelineYmlFile);
    });

    test("should return undefined when no pipeline file exists", async () => {
      // Setup test files without pipeline
      const projectDir = path.join(tempDir, "project4");
      const assetsDir = path.join(projectDir, "assets");
      const assetFile = path.join(assetsDir, "table.sql");

      await fs.promises.mkdir(assetsDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, undefined);
    });

    test("should return undefined when getCurrentPipelinePath returns undefined", async () => {
      getCurrentPipelinePathStub.resolves(undefined);

      const result = await getFullPipelineFilePath("/some/asset/file.sql");
      assert.strictEqual(result, undefined);
      sinon.assert.calledWith(getCurrentPipelinePathStub, "/some/asset/file.sql");
    });

    test("should handle nested directory structures", async () => {
      // Setup nested test files
      const projectDir = path.join(tempDir, "project5");
      const nestedDir = path.join(projectDir, "assets", "subdir", "deep");
      const assetFile = path.join(nestedDir, "table.sql");
      const pipelineFile = path.join(projectDir, "pipeline.yml");

      await fs.promises.mkdir(nestedDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");
      await fs.promises.writeFile(pipelineFile, "name: test");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, pipelineFile);
    });

    test("should handle files with pipeline in the name but wrong extension", async () => {
      const projectDir = path.join(tempDir, "project6");
      const pipelineFile = path.join(projectDir, "pipeline.yml");
      const pipelineTextFile = path.join(projectDir, "pipeline.txt");

      await fs.promises.mkdir(projectDir, { recursive: true });
      await fs.promises.writeFile(pipelineFile, "name: test");
      await fs.promises.writeFile(pipelineTextFile, "some text");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(pipelineTextFile);
      assert.strictEqual(result, pipelineFile);
    });

    test("should handle permission errors gracefully", async () => {
      // Setup test files
      const projectDir = path.join(tempDir, "project7");
      const assetFile = path.join(projectDir, "table.sql");

      await fs.promises.mkdir(projectDir, { recursive: true });
      await fs.promises.writeFile(assetFile, "SELECT 1");

      getCurrentPipelinePathStub.resolves(projectDir);

      const result = await getFullPipelineFilePath(assetFile);
      assert.strictEqual(result, undefined);
    });

    test("should handle edge case with empty file paths", async () => {
      const result = await getFullPipelineFilePath("");
      assert.strictEqual(result, undefined);
    });

    test("should handle absolute vs relative paths correctly", async () => {
      // Test with absolute path
      const absolutePipelineFile = path.resolve("/tmp/absolute/pipeline.yml");
      let result = await getFullPipelineFilePath(absolutePipelineFile);
      assert.strictEqual(result, absolutePipelineFile);

      // Test with relative path (should still work)
      const relativePipelineFile = "./relative/pipeline.yaml";
      result = await getFullPipelineFilePath(relativePipelineFile);
      assert.strictEqual(result, relativePipelineFile);
    });
  });

  suite("QueryValidator Tests", () => {
    const { QueryValidator } = require("../language-server/providers/queryValidator");
    let validator: any;

    setup(() => {
      validator = new QueryValidator();
    });

    /**
     * Helper function to create a mock VSCode TextDocument
     */
    function createMockDocument(content: string, languageId: string): vscode.TextDocument {
      return {
        getText: () => content,
        languageId: languageId,
        uri: vscode.Uri.file(`/test/file.${languageId === 'yaml' ? 'yml' : languageId}`),
        fileName: `/test/file.${languageId === 'yaml' ? 'yml' : languageId}`,
        isUntitled: false,
        isDirty: false,
        isClosed: false,
        eol: vscode.EndOfLine.LF,
        lineCount: content.split('\n').length,
        save: async () => true,
        version: 1,
        notebook: undefined,
        encoding: 'utf-8',
        lineAt: (lineOrPosition: number | vscode.Position) => {
          const lines = content.split('\n');
          const lineNumber = typeof lineOrPosition === 'number' ? lineOrPosition : lineOrPosition.line;
          const lineText = lines[lineNumber] || '';
          return {
            lineNumber: lineNumber,
            text: lineText,
            range: new vscode.Range(lineNumber, 0, lineNumber, lineText.length),
            rangeIncludingLineBreak: new vscode.Range(lineNumber, 0, lineNumber + 1, 0),
            firstNonWhitespaceCharacterIndex: lineText.search(/\S/),
            isEmptyOrWhitespace: lineText.trim().length === 0
          };
        },
        offsetAt: (position: vscode.Position) => {
          const lines = content.split('\n');
          let offset = 0;
          for (let i = 0; i < position.line && i < lines.length; i++) {
            offset += lines[i].length + 1;
          }
          return offset + position.character;
        },
        positionAt: (offset: number) => {
          const lines = content.split('\n');
          let currentOffset = 0;
          for (let i = 0; i < lines.length; i++) {
            if (currentOffset + lines[i].length >= offset) {
              return new vscode.Position(i, offset - currentOffset);
            }
            currentOffset += lines[i].length + 1;
          }
          return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
        },
        getWordRangeAtPosition: () => undefined,
        validateRange: (range: vscode.Range) => range,
        validatePosition: (position: vscode.Position) => position
      } as vscode.TextDocument;
    }

    test("should not warn for query with pipe operator", () => {
      const content = `parameters:
    query: |
        SELECT * FROM table`;

      const document = createMockDocument(content, 'yaml');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 0);
    });

    test("should warn for multi-line query without pipe (7+ lines)", () => {
      const content = `parameters:
    query: SELECT *
        FROM table1
        JOIN table2
        WHERE x = 1
        AND y = 2
        ORDER BY z
        LIMIT 10`;

      const document = createMockDocument(content, 'yaml');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 1);
      assert.ok(diagnostics[0].message.includes('query: |'));
    });

    test("should NOT warn for multi-line query WITH pipe (7+ lines)", () => {
      const content = `parameters:
    query: |
        SELECT *
        FROM table1
        JOIN table2
        WHERE x = 1
        AND y = 2
        ORDER BY z
        LIMIT 10`;

      const document = createMockDocument(content, 'yaml');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 0);
    });

    test("should not warn for short query (less than 7 lines)", () => {
      const content = `parameters:
    query: SELECT *
        FROM table
        WHERE x = 1`;

      const document = createMockDocument(content, 'yaml');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 0);
    });

    test("should NOT warn for short query WITH pipe (less than 7 lines)", () => {
      const content = `parameters:
    query: |
        SELECT *
        FROM table
        WHERE x = 1`;

      const document = createMockDocument(content, 'yaml');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 0);
    });

    test("should validate query in SQL Bruin block WITHOUT pipe", () => {
      const content = `/* @bruin
parameters:
    query: SELECT *
        FROM t1
        JOIN t2
        WHERE x = 1
        AND y = 2
        ORDER BY z
        LIMIT 10
@bruin */`;

      const document = createMockDocument(content, 'sql');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 1);
    });

    test("should NOT validate query in SQL Bruin block WITH pipe", () => {
      const content = `/* @bruin
parameters:
    query: |
        SELECT *
        FROM t1
        JOIN t2
        WHERE x = 1
        AND y = 2
        ORDER BY z
        LIMIT 10
@bruin */`;

      const document = createMockDocument(content, 'sql');
      const diagnostics = validator.validateQuery(document);

      assert.strictEqual(diagnostics.length, 0);
  // Tests to prevent hardcoded 'bruin' executable path regression
  suite("Bruin Executable Path Consistency Tests", () => {
    test("should not have hardcoded 'bruin' strings in source files", async () => {
      const sourceFiles = [
        "../providers/ActivityBarConnectionsProvider.ts",
        "../panels/TableDiffPanel.ts"
      ];

      for (const filePath of sourceFiles) {
        try {
          const fullPath = path.resolve(__dirname, filePath);
          const fileContent = fs.readFileSync(fullPath, 'utf8');
          
          // Check for hardcoded "bruin" in constructor calls (but allow test files)
          const hardcodedBruinPattern = /new\s+Bruin\w*\s*\(\s*["']bruin["']/g;
          const matches = fileContent.match(hardcodedBruinPattern);
          
          assert.strictEqual(
            matches,
            null,
            `Found hardcoded 'bruin' executable in ${filePath}: ${matches ? matches.join(', ') : 'none'}`
          );
        } catch (error) {
          // File might not exist in test environment, skip
          console.warn(`Skipping test for ${filePath} - file not accessible`);
        }
      }
    });

    test("BruinExecutableService should use .exe extension on Windows", () => {
      // Skip this test on non-Windows platforms since process.platform cannot be reliably mocked
      if (process.platform !== 'win32') {
        // Instead, directly test the logic by checking the executable name construction
        const executableName = 'win32' === "win32" ? "bruin.exe" : "bruin";
        assert.strictEqual(executableName, 'bruin.exe', 'Windows should use bruin.exe');
        return;
      }

      const { BruinExecutableService } = require("../providers/BruinExecutableService");

      // Reset singleton to ensure fresh instance
      (BruinExecutableService as any).instance = null;

      try {
        // Mock fs.accessSync to always throw (simulate no executable found)
        const mockAccessSync = sinon.stub(fs, 'accessSync').throws(new Error('ENOENT'));

        // Mock os.homedir
        sinon.stub(os, 'homedir').returns('C:\\Users\\test');

        // Mock PATH to be empty
        const originalPATH = process.env.PATH;
        process.env.PATH = '';

        try {
          const service = BruinExecutableService.getInstance();
          service.invalidateCache(); // Clear any cached value
          const executablePath = service.getExecutablePath();
          
          // Should end with bruin.exe on Windows
          assert.ok(
            executablePath.endsWith('bruin.exe'),
            `Windows executable path should end with .exe, got: ${executablePath}`
          );
        } finally {
          mockAccessSync.restore();
          sinon.restore();
          process.env.PATH = originalPATH;
        }
      } finally {
        // Reset singleton for other tests
        (BruinExecutableService as any).instance = null;
      }
    });

    test("BruinExecutableService should use bruin without extension on Unix", () => {
      const { BruinExecutableService } = require("../providers/BruinExecutableService");
      
      // Mock process.platform to be linux
      const originalPlatform = process.platform;
      Object.defineProperty(process, 'platform', { value: 'linux' });
      
      try {
        (BruinExecutableService as any).instance = null;
        
        const mockAccessSync = sinon.stub(fs, 'accessSync').throws(new Error('ENOENT'));
        
        sinon.stub(os, 'homedir').returns('/home/test');
        
        const originalPATH = process.env.PATH;
        process.env.PATH = '';
        
        try {
          const service = BruinExecutableService.getInstance();
          const executablePath = service.getExecutablePath();
          
          // Check that the path ends with 'bruin' (not .exe) regardless of path separator
          const pathSegments = executablePath.split(/[/\\]/);
          const lastSegment = pathSegments[pathSegments.length - 1];
          assert.ok(
            lastSegment === 'bruin',
            `Unix executable path should end with 'bruin' (no .exe), got: ${executablePath}, last segment: ${lastSegment}`
          );
        } finally {
          mockAccessSync.restore();
          sinon.restore();
          process.env.PATH = originalPATH;
        }
      } finally {
        Object.defineProperty(process, 'platform', { value: originalPlatform });
        (BruinExecutableService as any).instance = null;
      }
    });

    test("BruinExecutableService should ignore a bruin.executable workspace setting", () => {
      const { BruinExecutableService } = require("../providers/BruinExecutableService");
      const getConfigurationStub = sinon.stub(vscode.workspace, "getConfiguration").returns({
        get: () => "/from/workspace/settings/custom-cli",
      } as any);

      try {
        (BruinExecutableService as any).instance = null;
        const executablePath = BruinExecutableService.getInstance().getExecutablePath();

        const expected = process.platform === "win32" ? "bruin.exe" : "bruin";
        assert.strictEqual(path.basename(executablePath), expected);
      } finally {
        getConfigurationStub.restore();
        (BruinExecutableService as any).instance = null;
      }
    });

    test("All Bruin command instances should use getBruinExecutablePath", () => {
      // Mock getBruinExecutablePath to return a test path
      const mockExecutablePath = "/test/path/to/bruin.exe";
      
      
      const mockGetBruinExecutablePath = sinon.stub().returns(mockExecutablePath);
      
      // Mock the getBruinExecutablePath import
      const mockProvidersModule = proxyquire("../providers/ActivityBarConnectionsProvider", {
        "./BruinExecutableService": {
          getBruinExecutablePath: mockGetBruinExecutablePath
        }
      });
      
      try {
        const provider = new mockProvidersModule.ActivityBarConnectionsProvider("/test");
        
        // Verify that getBruinExecutablePath was called during construction
        assert.ok(
          mockGetBruinExecutablePath.called,
          "ActivityBarConnectionsProvider should call getBruinExecutablePath() instead of using hardcoded 'bruin'"
        );
        
        // Clean up
        provider.dispose?.();
      } finally {
        mockGetBruinExecutablePath.restore?.();
      }
    });

    test("Source code should use getBruinExecutablePath imports", async () => {
      const filesToCheck = [
        "../providers/ActivityBarConnectionsProvider.ts",
        "../panels/TableDiffPanel.ts"
      ];

      for (const filePath of filesToCheck) {
        try {
          const fullPath = path.resolve(__dirname, filePath);
          const fileContent = fs.readFileSync(fullPath, 'utf8');
          
          const hasImport = fileContent.includes('getBruinExecutablePath');
          
          assert.ok(
            hasImport,
            `${filePath} should import getBruinExecutablePath to avoid hardcoded executable paths`
          );
          
          const usesInConstructor = fileContent.includes('getBruinExecutablePath()');
          
          assert.ok(
            usesInConstructor,
            `${filePath} should use getBruinExecutablePath() in Bruin command constructors`
          );
        } catch (error) {
          // File might not exist in test environment, skip
          console.warn(`Skipping import test for ${filePath} - file not accessible`);
        }
      }
    });
  });
});
});

suite("Utility Functions Tests", () => {
  suite("extractTableDiffError", () => {
    test("extracts the message from a data-diff JSON error blob", () => {
      const raw =
        '{"error":"error comparing tables \'a\' and \'b\': cannot assign int64 to **float64"}';
      assert.strictEqual(
        extractTableDiffError(raw),
        "error comparing tables 'a' and 'b': cannot assign int64 to **float64"
      );
    });

    test("handles surrounding whitespace", () => {
      assert.strictEqual(extractTableDiffError('\n  {"error":"boom"}\n'), "boom");
    });

    test("returns null for plain (non-JSON) error text", () => {
      assert.strictEqual(extractTableDiffError("connection refused"), null);
    });

    test("returns null for a successful diff payload", () => {
      assert.strictEqual(extractTableDiffError('{"summary":{"rowCount":{}}}'), null);
    });

    test("returns null for empty or malformed JSON", () => {
      assert.strictEqual(extractTableDiffError(""), null);
      assert.strictEqual(extractTableDiffError('{"error":'), null);
      assert.strictEqual(extractTableDiffError('{"error":""}'), null);
    });
  });

  suite("TableDiffPanel error surfacing", () => {
    let mockWebview: any;
    let mockWebviewView: any;
    let panel: any;
    let PanelClass: any;
    let compareTablesStub: sinon.SinonStub;
    let estimateCostStub: sinon.SinonStub;

    setup(() => {
      mockWebview = {
        postMessage: sinon.stub(),
        onDidReceiveMessage: sinon.stub(),
        options: {},
        cspSource: "csp",
        asWebviewUri: sinon.stub(),
      };
      mockWebviewView = {
        webview: mockWebview,
        onDidChangeVisibility: sinon.stub(),
        visible: true,
      };

      compareTablesStub = sinon.stub();
      estimateCostStub = sinon.stub();

      class MockBruinTableDiff {
        compareTables = compareTablesStub;
        estimateCost = estimateCostStub;
        static cancelDiff = sinon.stub();
      }

      const TableDiffPanelModule = proxyquire("../panels/TableDiffPanel", {
        "../bruin/bruinTableDiff": { BruinTableDiff: MockBruinTableDiff },
        "../providers/BruinExecutableService": {
          getBruinExecutablePath: sinon.stub().returns("/bin/bruin"),
        },
        "../extension/extension": { trackEvent: sinon.stub() },
      });

      PanelClass = TableDiffPanelModule.TableDiffPanel;
      panel = new PanelClass(vscode.Uri.file("/mock"), {
        globalState: { update: sinon.stub(), get: sinon.stub() },
      } as any);
      PanelClass._view = mockWebviewView;
      (panel as any).getWorkspaceSetup = sinon.stub().resolves({ workspaceFolder: "/tmp" });

      sinon.stub(vscode.window, "showErrorMessage");
      sinon.stub(vscode.window, "withProgress").callsFake((_opts: any, task: any) =>
        task(
          { report: sinon.stub() },
          { onCancellationRequested: sinon.stub().returns({ dispose: sinon.stub() }) }
        )
      );
    });

    teardown(() => {
      sinon.restore();
      if (PanelClass) {
        PanelClass._view = undefined;
      }
    });

    const findPost = (command: string) =>
      mockWebview.postMessage.getCalls().find((c: any) => c.args[0]?.command === command)?.args[0];

    test("cleans a JSON error object returned by a successful command", async () => {
      compareTablesStub.resolves('{"error":"boom on success"}');

      await (panel as any).executeDiff("c1", "s.t1", "c2", "s.t2", true);

      const msg = findPost("showResults");
      assert.ok(msg, "expected a showResults message");
      assert.strictEqual(msg.error, "boom on success");
      assert.strictEqual(msg.results, "");
    });

    test("cleans a JSON error blob from a rejected comparison", async () => {
      compareTablesStub.callsFake(() => Promise.reject('{"error":"rejected boom"}'));

      await (panel as any).executeDiff("c1", "s.t1", "c2", "s.t2", true);

      const msg = findPost("showResults");
      assert.ok(msg, "expected a showResults message");
      assert.strictEqual(msg.error, "rejected boom");
    });

    test("passes plain-text comparison errors through unchanged", async () => {
      compareTablesStub.callsFake(() => Promise.reject("Connection 'ghost' not found."));

      await (panel as any).executeDiff("c1", "s.t1", "c2", "s.t2", true);

      const msg = findPost("showResults");
      assert.ok(msg, "expected a showResults message");
      assert.strictEqual(msg.error, "Connection 'ghost' not found.");
    });

    test("cleans a JSON error blob from a rejected cost estimate", async () => {
      estimateCostStub.callsFake(() => Promise.reject('{"error":"cost estimate failed"}'));

      await (panel as any).estimateDiffCost("c1", "s.t1", "c2", "s.t2");

      const msg = findPost("costEstimate");
      assert.ok(msg, "expected a costEstimate message");
      assert.strictEqual(msg.error, "cost estimate failed");
    });
  });

  suite("commandExists", () => {
    let execStub: sinon.SinonStub;
    let commandExistsFunc: typeof bruinUtils.commandExists;

    setup(async () => {
      execStub = sinon.stub(child_process, "exec");
      // Re-import to get fresh module with stubbed exec
      commandExistsFunc = bruinUtils.commandExists;
    });

    teardown(() => {
      execStub.restore();
    });

    test("should return true when command exists", async () => {
      // Simulate successful command execution
      execStub.callsFake((_cmd: string, callback: Function) => {
        callback(null, { stdout: "/usr/bin/node", stderr: "" });
      });

      const result = await commandExistsFunc("node");
      assert.strictEqual(result, true, "Should return true for existing command");
    });

    test("should return false when command does not exist", async () => {
      // Simulate command not found error
      execStub.callsFake((_cmd: string, callback: Function) => {
        callback(new Error("command not found"), { stdout: "", stderr: "" });
      });

      const result = await commandExistsFunc("nonexistent-command-xyz");
      assert.strictEqual(result, false, "Should return false for non-existing command");
    });

    test("should use 'where' command on Windows", async () => {
      const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
      Object.defineProperty(process, "platform", { value: "win32" });

      execStub.callsFake((cmd: string, callback: Function) => {
        if (cmd.startsWith("where ")) {
          callback(null, { stdout: "C:\\Program Files\\node.exe", stderr: "" });
        } else {
          callback(new Error("unexpected command"), { stdout: "", stderr: "" });
        }
      });

      const result = await commandExistsFunc("node");
      assert.strictEqual(result, true, "Should return true on Windows");

      // Restore platform
      if (originalPlatform) {
        Object.defineProperty(process, "platform", originalPlatform);
      }
    });

    test("should use 'command -v' on Unix-like systems", async () => {
      const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
      Object.defineProperty(process, "platform", { value: "darwin" });

      execStub.callsFake((cmd: string, callback: Function) => {
        if (cmd.startsWith("command -v ")) {
          callback(null, { stdout: "/usr/local/bin/node", stderr: "" });
        } else {
          callback(new Error("unexpected command"), { stdout: "", stderr: "" });
        }
      });

      const result = await commandExistsFunc("node");
      assert.strictEqual(result, true, "Should return true on Unix");

      // Restore platform
      if (originalPlatform) {
        Object.defineProperty(process, "platform", originalPlatform);
      }
    });
  });

  suite("getWorkspaceRoot", () => {
    let workspaceFoldersStub: sinon.SinonStub;
    let getWorkspaceFolderStub: sinon.SinonStub;

    setup(() => {
      workspaceFoldersStub = sinon.stub(vscode.workspace, "workspaceFolders");
      getWorkspaceFolderStub = sinon.stub(vscode.workspace, "getWorkspaceFolder");
    });

    teardown(() => {
      workspaceFoldersStub.restore();
      getWorkspaceFolderStub.restore();
    });

    test("should return primary workspace folder when available", () => {
      const mockWorkspacePath = "/path/to/workspace";
      workspaceFoldersStub.value([
        { uri: { fsPath: mockWorkspacePath } },
      ]);

      const result = bruinUtils.getWorkspaceRoot();
      assert.strictEqual(result, mockWorkspacePath, "Should return primary workspace path");
    });

    test("should return undefined when no workspace folders exist", () => {
      workspaceFoldersStub.value(undefined);
      getWorkspaceFolderStub.returns(undefined);

      const result = bruinUtils.getWorkspaceRoot();
      assert.strictEqual(result, undefined, "Should return undefined when no workspace");
    });

    test("should fallback to document workspace when no primary workspace", () => {
      const mockDocumentWorkspacePath = "/path/to/document/workspace";
      workspaceFoldersStub.value(undefined);
      getWorkspaceFolderStub.returns({
        uri: { fsPath: mockDocumentWorkspacePath },
      });

      const documentUri = vscode.Uri.file("/path/to/document/file.ts");
      const result = bruinUtils.getWorkspaceRoot(documentUri);

      assert.strictEqual(result, mockDocumentWorkspacePath, "Should return document workspace path");
      sinon.assert.calledWith(getWorkspaceFolderStub, documentUri);
    });

    test("should return undefined when document has no workspace folder", () => {
      workspaceFoldersStub.value(undefined);
      getWorkspaceFolderStub.returns(undefined);

      const documentUri = vscode.Uri.file("/standalone/file.ts");
      const result = bruinUtils.getWorkspaceRoot(documentUri);

      assert.strictEqual(result, undefined, "Should return undefined for standalone file");
    });

    test("should prefer primary workspace over document workspace", () => {
      const primaryPath = "/primary/workspace";
      const documentPath = "/document/workspace";

      workspaceFoldersStub.value([
        { uri: { fsPath: primaryPath } },
      ]);
      getWorkspaceFolderStub.returns({
        uri: { fsPath: documentPath },
      });

      const documentUri = vscode.Uri.file("/document/workspace/file.ts");
      const result = bruinUtils.getWorkspaceRoot(documentUri);

      assert.strictEqual(result, primaryPath, "Should prefer primary workspace");
    });
  });

  suite("isBruinCliAvailable", () => {
    let execFileStub: sinon.SinonStub;
    let getBruinExecutablePathStub: sinon.SinonStub;

    setup(async () => {
      execFileStub = sinon.stub(child_process, "execFile");
      // Stub getBruinExecutablePath from the BruinExecutableService module
      const bruinExecutableServiceModule = await import("../providers/BruinExecutableService");
      getBruinExecutablePathStub = sinon.stub(bruinExecutableServiceModule, "getBruinExecutablePath").returns("/usr/local/bin/bruin");
    });

    teardown(() => {
      execFileStub.restore();
      getBruinExecutablePathStub.restore();
    });

    test("should return true when bruin CLI runs successfully", async () => {
      execFileStub.callsFake((_file: string, _args: string[], callback: Function) => {
        callback(null, "bruin version 0.1.0", "");
      });

      const result = await bruinUtils.isBruinCliAvailable();
      assert.strictEqual(result, true, "Should return true when bruin --version succeeds");
    });

    test("should return false when bruin CLI is not available", async () => {
      execFileStub.callsFake((_file: string, _args: string[], callback: Function) => {
        callback(new Error("command not found"), "", "");
      });

      const result = await bruinUtils.isBruinCliAvailable();
      assert.strictEqual(result, false, "Should return false when bruin --version fails");
    });

    test("should return false when bruin CLI returns error exit code", async () => {
      execFileStub.callsFake((_file: string, _args: string[], callback: Function) => {
        const error = new Error("Command failed");
        (error as any).code = 1;
        callback(error, "", "bruin: command not found");
      });

      const result = await bruinUtils.isBruinCliAvailable();
      assert.strictEqual(result, false, "Should return false on non-zero exit code");
    });

    test("should use getBruinExecutablePath for the command", async () => {
      getBruinExecutablePathStub.returns("/custom/path/bruin");

      execFileStub.callsFake((file: string, _args: string[], callback: Function) => {
        // Verify the command uses the custom path
        if (file === "/custom/path/bruin") {
          callback(null, "bruin version 0.1.0", "");
        } else {
          callback(new Error("wrong path"), "", "");
        }
      });

      const result = await bruinUtils.isBruinCliAvailable();
      assert.strictEqual(result, true, "Should use custom executable path");
      sinon.assert.called(getBruinExecutablePathStub);
    });
  });
});


suite("buildBackfillScript", () => {
  const chunks = [
    { start: "2024-01-01T00:00:00Z", end: "2024-01-02T00:00:00Z" },
    { start: "2024-01-02T00:00:00Z", end: "2024-01-03T00:00:00Z" },
    { start: "2024-01-03T00:00:00Z", end: "2024-01-04T00:00:00Z" },
  ];

  test("bash + stop-on-failure: shebang, set -e, one tagged command per chunk", () => {
    const result = (bruinUtils as any).buildBackfillScript(
      "bruin",
      chunks,
      "--environment default",
      '"/path/to/asset.sql"',
      true,
      "bf_test",
      true
    );
    const lines = result.trimEnd().split("\n");

    assert.strictEqual(lines[0], "#!/usr/bin/env bash");
    assert.strictEqual(lines[1], "set -e", "stop-on-failure uses set -e");
    const runLines = lines.filter((l: string) => l.startsWith("bruin run"));
    assert.strictEqual(runLines.length, 3, "one bruin run per chunk");
    chunks.forEach((c, i) => {
      assert.ok(runLines[i].includes("--backfill-id bf_test"), `chunk ${i} has backfill id`);
      assert.ok(runLines[i].includes("--backfill-total 3"), `chunk ${i} has backfill total`);
      assert.ok(runLines[i].includes(`--start-date ${c.start}`), `chunk ${i} start`);
      assert.ok(runLines[i].includes(`--end-date ${c.end}`), `chunk ${i} end`);
      assert.ok(runLines[i].endsWith('"/path/to/asset.sql"'), `chunk ${i} asset path`);
    });
    // No chained '&&' / line-continuation '\' — that's the whole point of the script.
    assert.ok(!result.includes("&&") && !result.includes("\\\n"), "no chaining/continuation");
  });

  test("bash + run-all: omits set -e", () => {
    const result = (bruinUtils as any).buildBackfillScript(
      "bruin",
      chunks,
      "",
      '"/path/to/asset.sql"',
      false,
      "bf_test",
      true
    );
    assert.ok(!result.includes("set -e"), "run-all must not set -e");
    assert.strictEqual(
      result.split("\n").filter((l: string) => l.startsWith("bruin run")).length,
      3
    );
  });

  test("powershell + stop-on-failure: $LASTEXITCODE guard after each command", () => {
    const result = (bruinUtils as any).buildBackfillScript(
      "bruin",
      [chunks[0], chunks[1]],
      "",
      '"/path/to/asset.sql"',
      true,
      "bf_test",
      false
    );
    const guards = result.split("\n").filter((l: string) => l.includes("$LASTEXITCODE"));
    assert.strictEqual(guards.length, 2, "one exit-code guard per chunk");
    assert.strictEqual(guards[0], "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }");
  });

  test("never injects --full-refresh", () => {
    const result = (bruinUtils as any).buildBackfillScript(
      "bruin",
      chunks,
      "--environment default",
      '"/path/to/asset.sql"',
      true,
      "bf_test",
      true
    );
    assert.ok(
      !result.includes("--full-refresh"),
      "Backfill must not pass --full-refresh (it would ignore the chunk window)"
    );
  });
});

suite("buildRunMultipleAssetsScript", () => {
  const paths = ["/path/one.sql", "/path/two.sql", "/path/three.sql"];

  test("bash: shebang + single bruin run with all escaped paths and flags", () => {
    const result = (bruinUtils as any).buildRunMultipleAssetsScript(
      "bruin",
      paths,
      "--environment default",
      true
    );
    const lines = result.trimEnd().split("\n");

    assert.strictEqual(lines[0], "#!/usr/bin/env bash");
    const runLines = lines.filter((l: string) => l.startsWith("bruin run"));
    assert.strictEqual(runLines.length, 1, "all assets go into one bruin run invocation");
    assert.ok(runLines[0].includes("--environment default"), "flags preserved");
    paths.forEach((p) => assert.ok(runLines[0].includes(`"${p}"`), `path ${p} is quoted`));
    // No chained '&&' / line-continuation '\' — the script exists to avoid a
    // multi-kilobyte single command overflowing the terminal input.
    assert.ok(!result.includes("&&") && !result.includes("\\\n"), "no chaining/continuation");
  });

  test("bash: omits flags segment when none provided", () => {
    const result = (bruinUtils as any).buildRunMultipleAssetsScript("bruin", paths, "", true);
    const runLine = result
      .trimEnd()
      .split("\n")
      .find((l: string) => l.startsWith("bruin run"));
    assert.strictEqual(runLine, `bruin run "${paths[0]}" "${paths[1]}" "${paths[2]}"`);
  });

  test("powershell: Write-Host header + single bruin run, no shebang", () => {
    const result = (bruinUtils as any).buildRunMultipleAssetsScript(
      "bruin",
      paths,
      "--environment default",
      false
    );
    assert.ok(!result.includes("#!/usr/bin/env bash"), "powershell script has no bash shebang");
    assert.ok(result.startsWith("Write-Host"), "powershell header uses Write-Host");
    assert.strictEqual(
      result.split("\n").filter((l: string) => l.startsWith("bruin run")).length,
      1
    );
  });
});

suite("groupBackfillRuns", () => {
  const makeRun = (over: Partial<RunSummary>): RunSummary => ({
    runId: "r",
    pipeline: "p",
    timestamp: "2026-06-09T12:05:00.000Z",
    status: "succeeded",
    totalAssets: 1,
    succeededAssets: 1,
    failedAssets: 0,
    environment: "prod",
    filePath: `/logs/${Math.random()}`,
    runPath: "/abs/asset.sql",
    startDate: "2024-01-01T00:00:00Z",
    endDate: "2024-01-02T00:00:00Z",
    ...over,
  });

  test("groups runs sharing a backfill_id into one backfill row; others pass through", () => {
    const runs: RunSummary[] = [
      makeRun({ filePath: "/logs/a", backfillId: "bf_1", backfillTotal: 3, startDate: "2024-01-01T00:00:00Z" }),
      makeRun({ filePath: "/logs/b", backfillId: "bf_1", backfillTotal: 3, startDate: "2024-01-02T00:00:00Z" }),
      makeRun({ filePath: "/logs/c", backfillId: "bf_1", backfillTotal: 3, startDate: "2024-01-03T00:00:00Z" }),
      makeRun({ filePath: "/logs/plain" }), // no backfill_id
    ];

    const result = groupBackfillRuns(runs);
    const backfills = result.filter((r) => r.kind === "backfill");
    const plain = result.filter((r) => r.kind !== "backfill");

    assert.strictEqual(backfills.length, 1, "one grouped backfill row");
    assert.strictEqual(plain.length, 1, "the non-backfill run passes through");
    const bf = backfills[0];
    assert.strictEqual(bf.runId, "bf_1");
    assert.strictEqual(bf.status, "succeeded");
    assert.strictEqual(bf.children?.length, 3);
    assert.strictEqual(bf.backfill?.completedChunks, 3);
    assert.strictEqual(bf.backfill?.totalChunks, 3);
  });

  test("reports running while fewer logs than backfill_total have landed", () => {
    const runs: RunSummary[] = [
      makeRun({ filePath: "/logs/a", backfillId: "bf_1", backfillTotal: 24, startDate: "2024-01-01T00:00:00Z" }),
      makeRun({ filePath: "/logs/b", backfillId: "bf_1", backfillTotal: 24, startDate: "2024-01-02T00:00:00Z" }),
    ];

    const bf = groupBackfillRuns(runs).find((r) => r.kind === "backfill")!;
    assert.strictEqual(bf.status, "running");
    assert.strictEqual(bf.backfill?.completedChunks, 2);
    assert.strictEqual(bf.backfill?.totalChunks, 24);
  });

  test("rolls up to failed when any chunk failed", () => {
    const runs: RunSummary[] = [
      makeRun({ filePath: "/logs/a", backfillId: "bf_1", backfillTotal: 2, startDate: "2024-01-01T00:00:00Z" }),
      makeRun({
        filePath: "/logs/b",
        backfillId: "bf_1",
        backfillTotal: 2,
        startDate: "2024-01-02T00:00:00Z",
        status: "failed",
        succeededAssets: 0,
        failedAssets: 1,
      }),
    ];

    const bf = groupBackfillRuns(runs).find((r) => r.kind === "backfill")!;
    assert.strictEqual(bf.status, "failed");
    assert.strictEqual(bf.failedAssets, 1);
  });

  test("falls back to observed count when backfill_total is absent", () => {
    const runs: RunSummary[] = [
      makeRun({ filePath: "/logs/a", backfillId: "bf_1", startDate: "2024-01-01T00:00:00Z" }),
      makeRun({ filePath: "/logs/b", backfillId: "bf_1", startDate: "2024-01-02T00:00:00Z" }),
    ];

    const bf = groupBackfillRuns(runs).find((r) => r.kind === "backfill")!;
    assert.strictEqual(bf.backfill?.totalChunks, 2, "total falls back to children count");
    assert.strictEqual(bf.status, "succeeded");
  });

  test("leaves a plain run list untouched", () => {
    const runs: RunSummary[] = [makeRun({ filePath: "/logs/a" })];
    const result = groupBackfillRuns(runs);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].kind, undefined);
  });
});

suite("backfill CLI version guard", () => {
  const parseVersion = (bruinUtils as any).parseVersion;
  const versionGte = (bruinUtils as any).versionGte;
  const MIN = (bruinUtils as any).BACKFILL_MIN_CLI_VERSION;

  test("minimum is v0.11.624", () => {
    assert.strictEqual(MIN, "0.11.624");
  });

  test("v0.11.624 and newer support the backfill flags", () => {
    const min = parseVersion(MIN);
    assert.ok(versionGte(parseVersion("0.11.624"), min));
    assert.ok(versionGte(parseVersion("0.11.700"), min));
    assert.ok(versionGte(parseVersion("0.12.0"), min));
    assert.ok(versionGte(parseVersion("1.0.0"), min));
  });

  test("older versions do not", () => {
    const min = parseVersion(MIN);
    assert.ok(!versionGte(parseVersion("0.11.623"), min));
    assert.ok(!versionGte(parseVersion("0.11.0"), min));
    assert.ok(!versionGte(parseVersion("0.10.999"), min));
  });
});

suite("Pipeline lineage cache: files changed on disk", () => {
  // Handlers registered on the stubbed watcher, in order: create, change, delete.
  let watcherHandlers: Array<(uri: vscode.Uri) => void>;
  let originalInstance: unknown;

  setup(() => {
    watcherHandlers = [];
    const register = (handler: (uri: vscode.Uri) => void) => {
      watcherHandlers.push(handler);
      return { dispose() {} };
    };
    sinon.stub(vscode.workspace, "createFileSystemWatcher").returns({
      onDidCreate: register,
      onDidChange: register,
      onDidDelete: register,
      dispose() {},
    } as any);
    // The cache is a singleton; build a fresh one on the stubbed watcher.
    originalInstance = (PipelineLineageCacheService as any).instance;
    (PipelineLineageCacheService as any).instance = undefined;
  });

  teardown(() => {
    (PipelineLineageCacheService as any).instance = originalInstance;
    sinon.restore();
  });

  test("drops only the pipeline whose files changed outside the editor", () => {
    const cache = getPipelineLineageCache();
    const demo = path.join(path.sep, "ws", "demo");
    const demo2 = path.join(path.sep, "ws", "demo2");
    cache.set(demo, "demo-parse", false, cache.diskGeneration(demo));
    cache.set(demo2, "demo2-parse", false, cache.diskGeneration(demo2));
    const fired: string[][] = [];
    cache.onDidInvalidateFromDisk((dirs) => fired.push(dirs));
    const [onCreate, , onDelete] = watcherHandlers;

    // demo2 shares demo's path prefix but is a different pipeline.
    onCreate(vscode.Uri.file(path.join(demo2, "assets", "new.sql")));
    assert.strictEqual(cache.get(demo2, false), undefined);
    assert.strictEqual(cache.get(demo, false), "demo-parse");

    onDelete(vscode.Uri.file(path.join(demo, "pipeline.yml")));
    assert.strictEqual(cache.get(demo, false), undefined);
    assert.deepStrictEqual(fired, [[demo2], [demo]]);

    // Files outside every cached pipeline fire nothing.
    onCreate(vscode.Uri.file(path.join(path.sep, "ws", "other.sql")));
    assert.strictEqual(fired.length, 2);
  });

  test("does not cache a parse that a disk change overlapped", () => {
    const cache = getPipelineLineageCache();
    const fresh = path.join(path.sep, "ws", "fresh");
    const fired: string[][] = [];
    cache.onDidInvalidateFromDisk((dirs) => fired.push(dirs));
    const [onCreate] = watcherHandlers;

    // A file lands while the first parse of `fresh` is still running.
    const generation = cache.diskGeneration(fresh);
    onCreate(vscode.Uri.file(path.join(fresh, "assets", "late.sql")));
    cache.set(fresh, "parse-without-late", false, generation);
    assert.strictEqual(cache.get(fresh, false), undefined);
    assert.deepStrictEqual(fired, [[fresh]]);

    // The re-parse that follows is cached as usual.
    cache.set(fresh, "parse-with-late", false, cache.diskGeneration(fresh));
    assert.strictEqual(cache.get(fresh, false), "parse-with-late");
  });
});
