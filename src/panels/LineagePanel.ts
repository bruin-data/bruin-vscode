import * as vscode from "vscode";
import { getNonce } from "../utilities/getNonce";
import { getUri } from "../utilities/getUri";
import { flowLineageCommand } from "../extension/commands/FlowLineageCommand";
import { trackEvent } from "../extension/extension";
import { getCurrentPipelinePath } from "../bruin/bruinUtils";
import { getPipelineLineageCache, isInsideDir } from "../providers/PipelineLineageCacheService";

export class LineagePanel implements vscode.WebviewViewProvider, vscode.Disposable {
  private static instance: LineagePanel;
  private _lineageData: any = null;
  private _listeners: Array<(data: any) => void> = [];

  private constructor() {}

  public static getInstance(): LineagePanel {
    if (!LineagePanel.instance) {
      LineagePanel.instance = new LineagePanel();
    }
    return LineagePanel.instance;
  }

  public setLineageData(data: any) {
    this._lineageData = data;
    this._notifyListeners();
  }

  public getLineageData(): any {
    return this._lineageData;
  }

  public addListener(listener: (data: any) => void) {
    this._listeners.push(listener);
  }

  public removeListener(listener: (data: any) => void) {

    this._listeners = this._listeners.filter(l => l !== listener);
  }

  private _notifyListeners() {
    for (const listener of this._listeners) {
      listener(this._lineageData);
    }
  }
  // Satisfy WebviewViewProvider interface
  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext<any>,
    token: vscode.CancellationToken
  ): void {
    // No-op: This singleton does not provide a webview
  }

  // Satisfy Disposable interface
  public dispose(): void {
    // No-op: No resources to dispose
  }
}

// Base abstract class for lineage panels
export abstract class BaseLineagePanel implements vscode.WebviewViewProvider, vscode.Disposable {
  protected _view?: vscode.WebviewView | undefined;
  private _lastRenderedDocumentUri: vscode.Uri | undefined =
    vscode.window.activeTextEditor?.document.uri;
  private context: vscode.WebviewViewResolveContext<unknown> | undefined;
  private token: vscode.CancellationToken | undefined;
  protected dataStore = LineagePanel.getInstance();
  protected panelType: string;

  private disposables: vscode.Disposable[] = [];
  private isRefreshing = false;
  // The webview we've already wired up (html + listeners). Used to avoid
  // re-rendering the whole webview and leaking listeners when resolveWebviewView
  // is re-entered (e.g. via initPanel on an editor switch).
  private _initializedWebview: vscode.Webview | undefined;
  private _docChangeDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  // While the column view is open, refreshes parse with -c in one go instead of
  // a plain parse followed by a -c refetch, which drew the graph twice.
  private _columnViewOpen = false;
  private static readonly docChangeDebounceMs = 300;

  constructor(
    protected readonly _extensionUri: vscode.Uri,
    panelType: string
  ) {
    this.panelType = panelType;
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((event: vscode.TextEditor | undefined) => {
        if (event && event.document.uri.scheme !== "vscodebruin:panel") {
          const changedFile = this._lastRenderedDocumentUri?.fsPath !== event.document.uri.fsPath;
          this._lastRenderedDocumentUri = event?.document.uri;
          // On a real file switch, tell the panel a parse is coming so it shows
          // loading instead of leaving the previous graph on screen.
          if (changedFile) {
            this._columnViewOpen = false;
            this.postLoading();
          }
          this.loadLineageData();
          this.initPanel(event);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event: vscode.TextDocumentChangeEvent) => {
        if (event.document.uri.scheme !== "vscodebruin:panel") {
          this._lastRenderedDocumentUri = event.document.uri;
          // Debounce: a full pipeline parse per keystroke is expensive on large
          // pipelines. Coalesce rapid edits into a single CLI call.
          this.scheduleLoadLineageData();
        }
      }),
      // Files of the shown pipeline changed outside the editor: re-parse it.
      getPipelineLineageCache().onDidInvalidateFromDisk((pipelineDirs) => {
        const shownPath = this._lastRenderedDocumentUri?.fsPath;
        if (shownPath && pipelineDirs.some((dir) => isInsideDir(shownPath, dir))) {
          this.scheduleLoadLineageData();
        }
      })
    );

    // Listen for data updates
    this.dataStore.addListener((data) => {
      this.onDataUpdated(data);
    });
  }

