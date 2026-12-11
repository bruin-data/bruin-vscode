/* eslint-disable @typescript-eslint/naming-convention */
import { Disposable, Webview, WebviewPanel, window, Uri, ViewColumn, workspace } from "vscode";
import { getUri } from "../utilities/getUri";
import { getNonce } from "../utilities/getNonce";
import { trackEvent } from "../extension/extension";
import {
  BruinValidate,
  BruinRenderDdl,
  bruinWorkspaceDirectory,
  checkCliVersion,
  createIntegratedTerminal,
  getCurrentPipelinePath,
  runInIntegratedTerminal,
  runBruinCommandInIntegratedTerminal,
  formatInIntegratedTerminal,
  escapeFilePath,
  runMultipleAssetsInTerminal,
  runBackfillInTerminal,
  supportsBackfillFlags,
  BACKFILL_MIN_CLI_VERSION,
} from "../bruin";
import { BruinFill } from "../bruin/bruinFill";
import { BruinLockDependencies } from "../bruin/bruinLockDependencies";
import { BruinInit } from "../bruin/bruinInit";
import * as vscode from "vscode";
import { renderCommandWithFlags } from "../extension/commands/renderCommand";
import {
  convertFileToAssetCommand,
  parseAssetCommand,
  parsePipelineCommand,
  patchAssetCommand,
  patchPipelineCommand,
} from "../extension/commands/parseAssetCommand";
import { getEnvListCommand } from "../extension/commands/getEnvListCommand";
import { BruinInstallCLI } from "../bruin/bruinInstallCli";
import {
  createConnection,
  deleteConnection,
  getConnections,
  getConnectionsListFromSchema,
  getIngestrSourceTables,
  replaceConnection,
  runVaultMoveStep,
  createVault,
  testConnection,
} from "../extension/commands/manageConnections";
import { createEnvironment, deleteEnvironment, updateEnvironment } from "../extension/commands/manageEnvironments";
import {
  getMcpIntegrationStatuses,
  installMcpIntegration,
  uninstallMcpIntegration,
  getCustomMcpConfigStatuses,
  setCustomMcpConfig,
  normalizeCustomConfigPath,
  McpClientId,
  McpVariant,
} from "../extension/commands/manageMcpIntegrations";
import { openGlossary } from "../bruin/bruinGlossaryUtility";
import { QueryPreviewPanel } from "./QueryPreviewPanel";
import { 
  getBruinExecutablePath
} from "../providers/BruinExecutableService";
import path = require("path");
import { isBruinAsset } from "../utilities/helperUtils";
import { BRUIN_FILE_EXTENSIONS } from "../constants";
import { BruinInternalParse } from "../bruin/bruinInternalParse";
import { BruinInternalListTemplates } from "../bruin/bruinInternalListTemplates";
import { BruinInternalAssetMetadata } from "../bruin/bruinInternalAssetMetadata";
import { BruinLineageInternalParse } from "../bruin/bruinFlowLineage";

import { getDefaultCheckboxSettings, getDefaultExcludeTag, getFormatSqlfluff, getSensorModeSetting } from "../extension/configuration";
import { exec } from "child_process";
import { flowLineageCommand } from "../extension/commands/FlowLineageCommand";

/**
 * This class manages the state and behavior of Bruin webview panels.
 *
 * It contains all the data and methods for:
 *
 * - Creating and rendering Bruin webview panels
 * - Properly cleaning up and disposing of webview resources when the panel is closed
 * - Setting the HTML (and by proxy CSS/JavaScript) content of the webview panel
 * - Setting message listeners so data can be passed between the webview and extension
 */
export class BruinPanel {
  public static currentPanel: BruinPanel | undefined;
  public static readonly viewId = "bruin.panel";
  private static _extensionContext: vscode.ExtensionContext | undefined;
  private static readonly CLOUD_MCP_BEARER_TOKEN_SECRET_KEY = "bruin.mcp.cloudBearerToken";
  private static readonly CUSTOM_MCP_CONFIG_PATHS_KEY = "bruin.mcp.customConfigPaths";
  private readonly _panel: WebviewPanel;
  private readonly _extensionUri: Uri;
  private _disposables: Disposable[] = [];
  private _lastRenderedDocumentUri: Uri | undefined;
  private _flags: string = "";
  private _assetDetectionDebounceTimer: NodeJS.Timeout | undefined;
  private _assetDetectionGeneration: number = 0;
  private _lastDetectedFilePath: string | undefined;
  private _renderDebounceTimer: NodeJS.Timeout | undefined;
  private _cliInstalled: boolean | null = null;
  private _initialSettingsOnlyMode: boolean = false;
  private _hasRecreatedFromSettingsOnly: boolean = false;
  private _currentStartDate: string = "";
  private _currentEndDate: string = "";
  private _currentEnvironment: string = "";
  private _sensorModeSetting: string = "skip";
  // Assets with an asset-metadata CLI call currently in flight, so duplicate
  // requests for the same file (fired several times per switch) are coalesced.
  private _metadataInFlight = new Set<string>();

  public static setExtensionContext(context: vscode.ExtensionContext): void {
    BruinPanel._extensionContext = context;
  }

  /**
   * Persistent cache of the last known CLI install status so a fresh webview
   * can boot directly into the main UI when the user has the CLI installed,
   * instead of flashing the install screen while we await `bruin --version`.
   */
  private static readonly CLI_INSTALLED_CACHE_KEY = "bruin.cli.installedCache";

  private static getCachedCliInstalled(): boolean | null {
    const ctx = BruinPanel._extensionContext;
    if (!ctx) return null;
    const cached = ctx.globalState.get<boolean | undefined>(BruinPanel.CLI_INSTALLED_CACHE_KEY);
    return typeof cached === "boolean" ? cached : null;
  }

  private static async setCachedCliInstalled(installed: boolean): Promise<void> {
    const ctx = BruinPanel._extensionContext;
    if (!ctx) return;
    if (ctx.globalState.get<boolean | undefined>(BruinPanel.CLI_INSTALLED_CACHE_KEY) === installed) {
      return; // no-op write avoidance
    }
    await ctx.globalState.update(BruinPanel.CLI_INSTALLED_CACHE_KEY, installed);
  }

  private static getCustomMcpConfigPaths(): string[] {
    const stored = BruinPanel._extensionContext?.globalState.get<string[]>(
      BruinPanel.CUSTOM_MCP_CONFIG_PATHS_KEY
    );
    return Array.isArray(stored) ? stored.filter((entry) => typeof entry === "string") : [];
  }

  private static async setCustomMcpConfigPaths(paths: string[]): Promise<void> {
    const unique = Array.from(new Set(paths));
    await BruinPanel._extensionContext?.globalState.update(
      BruinPanel.CUSTOM_MCP_CONFIG_PATHS_KEY,
      unique
    );
  }

  private async postCustomMcpStatuses(variant: McpVariant): Promise<void> {
    try {
      const statuses = await getCustomMcpConfigStatuses(BruinPanel.getCustomMcpConfigPaths(), variant);
      this._panel.webview.postMessage({
        command: "mcp-custom-config-status-message",
        payload: { status: "success", message: statuses, variant },
      });
    } catch (error) {
      this._panel.webview.postMessage({
        command: "mcp-custom-config-status-message",
        payload: { status: "error", message: `Failed to load custom MCP status: ${error}`, variant },
      });
    }
  }

