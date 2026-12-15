# Bruin

Bruin is a unified analytics platform that enables data professionals to work end-to-end for their data pipelines. This extension is built to improve the development experience of data products on Bruin using Visual Studio Code.

## 🚀 Key Features

### Assets Details viewer

- Show and update asset details from the UI.
- Renders SQL content within a VS Code Webview.
- Copy SQL content with a single click.
- Auto-refreshes when the file is updated.
- Supports running and validating assets with options like `--downstream` via checkboxes.
- Date inputs for selecting start and end dates for the `run` command.

![GIF of Asset Details Panel](https://github.com/bruin-data/bruin-vscode/blob/main/screenshots/asset-details-tab-new.gif?raw=true)

### Connections Management

- Display and manage connections integrated with Bruin CLI.
- Add, remove or duplicate connections directly from the UI.
- Test existing connections to ensure their validity.

![GIF of Connection Manager](https://github.com/bruin-data/bruin-vscode/blob/main/screenshots/manage-connections.gif?raw=true)

### Database Explorer

- Browse your connections, schemas, and tables from the **Databases** view in the activity bar.
- Refresh individual connections or schemas in place.
- Open table details (columns and metadata) for any table directly from the tree.

### Bruin Settings

- The _Settings_ tab in the side panel provides a straightforward way to install and update the Bruin CLI.
- Access Bruin documentation or view system information with a single click.
  ![Screenshot of Settings Tab](https://github.com/bruin-data/bruin-vscode/blob/main/screenshots/bruin-settings.png?raw=true)

### Asset Lineage

- View and interact with the lineage of assets.
- Expand each node to see dependencies and easily access asset files.
- Toggle visibility for upstream and downstream assets.

![GIF of Lineage Panel](https://github.com/bruin-data/bruin-vscode/blob/main/screenshots/lineage-panel-with-options.gif?raw=true)

### Query Preview Panel

- Visualizes query execution results in a new panel.
- Displays formatted output for easier analysis.
- Supports multi-tab functionality to run different queries separately.
- Preview a highlighted SQL snippet with the **Preview Selected Query** CodeLens or the `Ctrl+Shift+R` / `Cmd+Shift+R` shortcut.

![GIF of Lineage Panel](https://github.com/bruin-data/bruin-vscode/blob/main/screenshots/query-preview-options.gif?raw=true)

### Table Diff

- Compare two tables and view the differences side by side in a dedicated panel.

### Run History

- Review the history of your Bruin runs from the **Run History** panel.

### Autocomplete and Snippets

- Autocomplete support for `.bruin.yml`, `pipeline.yml`, and `*.asset.yml` files with predefined options and schema validations.
- Snippets for creating Bruin root configuration, pipelines, and assets.

#### Keyboard Shortcuts for Autocomplete

- **Manual Trigger**:
  - **Windows/Linux**: `Ctrl+Space`
  - **Mac**: `Option+Esc` (⌥+Esc)
- **Auto Trigger**: Completions appear automatically when typing `:` or `-` followed by a space

💡 **Tip**: If manual completion doesn't work with the default shortcuts, check your VS Code keyboard shortcuts by going to `File > Preferences > Keyboard Shortcuts` (or `Code > Preferences > Keyboard Shortcuts` on Mac) and search for "trigger suggest".

## Installation

1. Open Visual Studio Code.
2. Navigate to the Extensions view (Ctrl+Shift+X).
3. Search for "Bruin" and click Install.

**Note**: Ensure that you have the Bruin CLI installed on your system before using the new features. For guidance on installing the Bruin CLI, please refer to the [official documentation](https://github.com/bruin-data/bruin).

## Getting Started

After installing, run the **Bruin: Show Getting Started Walkthrough** command from the Command Palette to learn the essential features and shortcuts. The walkthrough also opens automatically the first time the extension is activated.

## Release Notes

### Recent Update
- **0.86.1**: Query Preview now keeps list and struct cells on a single line with an expand arrow, and Toggle Line Comment uses # inside /* @bruin */ blocks.
- **0.86.0**: Link a connection to an existing 1Password item, or create a new vault, from the connection form. Moving several connections to 1Password now asks for approval once.
- **0.85.2**: Improved the Move to 1Password dialog
- **0.85.1**: Added **Move to 1Password** to environment headers, to move several connections at once.
- **0.85.0**: Added **Move to 1Password** to a connection's menu: pick a vault, review which settings move and which stay in `.bruin.yml`, then confirm. Key files are attached to the 1Password item, and the connection shows a 1Password badge once linked. Requires Bruin CLI 0.11.845 or newer
- **0.84.12**: Synced YAML schemas with the latest Bruin CLI
- **0.84.11**: Fixed saving asset secrets so a blank “inject as” is no longer written as inject_as: "" and removing a secret no longer moves its value onto the next one.
- **0.84.10**: Fixed the lineage panel showing an outdated graph when asset files change outside VS Code (e.g. from the CLI or an AI agent); it now refreshes automatically.
- **0.84.9**: Custom check queries in assets are now highlighted as SQL with a subtle background, instead of showing as plain YAML text.
- **0.84.8**: Ingestr assets that set a `connection` or `destination_connection` now show the destination as coming from that connection instead of "Required".
- **0.84.7**: Faster asset panel and lineage for large pipelines, and fixed the lineage graph clipping or jumping after it loads.
- **0.84.6**: Fixed the Table Diff panel showing a raw `{"error": ...}` JSON blob instead of the actual error message when a diff fails.
- **0.84.5**: Fixed unreadable header text when sorting a column in the query preview.
- **0.84.4**: Added an environment selector to the SQL query preview toolbar, so you can preview queries against a different environment without changing the default in `.bruin.yml`. The choice is pinned for the session; pick "Follow asset panel" to track the asset panel's environment again.
- **0.84.3**: Fixed the asset panel showing stale content when switching between open assets (most noticeable on Windows) — it now refreshes immediately instead of needing the Bruin tab closed and reopened, and switching between assets is faster (the asset is parsed once per switch instead of twice).
- **0.84.2**: Added a "Full Refresh" toggle to ingestr assets that sets `parameters.full_refresh: true`, so the asset always runs in full-refresh mode (e.g. for a periodic full load to detect deleted source records), independent of the run-time full-refresh checkbox.
- **0.84.1**: Added a "+" button on databases in the Databases panel to open a new empty query connected to that database.
- **0.84.0**: Configure Bruin MCP for any client using the standard `mcpServers` config (e.g. CoCo) via a custom config path, alongside the built-in one-click clients.
- **0.83.6**: Fixed column lineage not drawing edges (or highlighting on hover) for assets with uppercase letters in their names.
- **0.83.5**: Fixed column lineage not drawing edges (and hover highlighting nothing) when a query references its upstreams with a catalog-qualified name.
- **0.83.4**: Restored the column lineage highlight on hover, and fixed syntax highlighting breaking on apostrophes inside Jinja comments.
- **0.83.3**: Show Fabric, MSSQL and Synapse connections in the Databases panel, and fixed pipeline lineage getting stuck on "Building pipeline lineage…".
- **0.83.2**: Switching assets updates the SQL editor and lineage in place instead of reloading.
- **0.83.1**: Preview Dashboard offers to install or update `dac` when it's missing or below the required version.
- **0.83.0**: Added a Dashboards-as-Code preview — open a dashboard YAML and click the Preview Dashboard button in the editor toolbar to render it in a theme-matched webview backed by `dac serve`, with live reload on edit and an Open-in-Browser button.
- **0.82.6**: Made the asset lineage panel faster to open and switch, with column lineage loaded on demand and pipeline parses cached.
- **0.82.5**: Fixed the Run dropdown being clipped on ingestr assets, and added a "Run with debug" option that runs the asset with `--debug`.
- **0.82.4**: Fixed the "Apply-Sensor-Mode" checkbox using a stale mode: changing the `bruin.run.sensorMode` setting now takes effect immediately in an open asset panel instead of only after reopening it. The checkbox tooltip also shows the active mode and points to the setting.
- **0.82.3**: Restored the Materialization section for ingestr assets (now supported by the Bruin CLI), limited to the options ingestr supports: type "table" only and the create+replace, delete+insert, append, merge, and truncate+insert strategies.
- **0.82.2**: Hid the Materialization section in the asset Details tab for ingestr assets, which don't support materialization, and added a warning when a `materialization` block is added to an ingestr asset.
- **0.82.1**: Fixed "run multiple assets" producing a truncated command with a cut-off path and dangling quote for large selections, which now run via a temporary script file.
- **0.82.0**: Overhauled column-level lineage: fixed the "No column lineage data found" error, added a pipeline-wide column view, and expanded participating assets by default so the arrows are visible.
- **0.81.5**: Regenerated config-schema.json for all 136 connection types from the Bruin CLI, fixing Athena lint so profile-based connections validate correctly.
- **0.81.4**: Added multi-column sorting to the query preview results table — click headers to sort by several columns at once (most recently clicked is the primary key), with a "Sorted by" bar to flip direction, remove a column, or clear all.
- **0.81.3**: Recognized Tableau assets and synced the full set of Bruin CLI asset types, fixing validation errors and missing autocompletion for newer types.
- **0.81.2**: Fixed invalid schedule CodeLens labels for cron step patterns (e.g. `0 */6 * * *`) by generating them with `cronstrue`.
- **0.81.1**: Improved lineage panel performance — switching files no longer reloads the whole webview or leaks listeners, the hidden panel is retained so reopening is instant and shows the current asset, and the `+` expand button now zooms out to reveal newly added nodes.
- **0.81.0**: Added local backfill support with interval chunking — run backfills by splitting a date range into chunks (daily, weekly, monthly, etc.) with stop-on-failure option. Backfill runs are grouped in the Run History panel as expandable rows.
- **0.80.5**: Flattened the run variables UI — overrides appear inline under the run controls, all variables visible at once, with the "Variable overrides" toggle auto-enabled when an override is entered.
- **0.80.4**: Allowed `options` on MSSQL/Synapse connections in `.bruin.yml`; made connection environments collapsible (collapsed by default) with a connection count per environment.
- **0.80.3**: Added Fabric as a valid ingestr destination; updated dependencies.
- **0.80.2**: Added a connection picker to "Fill from DB" so columns can be filled from the source (or any other) connection, with auto-suggestion on ingestr assets.
- **0.80.1**: Added warning for `interval_modifiers` typos.
- **0.80.0**: Added variant selector to the asset panel for pipelines that declare variants. The selected variant is passed to `bruin run` as `--variant <name>`.
- **0.79.9**: Improved Ingestr asset display with edit/view mode toggle.

For a full changelog, see Bruin Extension [Changelog](https://github.com/bruin-data/bruin-vscode/blob/main/CHANGELOG.md).