  dispose() {
    if (this._docChangeDebounceTimer) {
      clearTimeout(this._docChangeDebounceTimer);
      this._docChangeDebounceTimer = undefined;
    }
    while (this.disposables.length) {
      const x = this.disposables.pop();
      if (x) {
        x.dispose();
      }
    }
  }

  // Coalesce bursts of document edits into a single deferred lineage reload.
  private scheduleLoadLineageData() {
    if (this._docChangeDebounceTimer) {
      clearTimeout(this._docChangeDebounceTimer);
    }
    this._docChangeDebounceTimer = setTimeout(async () => {
      this._docChangeDebounceTimer = undefined;
      // The document changed, so any cached parse for its pipeline is stale.
      await this.invalidateCacheForCurrentDoc();
      this.loadLineageData();
    }, BaseLineagePanel.docChangeDebounceMs);
  }

  private invalidateCacheForCurrentDoc = async () => {
    if (!this._lastRenderedDocumentUri) {
      return;
    }
    const pipelineDir = await getCurrentPipelinePath(this._lastRenderedDocumentUri.fsPath);
    if (pipelineDir) {
      getPipelineLineageCache().invalidate(pipelineDir);
    }
  };

  protected loadLineageData = async () => {
    if (this._lastRenderedDocumentUri) {
      try {
        // Plain parse (no -c) is the fast path; -c only while the column view is
        // open, since it is far slower than the plain parse.
        await flowLineageCommand(this._lastRenderedDocumentUri, undefined, this._columnViewOpen);
      } catch (error) {
        console.error("❌ [LineagePanel] Error loading lineage data:", error);
      }
    } else {
      console.log("⚠️ [LineagePanel] No document URI to load lineage for");
    }
  };

  private refresh = (event: vscode.TextEditor) => {
    if (event.document.uri === this._lastRenderedDocumentUri && !this.isRefreshing) {
      this.isRefreshing = true;
      // Reload lineage data into the existing webview instead of tearing the
      // whole webview down and reloading it.
      this.loadLineageData().finally(() => {
        this.isRefreshing = false;
      });
    }
  };

  private init = async () => {
    if (!this._view) {
      console.log("View is not initialized yet");
      return;
    }
    await this.resolveWebviewView(this._view, this.context!, this.token!);
  };

  // Tell the webview a new parse is in flight so it shows loading instead of
  // the previous graph.
  private postLoading() {
    if (this._view) {
      this._view.webview.postMessage({
        command: "flow-lineage-loading",
        panelType: this.panelType,
        filePath: this._lastRenderedDocumentUri?.fsPath,
      });
    }
  }

  protected onDataUpdated(data: any) {
    // Post even when the view is hidden: with retainContextWhenHidden the
    // webview stays alive, so keeping it current while hidden means reopening
    // the panel shows the right asset immediately instead of briefly flashing
    // the previously rendered graph before jumping to the new one.
    if (this._view) {
      this._view.webview.postMessage({
        command: "flow-lineage-message",
        payload: data,
        panelType: this.panelType
      });
    }
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    try {
      this._view = webviewView;
      this.context = context;
      this.token = _token;

      if (!webviewView.webview) {
        throw new Error("Webview is undefined");
      }

      webviewView.webview.options = {
        enableScripts: true,
        localResourceRoots: [this._extensionUri],
      };

      // If this exact webview is already wired up, don't re-render it or
      // re-register listeners. resolveWebviewView is re-entered whenever we call
      // initPanel() on an editor switch; re-running it here would reload the
      // whole Vue app and leak message/visibility listeners on every switch.
      // VS Code hands us a new webview instance when it actually needs a fresh
      // render (e.g. after the view was disposed), which falls through below.
      if (this._initializedWebview === webviewView.webview) {
        return;
      }
      this._initializedWebview = webviewView.webview;

      this._setWebviewMessageListener(webviewView.webview);

      setTimeout(() => {
        if (this._view && this._view.visible) {
          this._view.webview.postMessage({ command: "init", panelType: this.panelType });
          this.loadLineageData(); // Ensure lineage data is reloaded when the panel becomes visible
        }
      }, 100);

      // Reload lineage data when webview becomes visible
      this.disposables.push(
        webviewView.onDidChangeVisibility(() => {
          if (this._view!.visible) {
            this._view!.webview.postMessage({ command: "init", panelType: this.panelType });
            this.loadLineageData(); // Load lineage data when visible
          }
        })
      );

      webviewView.webview.html = this._getWebviewContent(webviewView.webview);
    } catch (error) {
      console.error("Error loading lineage data:", error);
    }
  }