  /**
   * The BruinPanel class private constructor (called only from the render method).
   *
   * @param panel A reference to the webview panel
   * @param extensionUri The URI of the directory containing the extension
   */
  private constructor(panel: WebviewPanel, extensionUri: Uri) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    const defaultSettings = getDefaultCheckboxSettings();
    this._checkboxState = {
      "Full-Refresh": false, // This remains explicitly false
      "Interval-modifiers": defaultSettings.defaultIntervalModifiers,
      "Exclusive-End-Date": defaultSettings.defaultExclusiveEndDate,
      "Push-Metadata": defaultSettings.defaultPushMetadata,
      "Apply-Sensor-Mode": defaultSettings.defaultApplySensorMode,
    };
    this._sensorModeSetting = getSensorModeSetting();
    const iconPath = Uri.joinPath(extensionUri, "img", "bruin-logo-sm128.png");
    panel.iconPath = { light: iconPath, dark: iconPath };
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._disposables.push(
      workspace.onDidSaveTextDocument(async (editor) => {

        if (editor && editor.uri.fsPath.endsWith(".bruin.yml")) {
          getEnvListCommand(this._lastRenderedDocumentUri);
          getConnections(this._lastRenderedDocumentUri);
        }
        if (editor && editor.uri) {

          this._lastRenderedDocumentUri = editor.uri;
          await this._handleAssetDetection(this._lastRenderedDocumentUri);
          // Keep SQL preview up to date while typing without recreating the panel
          this._scheduleSqlPreviewRender(this._lastRenderedDocumentUri);
        }
      }),

      // Watch for external changes to .bruin.yml files (e.g., from bruin init)
      workspace.createFileSystemWatcher("**/.bruin.yml").onDidChange(async (uri) => {

        getEnvListCommand(this._lastRenderedDocumentUri);
        getConnections(this._lastRenderedDocumentUri);
        
        // Also refresh the activity bar connections
        vscode.commands.executeCommand('bruin.refreshConnections');
      }),

      // Watch for changes to pipeline.yml and pipeline.yaml files
      workspace.createFileSystemWatcher("**/pipeline.{yml,yaml}").onDidChange(async (uri) => {
        // Send file-changed message to webview to refresh variables
        this._panel.webview.postMessage({
          command: "file-changed",
          filePath: uri.fsPath,
        });
      }),

      window.onDidChangeActiveTextEditor(async (editor) => {
        // One-time recreation only if the panel was originally created in settings-only (no active editor)
        // and we are seeing the first active editor. Ignore subsequent focus toggles.
        if (this._initialSettingsOnlyMode && !this._hasRecreatedFromSettingsOnly && editor && editor.document?.uri) {
          const extUri = this._extensionUri;
          this._hasRecreatedFromSettingsOnly = true;
          setTimeout(() => {
            try {
              this.dispose();
            } finally {
              BruinPanel.render(extUri);
            }
          }, 0);
          return;
        }

        if (editor && editor.document.uri) {
          const newFilePath = editor.document.uri.fsPath;
          const previousFilePath = this._lastRenderedDocumentUri?.fsPath;
          
          this._lastRenderedDocumentUri = editor.document.uri;

          // Skip refresh if returning to the same .bruin.yml file to preserve UI state
          const isBruinConfigFile = newFilePath.endsWith(".bruin.yml") || newFilePath.endsWith(".bruin.yaml");
          const isSameBruinFile = isBruinConfigFile && newFilePath === previousFilePath;
          
          if (isSameBruinFile) {
            // Don't refresh if returning to the same .bruin.yml file
            return;
          }

          // Send current file path to webview
          this._panel.webview.postMessage({
            command: "file-changed",
            filePath: newFilePath,
            assetDetailsPending: true,
          });
          
          await this._handleAssetDetection(this._lastRenderedDocumentUri);
        }
      }),
      vscode.workspace.onDidRenameFiles((e) => {
        e.files.forEach((file) => {
          if (this._lastRenderedDocumentUri?.fsPath === file.oldUri.fsPath) {
            this._lastRenderedDocumentUri = file.newUri;
    
          }
        });
      }),

      vscode.workspace.onDidCreateFiles(async (e) => {
        for (const file of e.files) {
          const filePath = file.fsPath;
          const fileExt = this._getFileExtension(filePath);
          const isSupportedFileType = ["py", "sql", "yml", "yaml"].includes(fileExt);
          const inAssetsFolder = await this._isInAssetsFolder(filePath);
          
          if (inAssetsFolder && isSupportedFileType) {
            if (window.activeTextEditor && window.activeTextEditor.document.uri.fsPath === filePath) {
              this._lastRenderedDocumentUri = file;
              this._panel.webview.postMessage({
                command: "file-changed",
                filePath: filePath,
                assetDetailsPending: true,
              });
              await this._handleAssetDetection(file);
            }
          }
        }
      }),

      // Keep the open panel in sync when the sensor-mode setting changes, so the
      // run command uses the current mode instead of the value read at panel open.
      workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("bruin.run.sensorMode")) {
          this._sensorModeSetting = getSensorModeSetting();
          this._panel.webview.postMessage({
            command: "sensorModeSettingChanged",
            sensorModeSetting: this._sensorModeSetting,
          });
        }
      })
    );

    // Capture initial mode to know if we started from Welcome/settings-only
    this._initialSettingsOnlyMode = !window.activeTextEditor;
    if (window.activeTextEditor) {
      this._lastRenderedDocumentUri = window.activeTextEditor.document.uri;
    }
    
    this._initializeWebview(extensionUri);
  }

  private async _initializeWebview(extensionUri: Uri): Promise<void> {
    // Boot the webview with the last-known CLI install status so users who
    // already have the CLI don't see the install screen flash while we
    // re-verify in the background.
    const cachedCliInstalled = BruinPanel.getCachedCliInstalled();
    this._panel.webview.html = this._getWebviewContent(
      this._panel.webview,
      extensionUri,
      cachedCliInstalled,
    );
    this._lastRenderedDocumentUri = window.activeTextEditor?.document.uri;
    this._setWebviewMessageListener(this._panel.webview);

    this._checkCliStatus();
  }
  private async _checkCliStatus(): Promise<void> {
    try {
      const bruinInstaller = new BruinInstallCLI();
      const detectionTimeoutMs = 2000;
      let timedOut = false;
      const timeoutPromise = new Promise<{ installed: boolean; isWindows: boolean; gitAvailable: boolean }>((resolve) => {
        setTimeout(() => {
          timedOut = true;
          resolve({ installed: false, isWindows: process.platform === 'win32', gitAvailable: false });
        }, detectionTimeoutMs);
      });

      // Keep a reference to the real check so we can still react to its result
      // when the timeout wins the race (slow `bruin --version` on cold shells).
      const realCheck = bruinInstaller.checkBruinCliInstallation();
      realCheck
        .then((real) => {
          // Cache the real answer regardless of who won the race.
          void BruinPanel.setCachedCliInstalled(real.installed);
          // If the timeout already pushed a "not installed" fallback to the
          // webview, send a corrected status now that the real check has
          // returned, so the UI flips off the install screen.
          if (timedOut) {
            this._cliInstalled = real.installed;
            this._panel.webview.postMessage({
              command: "bruinCliInstallationStatus",
              installed: real.installed,
              isWindows: real.isWindows,
              gitAvailable: real.gitAvailable,
            });
            if (real.installed && this._lastRenderedDocumentUri) {
              this._runPostInstallSideEffects(this._lastRenderedDocumentUri).catch(() => {});
            }
          }
        })
        .catch(() => {
          // Real check threw — treat as "not installed" so we don't keep
          // showing the main UI on cold opens only to flip back to the
          // install screen each time. The webview message itself is sent
          // by the outer catch (or by the timed-out path, which already
          // pushed `installed: false`).
          void BruinPanel.setCachedCliInstalled(false);
        });

      const { installed, isWindows, gitAvailable } = await Promise.race([
        realCheck,
        timeoutPromise,
      ]);
      this._cliInstalled = installed;
      this._panel.webview.postMessage({
        command: "bruinCliInstallationStatus",
        installed,
        isWindows,
        gitAvailable,
      });
      if (installed && this._lastRenderedDocumentUri) {
        await this._runPostInstallSideEffects(this._lastRenderedDocumentUri);
      }
    } catch (error) {
      this._cliInstalled = false;
      // Persist so the next cold open doesn't flash the cached "installed"
      // main UI before flipping back to the install screen. The `realCheck`
      // catch handler also writes this, but doing it here as well covers the
      // case where the synchronous spawn failed before realCheck was even
      // created (defensive — `bruinInstaller.checkBruinCliInstallation()`
      // shouldn't throw synchronously today, but we don't want to depend
      // on that).
      void BruinPanel.setCachedCliInstalled(false);
      this._panel.webview.postMessage({
        command: "bruinCliInstallationStatus",
        installed: false,
        isWindows: process.platform === "win32",
        gitAvailable: false,
      });
    }
  }

  /**
   * Side effects we run once we know the CLI is installed: parse the asset,
   * fetch the env list, etc. Extracted so it can run either from the racing
   * timeout path or from the late real-check follow-up.
   */
  private async _runPostInstallSideEffects(uri: Uri): Promise<void> {
    const filePath = uri.fsPath;
    const isActualAsset = await this._isAssetFile(filePath);
    if (isActualAsset) {
      parseAssetCommand(uri);
    } else {
      await this._handleAssetDetection(uri);
    }
    getEnvListCommand(uri);
  }


  public static restore(panel: WebviewPanel, extensionUri: Uri): BruinPanel {
    const bruinPanel = new BruinPanel(panel, extensionUri);
    bruinPanel._panel.webview.postMessage({
      command: 'setDefaultCheckboxStates',
      payload: bruinPanel._checkboxState,
      sensorModeSetting: bruinPanel._sensorModeSetting
    });
    return bruinPanel;
  }

  public static postMessage(
    name: string,
    data: string | { status: string; message: string | any; [key: string]: any },
    panelType?: string
  ) {
    if (BruinPanel.currentPanel?._panel) {
      BruinPanel.currentPanel._panel.webview.postMessage({
        command: name,
        payload: data,
      });
    }
  }

  /**
   * Posts CLI version status to the webview in the expected format.
   */
  public postVersionStatus(versionStatus: { status: string; current?: string; latest?: string }): void {
    this._panel.webview.postMessage({
      command: "bruinCliVersionStatus",
      versionStatus,
    });
  }

  /**
   * Renders the current webview panel if it exists otherwise a new webview panel
   * will be created and displayed.
   *
   * @param extensionUri The URI of the directory containing the extension.
   */
  public static render(extensionUri: Uri) {
    const column = ViewColumn.Beside;

    if (this.currentPanel) {
      this.currentPanel._panel.reveal(column, true);
    } else {
      const panel = window.createWebviewPanel(this.viewId, "Bruin", column, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          Uri.joinPath(extensionUri, "img"),
          Uri.joinPath(extensionUri, "out"),
          Uri.joinPath(extensionUri, "webview-ui/build"),
        ],
      });

      this.currentPanel = new BruinPanel(panel, extensionUri);
    }
    if (this.currentPanel) {
      this.currentPanel._panel.webview.postMessage({
        command: "setDefaultCheckboxStates",
        payload: this.currentPanel._checkboxState,
        sensorModeSetting: this.currentPanel._sensorModeSetting,
      });
    }
  }

  /**
   * Cleans up and disposes of webview resources when the webview panel is closed.
   */
  public dispose() {
    BruinPanel.currentPanel = undefined;

    // Clear any pending asset detection timer
    if (this._assetDetectionDebounceTimer) {
      clearTimeout(this._assetDetectionDebounceTimer);
      this._assetDetectionDebounceTimer = undefined;
    }

    // Clear any pending SQL render timer
    if (this._renderDebounceTimer) {
      clearTimeout(this._renderDebounceTimer);
      this._renderDebounceTimer = undefined;
    }

    // Dispose of the current webview panel
    this._panel.dispose();

    // Dispose of all disposables (i.e. commands) for the current webview panel
    while (this._disposables.length) {
      const disposable = this._disposables.pop();
      if (disposable) {
        disposable.dispose();
      }
    }
  }

  /**
   * Defines and returns the HTML that should be rendered within the webview panel.
   *
   * @remarks This is also the place where references to the Vue webview build files
   * are created and inserted into the webview HTML.
   *
   * @param webview A reference to the extension webview
   * @param extensionUri The URI of the directory containing the extension
   * @returns A template string literal containing the HTML that should be
   * rendered within the webview panel
   */
  private readonly relevantFileExtensions = BRUIN_FILE_EXTENSIONS;

  private _getWebviewContent(webview: Webview, extensionUri: Uri, initialCliStatus: boolean | null = null): string {
    const stylesUri = getUri(webview, extensionUri, ["webview-ui", "build", "assets", "index.css"]);
    const scriptUri = getUri(webview, extensionUri, ["webview-ui", "build", "assets", "index.js"]);
    const codiconsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, "webview-ui", "build", "assets", "codicon.css")
    );
    const highlightStylesUri = getUri(webview, extensionUri, [
      "webview-ui",
      "build",
      "assets",
      "github-dark-dimmed.css",
    ]);
    const scriptUriCustomElt = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, "webview-ui", "build", "assets", "custom-elements.js")
    );

    const stylesUriCustomElt = getUri(webview, extensionUri, [
      "webview-ui",
      "build",
      "assets",
      "custom-elements.css",
    ]);
    const nonce = getNonce();

    // Tip: Install the es6-string-html VS Code extension to enable code highlighting below
    return /*html*/ `
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <meta http-equiv="Content-Security-Policy" content="
            default-src 'none';
            img-src ${webview.cspSource} https:;
            script-src 'nonce-${nonce}' ${webview.cspSource} https://cdn.rudderlabs.com/ https://cdn.rudderstack.com/ https://api.rudderstack.com;
            connect-src https://api.rudderstack.com https://events-rs.getbruin.com;
            style-src ${webview.cspSource} 'unsafe-inline';
            font-src ${webview.cspSource};
         ">
          <link rel="stylesheet" type="text/css" href="${stylesUri}">
          <link rel="stylesheet" href="${stylesUriCustomElt}">
          <link rel="stylesheet" href="${codiconsUri}">
          <link rel="stylesheet" href="${highlightStylesUri}">
          <title>Bruin Panel</title>
          <script nonce="${nonce}">
            // Set initial CLI status before Vue app loads (null = unknown)
            window.initialBruinCliStatus = ${initialCliStatus === null ? 'null' : initialCliStatus};
          </script>
        </head>
        <body>
          <div id="app"></div>
          <script type="module" nonce="${nonce}" src="${scriptUri}">
                window.onerror = function(message, source, lineno, colno, error) {
                console.error('Webview error:', message, 'at line:', lineno, 'source:', source, 'error:', error);
              };
          </script>
          <script type="module" nonce="${nonce}" src="${scriptUriCustomElt}">
                window.onerror = function(message, source, lineno, colno, error) {
                console.error('Webview error:', message, 'at line:', lineno, 'source:', source, 'error:', error);
              };
          </script>        
        </body>
      </html>
    `;
  }

  /**
   * Sets up an event listener to listen for messages passed from the webview context and
   * executes code based on the message that is recieved.
   *
   * @param webview A reference to the extension webview
   * @param context A reference to the extension context
   */
  private _setWebviewMessageListener(webview: Webview) {
    this._panel.webview.postMessage({
      command: "init",
      panelType: "bruin",
      lastRenderedDocument: this._lastRenderedDocumentUri
        ? this._lastRenderedDocumentUri.fsPath
        : null,
      checkboxState: this._checkboxState,
      settingsOnlyMode: !window.activeTextEditor,
    });

    webview.onDidReceiveMessage(
      async (message: any) => {
        const command = message.command;
        switch (command) {
          case "bruin.validateAll":
            trackEvent("Command Executed", { command: "validateAll", source: "extension" });
            let bruinWorkspaceDir: string | undefined;

            if (this._lastRenderedDocumentUri) {
              bruinWorkspaceDir = await bruinWorkspaceDirectory(this._lastRenderedDocumentUri.fsPath);
            }
            
            if (!bruinWorkspaceDir) {
              const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
              if (!workspaceFolder) {
                console.error("No workspace folder found.");
                return;
              }
              bruinWorkspaceDir = await bruinWorkspaceDirectory(workspaceFolder.uri.fsPath);
            }

            if (!bruinWorkspaceDir) {
              console.error("No Bruin workspace directory found. Make sure .bruin.yml exists in the project.");
              return;
            }

            const validatorAll = new BruinValidate(
              getBruinExecutablePath(),
              bruinWorkspaceDir
            );

            const defaultExcludeTag = getDefaultExcludeTag();
            const fullRefreshAll = this._checkboxState["Full-Refresh"] || false;
            await validatorAll.validate(bruinWorkspaceDir, {}, defaultExcludeTag, fullRefreshAll);
            break;
          case "bruin.checkTelemtryPreference":
            const config = workspace.getConfiguration("bruin");
            const telemetryEnabled = config.get<boolean>("telemetry.enabled");
            this._panel.webview.postMessage({
              command: "setTelemetryPreference",
              payload: telemetryEnabled,
            });
            break;
          case "bruin.validateCurrentPipeline":
            trackEvent("Command Executed", { command: "validateCurrentPipeline", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              console.error("No active document to validate.");
              return;
            }
            const currAssetPath = this._lastRenderedDocumentUri.fsPath;
            const currentPipelinePath = await getCurrentPipelinePath(currAssetPath || "");

            if (!currentPipelinePath) {
              console.error("No pipeline found for the current asset.");
              return;
            }

            const pipelineValidator = new BruinValidate(getBruinExecutablePath(), "");

            try {
              // Get default exclude tag
              const excludeTag = getDefaultExcludeTag();
              const fullRefreshPipeline = this._checkboxState["Full-Refresh"] || false;
              // Pass the exclude tag to validate method
      
              await pipelineValidator.validate(currentPipelinePath, {}, excludeTag, fullRefreshPipeline);
            } catch (error) {
              console.error("Error validating pipeline:", currentPipelinePath, error);
            }

            break;
            case "checkboxChange":
              this._checkboxState = message.payload.checkboxState;
              this._flags = message.payload.flags;
              console.log("Checkbox change:", this._flags);
              
              // Parse dates from flags for metadata calls
              if (this._flags) {
                const startDateMatch = this._flags.match(/--start-date\s+(\S+)/);
                const endDateMatch = this._flags.match(/--end-date\s+(\S+)/);
                
                if (startDateMatch) {
                  this._currentStartDate = startDateMatch[1];
                }
                if (endDateMatch) {
                  this._currentEndDate = endDateMatch[1];
                }
              }
              
              // Render with flags if we have a valid document
              if (this._lastRenderedDocumentUri?.fsPath) {
                await renderCommandWithFlags(this._flags, this._lastRenderedDocumentUri.fsPath);
                await this._fetchAssetMetadata(
                  this._lastRenderedDocumentUri.fsPath,
                  this._currentStartDate,
                  this._currentEndDate,
                  this._currentEnvironment
                );
              }
              break;

          case "bruin.renderDdl":
            trackEvent("Command Executed", { command: "renderDdl", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              this._panel.webview.postMessage({
                command: "ddlResponse",
                status: "error",
                message: "No active asset found"
              });
              break;
            }

            // Capture the request's path up front so a failure is tagged with
            // the file it was requested for, not whatever is active by the time
            // it rejects (the user may have switched assets in between).
            const ddlFilePath = this._lastRenderedDocumentUri.fsPath;
            try {
              const ddlRenderer = new BruinRenderDdl(
                getBruinExecutablePath(),
                vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ""
              );

              const flagArgs: string[] = [];

              if (this._currentStartDate) {
                flagArgs.push("--start-date", this._currentStartDate);
              }

              if (this._currentEndDate) {
                flagArgs.push("--end-date", this._currentEndDate);
              }

              if (this._checkboxState?.["Interval-modifiers"]) {
                flagArgs.push("--apply-interval-modifiers");
              }

              const ddl = await ddlRenderer.renderDdl(ddlFilePath, flagArgs, false);
              this._panel.webview.postMessage({
                command: "ddlResponse",
                status: "success",
                ddl,
                filePath: ddlFilePath
              });
            } catch (error) {
              const errorMessage = error instanceof Error ? error.message : String(error);
              this._panel.webview.postMessage({
                command: "ddlResponse",
                status: "error",
                message: `Failed to generate DDL: ${errorMessage}`,
                filePath: ddlFilePath
              });
            }
            break;

          case "bruin.runSelectedInPreview":
            trackEvent("Command Executed", { command: "runSelectedInPreview", source: "extension" });
            try {
              const selectedQuery = message.payload?.query;
              if (!selectedQuery) {
                vscode.window.showWarningMessage("No text selected to run");
                break;
              }

              const activeTabId = QueryPreviewPanel.getActiveTabId();

              // Clear previous state for this tab
              QueryPreviewPanel.clearTabState(activeTabId);

              // Set the query for this tab
              QueryPreviewPanel.setLastExecutedQuery(selectedQuery);
              QueryPreviewPanel.setTabQuery(activeTabId, selectedQuery);

              // Show loading state
              QueryPreviewPanel.postMessage("query-output-message", {
                status: "loading",
                message: true,
                tabId: activeTabId,
              });

              // Focus the Query Preview panel
              await QueryPreviewPanel.focusSafely();

              // Execute the query
              QueryPreviewPanel.postMessage("bruin.executePreviewQuery", {
                status: "success",
                message: "",
                tabId: activeTabId,
                extractedQuery: selectedQuery
              });
            } catch (error) {
              const errorMessage = error instanceof Error ? error.message : String(error);
              vscode.window.showErrorMessage(`Error running selection in preview: ${errorMessage}`);
            }
            break;

          case "bruin.validate":
            trackEvent("Command Executed", { command: "validate", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              console.error("No active document to validate.");
              return;
            }

            const filePath = this._lastRenderedDocumentUri.fsPath;
            console.log(
              "Validating asset:",
              filePath,
              "in workspace:",
              "",
              "with bruin exec:",
              getBruinExecutablePath()
            );
            const validator = new BruinValidate(getBruinExecutablePath(), "");
            
            const fullRefreshAsset = this._checkboxState["Full-Refresh"] || false;
            await validator.validate(filePath, {}, "", fullRefreshAsset);
            break;
          case "bruin.runSql":
            trackEvent("Command Executed", { command: "runSql", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const fPath = this._lastRenderedDocumentUri?.fsPath;
            runInIntegratedTerminal("", fPath, message.payload, "bruin");
            break;
          case "bruin.renderSQLWithFlags":
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            await renderCommandWithFlags(message.payload, this._lastRenderedDocumentUri?.fsPath);
            break;
          case "bruin.runContinue":
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const runPath = this._lastRenderedDocumentUri?.fsPath;
            runInIntegratedTerminal(await "", runPath, message.payload, "bruin");
            break;
          case "bruin.runCurrentPipeline":
            trackEvent("Command Executed", { command: "runCurrentPipeline", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const currfilePath = this._lastRenderedDocumentUri.fsPath;
            const currentPipeline = getCurrentPipelinePath(currfilePath || "");

            runInIntegratedTerminal("", await currentPipeline, message.payload, "bruin");
            break;

          case "bruin.runMultipleAssets":
            trackEvent("Command Executed", { command: "runMultipleAssets", source: "extension" });
            if (!message.payload?.assets || message.payload.assets.length === 0) {
              return;
            }
            // Run multiple assets sequentially in the terminal
            runMultipleAssetsInTerminal(message.payload.assets, message.payload.flags, "bruin");
            break;

          case "bruin.runBackfill":
            trackEvent("Command Executed", { command: "runBackfill", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            if (!message.payload?.chunks || message.payload.chunks.length === 0) {
              return;
            }
            // Backfill relies on the CLI's --backfill-id/--backfill-total flags;
            // older CLIs reject them. Block (don't run a command that would fail).
            if (!(await supportsBackfillFlags())) {
              vscode.window.showErrorMessage(
                `Local backfill requires Bruin CLI v${BACKFILL_MIN_CLI_VERSION} or newer. Please update the Bruin CLI and try again.`
              );
              return;
            }
            runBackfillInTerminal(
              this._lastRenderedDocumentUri.fsPath,
              message.payload.chunks,
              message.payload.flags,
              message.payload.stopOnFailure !== false,
              "",
              "bruin"
            );
            break;

          case "bruin.getAssetDetails":
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const assetFilePath = this._lastRenderedDocumentUri.fsPath;
            const isActualAsset = await this._isAssetFile(assetFilePath);
            
            if (isActualAsset) {
              parseAssetCommand(this._lastRenderedDocumentUri);
            }
            break;

          case "bruin.setAssetDetails":
            const assetData = message.payload;
            const source = message.source;
        
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            console.log("Setting asset data :", assetData, "source:", source);
            patchAssetCommand(assetData, this._lastRenderedDocumentUri);
            break;

          case "bruin.setPipelineDetails":
            const pipelineData = message.payload;
            const pipelineSource = message.source;
        
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            
            patchPipelineCommand(pipelineData, this._lastRenderedDocumentUri);
            break;

          case "bruin.fillAssetDependency":
            trackEvent("Command Executed", { command: "fillAssetDependency", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              console.error("No active document to fill asset dependency.");
              return;
            }
            const assetPath = this._lastRenderedDocumentUri.fsPath;
            const assetWorkspaceDir = await bruinWorkspaceDirectory(assetPath);
            
            if (!assetWorkspaceDir) {
              console.error("Could not find Bruin workspace directory.");
              BruinPanel.postMessage("fill-dependencies-message", {
                status: "error",
                message: "Could not find Bruin workspace directory. Make sure you're in a Bruin project.",
              });
              return;
            }

            const fillDependencies = new BruinFill(
              getBruinExecutablePath(),
              assetWorkspaceDir
            );
            // Note: fill-asset-dependencies does not support --environment flag (only fill-columns-from-db does)
            await fillDependencies.fillDependencies(assetPath);

            return;

          case "bruin.lockPythonDependencies":
            trackEvent("Command Executed", { command: "lockPythonDependencies", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              console.error("No active document to lock Python dependencies.");
              BruinPanel.postMessage("lock-python-dependencies-message", {
                status: "error",
                message: "No active asset found.",
              });
              return;
            }

            const lockAssetPath = this._lastRenderedDocumentUri.fsPath;
            const lockWorkspaceDir = await bruinWorkspaceDirectory(lockAssetPath);

            if (!lockWorkspaceDir) {
              console.error("Could not find Bruin workspace directory.");
              BruinPanel.postMessage("lock-python-dependencies-message", {
                status: "error",
                message: "Could not find Bruin workspace directory. Make sure you're in a Bruin project.",
              });
              return;
            }

            const pythonVersion = message.payload?.pythonVersion || "3.11";

            const lockDependencies = new BruinLockDependencies(
              getBruinExecutablePath(),
              lockWorkspaceDir
            );
            await lockDependencies.lockDependencies(lockAssetPath, pythonVersion);

            return;

          case "bruin.fillAssetColumn":
            trackEvent("Command Executed", { command: "fillAssetColumn", source: "extension" });
            if (!this._lastRenderedDocumentUri) {
              console.error("No active document to fill asset column.");
              return;
            }
            const assetPathFillColumn = this._lastRenderedDocumentUri.fsPath;
            const assetWorkspaceDirFillColumn = await bruinWorkspaceDirectory(assetPathFillColumn);

            if (!assetWorkspaceDirFillColumn) {
              console.error("Could not find Bruin workspace directory.");
              BruinPanel.postMessage("fill-columns-message", {
                status: "error",
                message: "Could not find Bruin workspace directory. Make sure you're in a Bruin project.",
              });
              return;
            }

            const fillColumns = new BruinFill(
              getBruinExecutablePath(),
              assetWorkspaceDirFillColumn
            );
            const fillColumnsFlags = this._currentEnvironment
              ? ["--environment", this._currentEnvironment]
              : [];
            const fillConnectionOverride = message.payload?.connection;
            if (typeof fillConnectionOverride === "string" && fillConnectionOverride.length > 0) {
              fillColumnsFlags.push("--connection", fillConnectionOverride);
            }
            await fillColumns.fillColumns(assetPathFillColumn, { flags: fillColumnsFlags });
            parseAssetCommand(this._lastRenderedDocumentUri);
            return;

          

          case "bruin.getEnvironmentsList":
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            getEnvListCommand(this._lastRenderedDocumentUri);
            break;
          case "bruin.setSelectedEnvironment":
            const envData = message.payload;

            // Store the environment for metadata calls
            this._currentEnvironment = envData;
            
            QueryPreviewPanel.postMessage("set-environment", {
              status: "success",
              message: envData,
            });
            break;
          case "bruin.updateQueryDates":
            const { startDate, endDate } = message.payload;
            QueryPreviewPanel.postMessage("update-query-dates", {
              status: "success",
              message: {
                startDate,
                endDate,
              },
            });
            break;
          case "checkBruinCliInstallation":
            await this.checkAndUpdateBruinCliStatus();
            break;
          case "checkInstallationsInfo":
            this.checkInstallationsInfo();
            break;
          case "bruin.installBruinCli":
            await this.installBruinCli();
            break;
          case "bruin.getMcpIntegrationStatus":
            const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
            await this.postCustomMcpStatuses(variant);
            try {
              const mcpStatuses = await getMcpIntegrationStatuses(this._lastRenderedDocumentUri, variant);
              this._panel.webview.postMessage({
                command: "mcp-integration-status-message",
                payload: {
                  status: "success",
                  message: mcpStatuses,
                  variant,
                },
              });
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-integration-status-message",
                payload: {
                  status: "error",
                  message: `Failed to load MCP integration status: ${error}`,
                  variant,
                },
              });
            }
            break;
          case "bruin.getMcpCloudBearerToken":
            try {
              const token =
                (await BruinPanel._extensionContext?.secrets.get(BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY)) ?? "";
              this._panel.webview.postMessage({
                command: "mcp-cloud-bearer-token-message",
                payload: {
                  status: "success",
                  token,
                },
              });
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-cloud-bearer-token-message",
                payload: {
                  status: "error",
                  message: `Failed to load cloud API token: ${error}`,
                },
              });
            }
            break;
          case "bruin.saveMcpCloudBearerToken":
            try {
              if (!BruinPanel._extensionContext) {
                throw new Error("Extension context is not available.");
              }

              const token =
                typeof message.payload?.token === "string" ? message.payload.token.trim() : "";

              const isClearing = token.length === 0;
              if (isClearing) {
                await BruinPanel._extensionContext.secrets.delete(BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY);
              } else {
                await BruinPanel._extensionContext.secrets.store(
                  BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY,
                  token
                );
              }

              this._panel.webview.postMessage({
                command: "mcp-cloud-bearer-token-saved-message",
                payload: {
                  status: "success",
                  action: isClearing ? "cleared" : "saved",
                },
              });
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-cloud-bearer-token-saved-message",
                payload: {
                  status: "error",
                  message: `Failed to save cloud API token: ${error}`,
                },
              });
            }
            break;
          case "bruin.installMcpIntegration":
            try {
              const target = message.payload?.target as McpClientId | undefined;
              const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
              if (!target) {
                throw new Error("No MCP integration target provided.");
              }

              // For cloud variant, retrieve API token from secrets storage
              let apiToken: string | undefined;
              if (variant === "cloud") {
                apiToken = await BruinPanel._extensionContext?.secrets.get(
                  BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY
                );
              }

              const installResult = await installMcpIntegration(target, this._lastRenderedDocumentUri, {
                variant,
                bearerToken: apiToken,
              });
              this._panel.webview.postMessage({
                command: "mcp-integration-install-message",
                payload: {
                  status: "success",
                  message: installResult.message,
                  target: installResult.target,
                  variant,
                },
              });

              const mcpStatuses = await getMcpIntegrationStatuses(this._lastRenderedDocumentUri, variant);
              this._panel.webview.postMessage({
                command: "mcp-integration-status-message",
                payload: {
                  status: "success",
                  message: mcpStatuses,
                  variant,
                },
              });
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-integration-install-message",
                payload: {
                  status: "error",
                  message: `Failed to configure MCP integration: ${error}`,
                  target: message.payload?.target ?? null,
                  variant: message.payload?.variant ?? "bruin",
                },
              });
            }
            break;
          case "bruin.uninstallMcpIntegration":
            try {
              const target = message.payload?.target as McpClientId | undefined;
              const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
              if (!target) {
                throw new Error("No MCP integration target provided.");
              }

              const uninstallResult = await uninstallMcpIntegration(target, this._lastRenderedDocumentUri, variant);
              this._panel.webview.postMessage({
                command: "mcp-integration-install-message",
                payload: {
                  status: "success",
                  message: uninstallResult.message,
                  target: uninstallResult.target,
                  variant,
                },
              });

              const mcpStatuses = await getMcpIntegrationStatuses(this._lastRenderedDocumentUri, variant);
              this._panel.webview.postMessage({
                command: "mcp-integration-status-message",
                payload: {
                  status: "success",
                  message: mcpStatuses,
                  variant,
                },
              });
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-integration-install-message",
                payload: {
                  status: "error",
                  message: `Failed to disable MCP integration: ${error}`,
                  target: message.payload?.target ?? null,
                  variant: message.payload?.variant ?? "bruin",
                },
              });
            }
            break;

          case "bruin.addCustomMcpConfig": {
            const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
            try {
              const input = await vscode.window.showInputBox({
                title: "Add custom MCP config",
                prompt: "Absolute path to the client's MCP config file (JSON using an \"mcpServers\" key)",
                placeHolder: "e.g. ~/.config/<client>/mcp.json",
                ignoreFocusOut: true,
                validateInput: (value) =>
                  value.trim().length === 0 ? "A config file path is required." : undefined,
              });
              if (!input) {
                this._panel.webview.postMessage({
                  command: "mcp-custom-config-action-message",
                  payload: { status: "cancelled", variant },
                });
                break;
              }

              const configPath = normalizeCustomConfigPath(input);
              let bearerToken: string | undefined;
              if (variant === "cloud") {
                bearerToken = await BruinPanel._extensionContext?.secrets.get(
                  BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY
                );
              }

              await setCustomMcpConfig(configPath, variant, true, bearerToken);
              await BruinPanel.setCustomMcpConfigPaths([
                ...BruinPanel.getCustomMcpConfigPaths(),
                configPath,
              ]);

              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: { status: "success", message: `Configured Bruin MCP in ${configPath}.`, variant },
              });
              await this.postCustomMcpStatuses(variant);
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: { status: "error", message: `Failed to add custom MCP config: ${error}`, variant },
              });
            }
            break;
          }

          case "bruin.toggleCustomMcpConfig": {
            const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
            const configPath =
              typeof message.payload?.path === "string" ? message.payload.path : undefined;
            const enable = Boolean(message.payload?.enable);
            try {
              if (!configPath) {
                throw new Error("No custom MCP config path provided.");
              }
              let bearerToken: string | undefined;
              if (variant === "cloud" && enable) {
                bearerToken = await BruinPanel._extensionContext?.secrets.get(
                  BruinPanel.CLOUD_MCP_BEARER_TOKEN_SECRET_KEY
                );
              }
              await setCustomMcpConfig(configPath, variant, enable, bearerToken);
              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: {
                  status: "success",
                  message: enable
                    ? `Enabled Bruin MCP in ${configPath}.`
                    : `Disabled Bruin MCP in ${configPath}.`,
                  variant,
                },
              });
              await this.postCustomMcpStatuses(variant);
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: { status: "error", message: `Failed to update custom MCP config: ${error}`, variant },
              });
            }
            break;
          }

          case "bruin.removeCustomMcpConfig": {
            const variant = (message.payload?.variant as McpVariant | undefined) ?? "bruin";
            const configPath =
              typeof message.payload?.path === "string" ? message.payload.path : undefined;
            try {
              if (!configPath) {
                throw new Error("No custom MCP config path provided.");
              }
              // Only stop tracking the path; leave the client's config file untouched
              // so we never disconnect a working integration (Disable removes servers).
              await BruinPanel.setCustomMcpConfigPaths(
                BruinPanel.getCustomMcpConfigPaths().filter((entry) => entry !== configPath)
              );
              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: { status: "success", message: `Stopped tracking ${configPath}.`, variant },
              });
              await this.postCustomMcpStatuses(variant);
            } catch (error) {
              this._panel.webview.postMessage({
                command: "mcp-custom-config-action-message",
                payload: { status: "error", message: `Failed to remove custom MCP config: ${error}`, variant },
              });
            }
            break;
          }

          case "bruin.getConnectionsList":
            getConnections(this._lastRenderedDocumentUri);
            break;

          case "bruin.getConnectionsSchema":
            getConnectionsListFromSchema(this._lastRenderedDocumentUri);
            break;
          case "bruin.getIngestrSourceTables":
            const sourceType = message.payload?.sourceType;
            if (sourceType) {
              getIngestrSourceTables(sourceType, this._lastRenderedDocumentUri);
            }
            break;
          case "bruinConnections.fileSelected":
            const fileUri = await vscode.window.showOpenDialog({
              canSelectFiles: true,
              canSelectFolders: false,
              canSelectMany: false,
              filters: {
                serviceAccountFiles: ["json"],
              },
            });
            console.log("Selected file URI", fileUri);
            if (fileUri && fileUri.length > 0) {
              const selectedFileUri = fileUri[0];
              BruinPanel.postMessage("selectedFilePath", {
                status: "success",
                message: {
                  fileName: vscode.workspace.asRelativePath(selectedFileUri),
                  filePath: selectedFileUri.fsPath,
                },
              });
            }
            break;
          case "getLastRenderedDocument":
            // Ensure UI receives a fresh CLI installation status after it's ready
            await this.checkAndUpdateBruinCliStatus();
            BruinPanel.postMessage("lastRenderedDocument", {
              status: "success",
              message: this._lastRenderedDocumentUri?.fsPath,
            });
            
            if (this._lastRenderedDocumentUri) {
              await this._handleAssetDetection(this._lastRenderedDocumentUri);
            }
            break;

          case "bruin.editConnection":
            trackEvent("Command Executed", { command: "editConnection", source: "extension" });
            const { oldConnection, newConnection } = message.payload;
            try {
              const editError = await replaceConnection(oldConnection, newConnection, this._lastRenderedDocumentUri);
              await getConnections(this._lastRenderedDocumentUri);
              this._panel.webview.postMessage({
                command: "connection-edited-message",
                payload:
                  editError === undefined
                    ? { status: "success", message: "Connection updated successfully" }
                    : { status: "error", message: editError },
              });
            } catch (error) {
              console.error("Error editing connection:", error);
              this._panel.webview.postMessage({
                command: "connection-edited-message",
                payload: { status: "error", message: `Failed to edit connection: ${error}` },
              });
            }
            break;
          case "bruin.deleteConnection":
            trackEvent("Command Executed", { command: "deleteConnection", source: "extension" });
            const { name, environment } = message.payload;
            await deleteConnection(environment, name, this._lastRenderedDocumentUri);
            await getConnections(this._lastRenderedDocumentUri);
            break;
          case "bruin.createConnection":
            trackEvent("Command Executed", { command: "createConnection", source: "extension" });
            await createConnection(
              message.payload.environment,
              message.payload.name,
              message.payload.type,
              message.payload.credentials,
              this._lastRenderedDocumentUri
            );
            // After creating the connection, fetch the updated list
            await getConnections(this._lastRenderedDocumentUri);
            break;
          case "bruin.moveToVault": {
            const { step, environment, name, names, vault, project, requestId } = message.payload;
            const moves = step === "move" || step === "moveMany";
            if (moves) {
              trackEvent("Command Executed", { command: "moveToVault", source: "extension" });
            }
            const reply = await runVaultMoveStep(
              step,
              { environment, name, names, vault },
              this._lastRenderedDocumentUri,
              project
            );
            if (moves && reply.status === "success") {
              await getConnections(this._lastRenderedDocumentUri);
            }
            this._panel.webview.postMessage({
              command: "vault-move-message",
              payload: { step, requestId, ...reply },
            });
            break;
          }
          case "bruin.createVault": {
            const { name: vaultName, project: vaultProject, requestId: createRequestId } = message.payload;
            trackEvent("Command Executed", { command: "createVault", source: "extension" });
            const created = await createVault(vaultName, this._lastRenderedDocumentUri, vaultProject);
            this._panel.webview.postMessage({
              command: "vault-created-message",
              payload: { requestId: createRequestId, ...created },
            });
            break;
          }
          case "bruin.testConnection":
            trackEvent("Command Executed", { command: "testConnection", source: "extension" });
            const connectionData = message.payload;
            await testConnection(
              connectionData.environment,
              connectionData.name,
              connectionData.type,
              this._lastRenderedDocumentUri
            );
            console.log("Testing connection:", connectionData);
            break;
          case "bruin.openDocumentationLink":
            vscode.env.openExternal(vscode.Uri.parse(message.payload));
            break;
          case "bruin.openGlossary":
            const activeTextEditor = vscode.window.activeTextEditor;

            const workspaceDir = this._lastRenderedDocumentUri
              ? await bruinWorkspaceDirectory(this._lastRenderedDocumentUri.fsPath)
              : undefined;

            if (!workspaceDir) {
              console.error("Cannot determine Bruin workspace directory.");
              vscode.window.showErrorMessage("Unable to determine the Bruin workspace directory.");
              return;
            }

            if (!activeTextEditor) {
              // Fallback to using the first workspace folder if no active text editor
              const workspaceFolders = vscode.workspace.workspaceFolders;
              if (workspaceFolders && workspaceFolders.length > 0) {
                try {
                  openGlossary(
                    workspaceDir,
                    { viewColumn: ViewColumn.Two }, // Default to ViewColumn.Two
                    message.payload
                  );
                } catch (error) {
                  console.error("Error opening glossary with fallback:", error);
                  vscode.window.showErrorMessage("Failed to open glossary.");
                }
              } else {
                console.error("No workspace folders available.");
                vscode.window.showErrorMessage("No workspace is currently open.");
              }
              return;
            }

            try {
              openGlossary(
                workspaceDir,
                { viewColumn: activeTextEditor.viewColumn ?? ViewColumn.One },
                message.payload
              );
            } catch (error) {
              console.error("Error opening glossary:", error);
              vscode.window.showErrorMessage("Failed to open glossary file.");
            }
            break;
          case "bruin.checkBruinCLIVersion":
            const versionStatus = await checkCliVersion();
            this._panel.webview.postMessage({
              command: "bruinCliVersionStatus",
              versionStatus,
            });
            break;
          case "bruin.updateBruinCli":
            await this.updateBruinCli();
            break;
          case "bruin.installSpecificVersion":
            const version = message.version;
            console.log("Installing specific version:", version);
            await this.updateBruinCli(version);
            // Disable auto-update when user installs a specific version
            const bruinConfig = workspace.getConfiguration("bruin");
            await bruinConfig.update("cli.autoUpdate", false, vscode.ConfigurationTarget.Global);
            vscode.window.showInformationMessage(
              "Bruin CLI auto-update has been disabled. Re-enable it in settings if needed."
            );
            break;
          case "bruin.convertToAsset":
            if (this._lastRenderedDocumentUri) {
              await this._convertToAsset(this._lastRenderedDocumentUri.fsPath);
              await parseAssetCommand(this._lastRenderedDocumentUri);
            }
            break;
          case "bruin.getPipelineAssets":
            console.log("Getting pipeline assets");
            // Asset pickers only need the asset list. Keep this separate from
            // the lineage view and its on-demand column analysis.
            flowLineageCommand(this._lastRenderedDocumentUri, "BruinPanel", false);
            break;
          case "bruin.createEnvironment":
            trackEvent("Command Executed", { command: "createEnvironment", source: "extension" });
            const { environmentName } = message.payload;
            console.log("Creating environment:", environmentName);
            try {
              await createEnvironment(environmentName, this._lastRenderedDocumentUri);
              // Refresh the environments list after creation
              await getEnvListCommand(this._lastRenderedDocumentUri);
              BruinPanel.postMessage("environment-created-message", {
                status: "success",
                message: `Environment "${environmentName}" created successfully`
              });
            } catch (error) {
              const errorMessage = String(error);
              BruinPanel.postMessage("environment-created-message", {
                status: "error",
                message: `Failed to create environment: ${errorMessage}`
              });
            }
            break;
          case "bruin.deleteEnvironment":
            trackEvent("Command Executed", { command: "deleteEnvironment", source: "extension" });
            const { environmentName: deleteEnvName } = message.payload;
            console.log("Deleting environment:", deleteEnvName);
            try {
              await deleteEnvironment(deleteEnvName, this._lastRenderedDocumentUri);
              // Refresh the environments list after deletion
              await getEnvListCommand(this._lastRenderedDocumentUri);
              BruinPanel.postMessage("environment-deleted-message", {
                status: "success",
                message: `Environment "${deleteEnvName}" deleted successfully`
              });
            } catch (error) {
              const errorMessage = String(error);
              BruinPanel.postMessage("environment-deleted-message", {
                status: "error",
                message: `Failed to delete environment: ${errorMessage}`
              });
            }
            break;
          case "bruin.updateEnvironment":
            trackEvent("Command Executed", { command: "updateEnvironment", source: "extension" });
            const { currentName, newName } = message.payload;
            console.log("Updating environment:", currentName, "to", newName);
            try {
              await updateEnvironment(currentName, newName, this._lastRenderedDocumentUri);
              // Refresh the environments list after update
              await getEnvListCommand(this._lastRenderedDocumentUri);
              BruinPanel.postMessage("environment-updated-message", {
                status: "success",
                message: `Environment "${currentName}" updated to "${newName}" successfully`
              });
            } catch (error) {
              const errorMessage = String(error);
              BruinPanel.postMessage("environment-updated-message", {
                status: "error",
                message: `Failed to update environment: ${errorMessage}`
              });
            }
            break;
          case "bruin.getTemplatesList":
            try {
              console.log("Getting templates list");
              const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
              const templatesCommand = new BruinInternalListTemplates(
                getBruinExecutablePath(),
                workspaceFolder
              );
              const templatesResponse = await templatesCommand.listTemplates();
              
              BruinPanel.postMessage("templates-list-message", {
                status: "success",
                message: templatesResponse
              });
            } catch (error) {
              console.error("Error getting templates list:", error);
              BruinPanel.postMessage("templates-list-message", {
                status: "error",
                message: `Failed to get templates list: ${error}`
              });
            }
            break;
          case "bruin.initProject":
            trackEvent("Command Executed", { command: "initProject", source: "extension" });
            try {
              console.log("Initializing project with template:", message.payload.templateName, "inPlace:", message.payload.inPlace);

              // Ask user to select folder for new project
              const folderUri = await vscode.window.showOpenDialog({
                canSelectFiles: false,
                canSelectFolders: true,
                canSelectMany: false,
                openLabel: "Select folder for new project"
              });
              
              if (!folderUri || folderUri.length === 0) {
                BruinPanel.postMessage("project-init-message", {
                  status: "cancelled",
                  message: "Project creation cancelled"
                });
                return;
              }
              
              const selectedFolder = folderUri[0].fsPath;
              const templateName = message.payload.templateName;
              const inPlace = message.payload.inPlace || false;
              
              // Close existing Bruin terminal to ensure we create a new one with correct working directory
              const existingTerminal = vscode.window.terminals.find(t => t.name === "Bruin Terminal");
              if (existingTerminal) {
                existingTerminal.dispose();
                // Wait a bit for the terminal to be properly disposed
                await new Promise(resolve => setTimeout(resolve, 300));
              }
              
              // Use BruinInit class to initialize project
              const bruinInit = new BruinInit(getBruinExecutablePath(), selectedFolder);
              const result = await bruinInit.initProject(templateName, undefined, inPlace);
            
              const successMessage = inPlace 
                ? `Project '${templateName}' created directly in ${selectedFolder}`
                : `Project '${templateName}' created successfully in ${selectedFolder}`;
              
              BruinPanel.postMessage("project-init-message", {
                status: "success",
                message: successMessage
              });
              
            } catch (error) {
              console.error("Error initializing project:", error);
              BruinPanel.postMessage("project-init-message", {
                status: "error",
                message: `Failed to initialize project: ${error}`
              });
            }
            break;
          case "bruin.refocusActiveEditor":
            if (window.activeTextEditor && this._lastRenderedDocumentUri) {
              await this._handleAssetDetection(this._lastRenderedDocumentUri);
            }
            break;
          case "bruin.showPipelineLineage":
            if (this._lastRenderedDocumentUri) {
              // -c so the panel's Column Level Lineage view has column data.
              await flowLineageCommand(this._lastRenderedDocumentUri, undefined, true);
            }
            break;
          case "bruin.getAssetMetadata": {
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const meta = message.payload || {};
            await this._fetchAssetMetadata(
              this._lastRenderedDocumentUri.fsPath,
              meta.startDate || this._currentStartDate,
              meta.endDate || this._currentEndDate,
              meta.environment || this._currentEnvironment
            );
            break;
          }
          case "bruin.parsePipelineForVariables":
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
            
            try {
              const pipelineParser = new BruinLineageInternalParse(
                getBruinExecutablePath(),
                workspaceFolder
              );

              if (this._lastRenderedDocumentUri) {
                const requestedPath = this._lastRenderedDocumentUri.fsPath;
                const pipelineData = await pipelineParser.parsePipelineConfig(requestedPath);
                
                // Variables must not carry the entire pipeline (several MB).
                BruinPanel.postMessage("pipeline-variables-message", { 
                  status: "success", 
                  message: { variables: pipelineData.variables || {} },
                  filePath: requestedPath
                });
              } else {
                BruinPanel.postMessage("pipeline-variables-message", { 
                  status: "error", 
                  message: "Could not parse pipeline for variables" 
                });
              }
            } catch (error: any) {
              console.error("Error parsing pipeline for variables:", error);
              BruinPanel.postMessage("pipeline-variables-message", { 
                status: "error", 
                message: `Failed to parse pipeline: ${error.message}` 
              });
            }
            break;
          case "bruin.formatAsset":
            trackEvent("Command Executed", { command: "formatAsset", source: "extension" });
            const sqlfluffSingle = getFormatSqlfluff();
            const workspaceF = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
            if (!this._lastRenderedDocumentUri) {
              return;
            }
            await formatInIntegratedTerminal(this._lastRenderedDocumentUri.fsPath, workspaceF, sqlfluffSingle, "bruin");
            break;
          case "bruin.formatAllAssets":
            trackEvent("Command Executed", { command: "formatAllAssets", source: "extension" });
            const sqlfluff = getFormatSqlfluff();
            const workspaceFold = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
            // Format all assets in the workspace (empty string for all assets)
            await formatInIntegratedTerminal("", workspaceFold, sqlfluff, "bruin");
            break;
          case "showInfoMessage":
            vscode.window.showInformationMessage(message.payload);
            break;
          case "showErrorMessage":
            vscode.window.showErrorMessage(message.payload);
            break;
        }
      },
      undefined,
      this._disposables
    );
  }

  // check the OS if its windows or mac or linux
  private async checkInstallationsInfo() {
    const platform = process.platform;
    const packageJson = require("../../package.json");
    const extensionVersion = packageJson.version;

    const bruinInstaller = new BruinInstallCLI();
    const cliVersion = await bruinInstaller.getBruinCliVersion();
    this._panel.webview.postMessage({
      command: "installationInfo",
      platform,
      cliVersion,
      extensionVersion,
    });
  }

  private async checkAndUpdateBruinCliStatus() {
    const bruinInstaller = new BruinInstallCLI();
    const { installed, isWindows, gitAvailable } = await bruinInstaller.checkBruinCliInstallation();
    this._cliInstalled = installed;
    void BruinPanel.setCachedCliInstalled(installed);
    this._panel.webview.postMessage({
      command: "bruinCliInstallationStatus",
      installed,
      isWindows,
      gitAvailable,
    });
  }
  public getCheckboxFlags(): string {
    return Object.entries(this._checkboxState)
      .filter(([_, checked]) => checked)
      .map(([name, _]) => `--${name.toLowerCase()}`)
      .join(" ");
  }
  private async installBruinCli() {
    try {
      const bruinInstaller = new BruinInstallCLI();
      await bruinInstaller.installBruinCli(async () => {
        const versionStatus = await checkCliVersion();
        this._panel.webview.postMessage({
          command: "bruinCliVersionStatus",
          versionStatus,
        });
      });
      
      // Recheck after installation
      await this.checkAndUpdateBruinCliStatus();
    } catch (error) {
      console.error("Error installing/updating Bruin CLI:", error);
      vscode.window.showErrorMessage("Failed to install/update Bruin CLI. Please try again.");
    }
  }
  private async updateBruinCli(version?: string) {
    try {
      const bruinInstaller = new BruinInstallCLI();
      await bruinInstaller.updateBruinCli(version ?? "", async () => {
        const versionStatus = await checkCliVersion();
        this._panel.webview.postMessage({
          command: "bruinCliVersionStatus",
          versionStatus,
        });
      });
      
      // Recheck after update
      await this.checkAndUpdateBruinCliStatus();
    } catch (error) {
      console.error("Error updating Bruin CLI:", error);
      vscode.window.showErrorMessage("Failed to update Bruin CLI. Please try again.");
    }
  }
  private async _handleAssetDetection(fileUri: Uri | undefined): Promise<void> {
    if (!fileUri) {
      return;
    }

    const filePath = fileUri.fsPath;

    // Clear any existing timer to prevent overlapping calls
    if (this._assetDetectionDebounceTimer) {
      clearTimeout(this._assetDetectionDebounceTimer);
    }

    // Increment generation to invalidate any in-flight detection
    const generation = ++this._assetDetectionGeneration;

    const isFileSwitch = this._lastDetectedFilePath !== filePath;
    this._lastDetectedFilePath = filePath;

    if (isFileSwitch) {
      await this._performAssetDetection(filePath, fileUri, generation);
    } else {
      this._assetDetectionDebounceTimer = setTimeout(async () => {
        if (window.activeTextEditor?.document.uri.fsPath === filePath) {
          await this._performAssetDetection(filePath, fileUri, generation);
        }
      }, 500);
    }
  }

  private async _performAssetDetection(filePath: string, fileUri: Uri, generation: number): Promise<void> {
    try {
      console.log("_performAssetDetection: Starting detection for", filePath);

      // Check for config files first (highest priority)
      const isConfigFile =
        filePath.endsWith("pipeline.yml") ||
        filePath.endsWith("pipeline.yaml") ||
        filePath.endsWith(".bruin.yml") ||
        filePath.endsWith(".bruin.yaml");

      if (isConfigFile) {
        if (this._assetDetectionGeneration !== generation) { return; }
        console.log("_performAssetDetection: File is a config file", filePath);
        this._panel.webview.postMessage({
          command: "clear-convert-message",
          isAsset: false,
          isConfig: true,
          filePath: filePath
        });
        if (this._cliInstalled) {
          parseAssetCommand(fileUri);
        }
        return;
      }

      // One parser shared between the asset check and the render, so parseAsset
      // reuses checkIfAsset's result instead of spawning the CLI a second time.
      const parser = new BruinInternalParse(
        getBruinExecutablePath(),
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ""
      );
      const isAsset = await this._isAssetFile(filePath, parser);
      if (this._assetDetectionGeneration !== generation) { return; }
      console.log("_performAssetDetection: CLI determined file is an asset:", filePath, isAsset);
      if (isAsset) {
        this._panel.webview.postMessage({
          command: "clear-convert-message",
          isAsset: true,
          filePath: filePath
        });
        console.log("_performAssetDetection: Sending clear message to the UI for asset:", filePath);
        if (this._cliInstalled) {
          parser.parseAsset(filePath);
        }
        return;
      }

      // Only check for conversion if it's NOT an asset and NOT a config file
      const inAssetsFolder = await this._isInAssetsFolder(filePath);
      if (this._assetDetectionGeneration !== generation) { return; }
      const fileExt = this._getFileExtension(filePath);
      const isSupportedFileType = ["yml", "yaml", "py", "sql"].includes(fileExt);

      if (inAssetsFolder && isSupportedFileType && this._cliInstalled) {
        this._panel.webview.postMessage({
          command: "non-asset-file",
          showConvertMessage: true,
          fileType: fileExt,
          filePath: filePath,
        });
      } else {
        this._panel.webview.postMessage({
          command: "non-asset-file",
          showConvertMessage: false,
          filePath: filePath,
        });
        if (this._cliInstalled) {
          parser.parseAsset(filePath);
        }
      }
    } catch (error) {
      console.error("_performAssetDetection: Error in asset detection flow:", error);
      // Only update UI if this is still the current detection request
      // (prevents stale error handlers from clearing the UI for a newer file)
      if (this._assetDetectionGeneration !== generation) { return; }
      // On error, clear convert message to prevent stale UI
      this._panel.webview.postMessage({
        command: "clear-convert-message",
        isAsset: false,
        filePath: filePath
      });
    }
  }

  private _scheduleSqlPreviewRender(fileUri: Uri | undefined): void {
    if (!fileUri) {return;}
    const filePath = fileUri.fsPath;

    // debounce to avoid flooding render calls while typing
    if (this._renderDebounceTimer) {
      clearTimeout(this._renderDebounceTimer);
    }
    this._renderDebounceTimer = setTimeout(async () => {
      try {
        // Use existing flags state to keep preview consistent
        await renderCommandWithFlags(this._flags, filePath);
      } catch (err) {
        console.error("Debounced SQL render failed:", err);
      }
    }, 200);
  }

  private _isPipelineOrConfigFile(filePath: string): boolean {
    return (
      filePath.endsWith("pipeline.yml") ||
      filePath.endsWith("pipeline.yaml") ||
      filePath.endsWith(".bruin.yml") ||
      filePath.endsWith(".bruin.yaml")
    );
  }

  // Fetch asset metadata, guarding against the CLI panic on pipeline/config files
  // and coalescing duplicate concurrent requests for the same asset.
  private async _fetchAssetMetadata(
    assetPath: string,
    startDate?: string,
    endDate?: string,
    environment?: string
  ): Promise<void> {
    if (this._isPipelineOrConfigFile(assetPath)) {
      return;
    }
    if (this._metadataInFlight.has(assetPath)) {
      return;
    }
    this._metadataInFlight.add(assetPath);
    try {
      if (!(await this._isAssetFile(assetPath))) {
        return;
      }
      const assetMetadata = new BruinInternalAssetMetadata(
        getBruinExecutablePath(),
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ""
      );
      await assetMetadata.getAssetMetadata(assetPath, undefined, startDate, endDate, environment);
    } finally {
      this._metadataInFlight.delete(assetPath);
    }
  }

  private async _isAssetFile(filePath: string, parser?: BruinInternalParse): Promise<boolean> {

    try {
      // For YAML files, check if file already has .asset.yml or .asset.yaml extension first
      // This takes priority over CLI check to avoid false negatives when CLI parsing fails
      if (filePath.endsWith(".asset.yml") || filePath.endsWith(".asset.yaml")) {
        console.log(`_isAssetFile: File has .asset.yml/.asset.yaml extension, returning true for ${filePath}`);
        return true;
      }

      // Primary method: Use CLI internal parse command. Reuse the caller's parser
      // so parseAsset can share checkIfAsset's result and skip a second CLI spawn.
      const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
      const assetParser = parser ?? new BruinInternalParse(
        getBruinExecutablePath(),
        workspaceFolder
      );

      const isAsset = await assetParser.checkIfAsset(filePath);
      console.log(`_isAssetFile: CLI asset check result for ${filePath}: ${isAsset}`);
      
      if (isAsset) {
        return true;
      }
      
      // Fallback: If CLI says it's not an asset, use regex-based detection
      // This helps with malformed files that CLI can't parse but are still assets
      console.log(`_isAssetFile: CLI returned false, checking with regex fallback for ${filePath}`);
      const fileExt = this._getFileExtension(filePath);
      const validExtensions = [".sql", ".py", ".yml", ".yaml"];
      
      if (validExtensions.includes(`.${fileExt}`)) {
        const fallbackResult = await isBruinAsset(filePath, validExtensions);
        console.log(`_isAssetFile: Regex fallback result for ${filePath}: ${fallbackResult}`);
        return fallbackResult;
      }
      
      return false;
    } catch (error) {
      console.error(`_isAssetFile: Error checking if file is asset (${filePath}):`, error);
      
      // Last resort fallback: try regex detection even on error
      try {
        const fileExt = this._getFileExtension(filePath);
        const validExtensions = [".sql", ".py", ".yml", ".yaml"];
        
        if (validExtensions.includes(`.${fileExt}`)) {
          const fallbackResult = await isBruinAsset(filePath, validExtensions);
          console.log(`_isAssetFile: Error fallback result for ${filePath}: ${fallbackResult}`);
          return fallbackResult;
        }
      } catch (fallbackError) {
        console.error(`_isAssetFile: Fallback also failed for ${filePath}:`, fallbackError);
      }
      
      return false;
    }
  }

  private async _isInAssetsFolder(filePath: string): Promise<boolean> {
    const normalizedPath = this._normalizePath(filePath);
    const isInAssets = normalizedPath.includes("/assets/");
    console.log(`_isInAssetsFolder: Path ${filePath} in assets folder: ${isInAssets}`);
    return isInAssets;
  }

  private _normalizePath(filePath: string): string {
    return filePath.replace(/\\/g, "/").toLowerCase();
  }

  private _getFileExtension(filePath: string): string {
    const parts = filePath.split(".");
    return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
  }

  private async _convertToAsset(filePath: string): Promise<void> {
    const fileExt = this._getFileExtension(filePath);

    try {
      console.log("_convertToAsset: Starting conversion for", filePath);
      
      // First, clear the convert message immediately to provide user feedback
      this._panel.webview.postMessage({
        command: "clear-convert-message",
        isAsset: false,
        filePath: filePath
      });

      if (fileExt === "yml" || fileExt === "yaml") {
        // Check if file already has .asset.yml or .asset.yaml extension
        if (filePath.endsWith(".asset.yml") || filePath.endsWith(".asset.yaml")) {
          console.log("_convertToAsset: File already has .asset.yml/.asset.yaml extension, skipping rename", filePath);
          // File is already an asset, just trigger asset detection to update UI
          setTimeout(async () => {
            await this._handleAssetDetection(this._lastRenderedDocumentUri!);
          }, 100);
          return;
        }
        
        // For YAML files, rename to *.asset.yml
        const newPath = filePath.replace(`.${fileExt}`, `.asset.${fileExt}`);
        console.log("_convertToAsset: Renaming", filePath, "to", newPath);
        
        await workspace.fs.rename(Uri.file(filePath), Uri.file(newPath), { overwrite: false });

        // Update the rendered document and wait a bit for file system to settle
        this._lastRenderedDocumentUri = Uri.file(newPath);
        
        // Give file system time to settle before checking asset status
        setTimeout(async () => {
          console.log("_convertToAsset: Parsing converted asset", newPath);
          parseAssetCommand(this._lastRenderedDocumentUri!);
          
          // Trigger asset detection to ensure UI is updated correctly
          await this._handleAssetDetection(this._lastRenderedDocumentUri!);
        }, 300);
        
      } else if (fileExt === "py" || fileExt === "sql") {
        // For Python/SQL files, call convert command
        console.log("_convertToAsset: Converting", filePath, "using CLI command");
        convertFileToAssetCommand(this._lastRenderedDocumentUri);
        
        // Give conversion time to complete before re-checking
        setTimeout(async () => {
          await this._handleAssetDetection(this._lastRenderedDocumentUri!);
        }, 500);
      }
    } catch (error) {
      console.error("_convertToAsset: Error converting to asset:", error);
      this._panel.webview.postMessage({
        command: "conversion-error",
        error: `Failed to convert file: ${error}`,
      });
    }
  }
  private _checkboxState: { [key: string]: boolean } = {};
}