  protected abstract getComponentName(): string;

  private _getWebviewContent(webview: vscode.Webview) {
    const stylesUri = getUri(webview, this._extensionUri, [
      "webview-ui",
      "build",
      "assets",
      "lineage.css",
    ]);
    const stylesUriCustomElt = getUri(webview, this._extensionUri, [
      "webview-ui",
      "build",
      "assets",
      "custom-elements.css",
    ]);
    const stylesUriIndex = getUri(webview, this._extensionUri, [
      "webview-ui",
      "build",
      "assets",
      "index.css",
    ]);
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, "webview-ui", "build", "assets", "lineage.js")
    );
    const scriptUriCustomElt = webview.asWebviewUri(
      vscode.Uri.joinPath(this._extensionUri, "webview-ui", "build", "assets", "custom-elements.js")
    );

    const nonce = getNonce();
    const componentName = this.getComponentName();

    return /*html*/ `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <meta http-equiv="Content-Security-Policy" content="
            default-src 'none';
            worker-src blob:;
            img-src ${webview.cspSource} https:;
            script-src 'nonce-${nonce}' ${webview.cspSource} https://cdn.rudderlabs.com/ https://cdn.rudderstack.com/ https://api.rudderstack.com;
            connect-src https://api.rudderstack.com https://events-rs.getbruin.com;
            style-src ${webview.cspSource} 'unsafe-inline';
            font-src ${webview.cspSource};
         ">      
        <link rel="stylesheet" href="${stylesUri}">
        <link rel="stylesheet" href="${stylesUriCustomElt}">
        <link rel="stylesheet" href="${stylesUriIndex}">
        <title>Bruin Lineage - ${this.panelType}</title>
      </head>
  
      <body>
        <div id="app" data-component="${componentName}"></div>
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

  private _setWebviewMessageListener(webview: vscode.Webview) {
    this.disposables.push(
    webview.onDidReceiveMessage((message) => {
      switch (message.command) {
        case "bruin.openAssetDetails":
          trackEvent("Command Executed", { command: "openAssetDetails", source: "extension" });
          const assetFilePath = message.payload;
          vscode.workspace.openTextDocument(vscode.Uri.file(assetFilePath)).then((doc) => {
            vscode.window.showTextDocument(doc);
          });
          break;
        case "bruin.assetGraphLineage":
          trackEvent("Command Executed", { command: "assetGraphLineage", source: "extension" });
          this._lastRenderedDocumentUri = vscode.window.activeTextEditor?.document.uri;
          if (!this._lastRenderedDocumentUri) {
            console.debug("No active document found.");
            return;
          }
          this.refresh(vscode.window.activeTextEditor!!);
          break;
        case "bruin.fetchColumnLineage":
          // On-demand column-level lineage (-c): only fetched when the user
          // opens the Column view, since -c is far slower than the plain parse.
          trackEvent("Command Executed", { command: "fetchColumnLineage", source: "extension" });
          this._columnViewOpen = true;
          if (this._lastRenderedDocumentUri) {
            flowLineageCommand(this._lastRenderedDocumentUri, undefined, true).catch((err) =>
              console.error("[LineagePanel] on-demand column fetch failed", err)
            );
          }
          break;
        case "bruin.lineageViewChanged":
          this._columnViewOpen = message.payload === "column";
          break;
      }
    })
    );
    webview.postMessage({
      command: "init",
      panelType: this.panelType
    });
  }

  public postMessage(
    name: string,
    data: string | { status: string; message: string | any }
  ) {
    if (this._view) {
      this._view.webview.postMessage({
        command: name,
        payload: data,
      });
    }
  }

  public async initPanel(event: vscode.TextEditor | vscode.TextDocumentChangeEvent | undefined) {
    if (event) {
      this._lastRenderedDocumentUri = event.document.uri;
      await this.init();
    }
  }
}

// Asset Lineage Panel
export class AssetLineagePanel extends BaseLineagePanel {
  public static readonly viewId = "bruin.assetLineageView";

  constructor(extensionUri: vscode.Uri) {
    super(extensionUri, "AssetLineage");
  }

  protected getComponentName(): string {
    return "AssetLineageFlow";
  }
}

// This function is called from the extension command to update lineage data
export function updateLineageData(data: any) {
  const dataStore = LineagePanel.getInstance();
  dataStore.setLineageData(data);
}
