import { Uri } from "vscode";
import * as vscode from "vscode";
import { bruinWorkspaceDirectory } from "../../bruin";
import {
  BruinConnections,
  BruinCreateConnection,
  BruinDeleteConnection,
  BruinGetAllBruinConnections,
  BruinTestConnection,
  cliErrorMessage,
} from "../../bruin/bruinConnections";
import {
  BruinVaults,
  VAULT_MOVE_MANY_MIN_CLI_VERSION,
  VAULT_MOVE_MIN_CLI_VERSION,
  VaultMoveStep,
  VaultMoveTarget,
} from "../../bruin/bruinVaults";
import { cliSupports } from "../../bruin/bruinUtils";
import { BruinIngestrSources } from "../../bruin/bruinIngestrSources";
import { getBruinExecutablePath } from "../../providers/BruinExecutableService";

/**
 * Get working directory for Bruin commands with fallback to workspace root
 */
async function getWorkingDirectory(lastRenderedDocumentUri: Uri | undefined): Promise<string> {
  try {
    if (lastRenderedDocumentUri) {
      const workspaceDir = await bruinWorkspaceDirectory(lastRenderedDocumentUri.fsPath);
      if (workspaceDir) {
        return workspaceDir;
      }
    }
    
    // Fallback to the first workspace folder
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (workspaceFolder) {
      return workspaceFolder.uri.fsPath;
    }
    
    throw new Error("No workspace found");
  } catch (error) {
    console.error("Error getting working directory:", error);
    throw new Error(`Failed to determine working directory: ${error}`);
  }
}

export const getConnections = async (lastRenderedDocumentUri: Uri | undefined) => {
  try {
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinConnections = new BruinConnections(getBruinExecutablePath(), workingDirectory);
    await bruinConnections.getConnections();
  } catch (error) {
    console.error("Error getting connections:", error);
    throw error;
  }
};

export const getConnectionsListFromSchema = async (lastRenderedDocumentUri: Uri | undefined) => {
  try {
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinConnections = new BruinGetAllBruinConnections(getBruinExecutablePath(), workingDirectory);
    await bruinConnections.getConnectionsListFromSchema();
  } catch (error) {
    console.error("Error getting connections list from schema:", error);
    throw error;
  }
};

export const deleteConnection = async (
  env: string,
  connectionName: string,
  lastRenderedDocumentUri: Uri | undefined
) => {
  try {
    console.log("Deleting connection:", { env, connectionName });
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinConnections = new BruinDeleteConnection(getBruinExecutablePath(), workingDirectory);
    await bruinConnections.deleteConnection(env, connectionName);
  } catch (error) {
    console.error("Error deleting connection:", error);
    throw error;
  }
};

export const createConnection = async (
  env: string,
  connectionName: string,
  connectionType: string,
  credentials: any,
  lastRenderedDocumentUri: Uri | undefined
) => {
  try {
    console.log("Creating connection");
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinConnections = new BruinCreateConnection(getBruinExecutablePath(), workingDirectory);
    await bruinConnections.createConnection(env, connectionName, connectionType, credentials);
  } catch (error) {
    console.error("Error creating connection:", error);
    throw error;
  }
};

// UI-only fields that come with a connection from the webview and are not settings.
const connectionUiFields = new Set(["id", "name", "type", "environment", "isEmpty", "credentials"]);

const connectionSettings = (connection: any): Record<string, unknown> => {
  const settings = { ...(connection?.credentials ?? connection ?? {}) };
  for (const field of connectionUiFields) {
    delete settings[field];
  }
  return settings;
};

/**
 * replaceConnection edits a connection the way the CLI allows, by deleting it and adding it again. If adding the new
 * one fails, the original is added back, so a failed edit never loses the connection or its 1Password link.
 * Returns an error message to show, or undefined on success.
 */
export const replaceConnection = async (
  oldConnection: any,
  newConnection: any,
  lastRenderedDocumentUri: Uri | undefined
): Promise<string | undefined> => {
  const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
  const deleter = new BruinDeleteConnection(getBruinExecutablePath(), workingDirectory);
  const deleteError = await deleter.deleteConnection(oldConnection.environment, oldConnection.name, {
    notify: false,
  });
  if (deleteError !== undefined) {
    return `Could not update the connection: ${deleteError}`;
  }

  const creator = new BruinCreateConnection(getBruinExecutablePath(), workingDirectory);
  const createError = await creator.createConnection(
    newConnection.environment,
    newConnection.name,
    newConnection.type,
    newConnection.credentials,
    { notify: false }
  );
  if (createError === undefined) {
    return undefined;
  }

  const restoreError = await creator.createConnection(
    oldConnection.environment,
    oldConnection.name,
    oldConnection.type,
    connectionSettings(oldConnection),
    { notify: false }
  );
  if (restoreError !== undefined) {
    return `Could not update the connection: ${createError}. The original connection could not be added back either: ${restoreError}`;
  }
  return `Could not update the connection: ${createError}. The original connection was kept.`;
};

/**
 * runVaultMoveStep runs one step of moving a connection into 1Password: listing the vaults, planning the move or
 * moving. Listing the vaults picks the project, which the reply returns; planning and moving must be given it back, so
 * opening a file from another project while the dialog is open never moves a connection of that other project.
 * It returns the reply for the webview: the CLI's JSON as data, or a message to show.
 */
export const runVaultMoveStep = async (
  step: VaultMoveStep,
  target: VaultMoveTarget,
  lastRenderedDocumentUri: Uri | undefined,
  project?: string
): Promise<{
  status: "success" | "error" | "unsupported";
  data?: unknown;
  message?: string;
  project?: string;
  moveMany?: boolean;
}> => {
  if (step === "vaults" && !(await cliSupports(VAULT_MOVE_MIN_CLI_VERSION))) {
    return {
      status: "unsupported",
      message: `Moving a connection to 1Password needs Bruin CLI ${VAULT_MOVE_MIN_CLI_VERSION} or newer. Update it with "bruin upgrade".`,
    };
  }
  if (step !== "vaults" && !project) {
    return { status: "error", message: "The project of this connection is unknown. Close this dialog and open it again." };
  }
  try {
    const workingDirectory = step === "vaults" ? await getWorkingDirectory(lastRenderedDocumentUri) : project!;
    const vaults = new BruinVaults(getBruinExecutablePath(), workingDirectory);
    const steps = {
      vaults: () => vaults.listVaults(),
      plan: () => vaults.planMove(target),
      move: () => vaults.move(target),
      moveMany: () => vaults.moveMany(target),
    };
    const data = await steps[step]();
    if (step === "vaults") {
      // An older CLI moves only the last --name of a batch, so batching needs a confirmed version.
      const moveMany = await cliSupports(VAULT_MOVE_MANY_MIN_CLI_VERSION, false);
      return { status: "success", data, project: workingDirectory, moveMany };
    }
    return { status: "success", data, project: workingDirectory };
  } catch (error) {
    return { status: "error", message: cliErrorMessage(error) };
  }
};

/**
 * createVault creates a 1Password vault with `bruin connections vaults create`. CLIs from before that command fail
 * with an unknown flag, which is turned into a request to upgrade.
 */
export const createVault = async (
  name: string,
  lastRenderedDocumentUri: Uri | undefined,
  project?: string
): Promise<{ status: "success" | "error" | "unsupported"; data?: unknown; message?: string }> => {
  try {
    const workingDirectory = project || (await getWorkingDirectory(lastRenderedDocumentUri));
    const vaults = new BruinVaults(getBruinExecutablePath(), workingDirectory);
    return { status: "success", data: await vaults.createVault(name) };
  } catch (error) {
    const message = cliErrorMessage(error);
    if (message.includes("flag provided but not defined")) {
      return {
        status: "unsupported",
        message: 'Creating vaults needs a newer Bruin CLI. Update it with "bruin upgrade", or create the vault in 1Password.',
      };
    }
    return { status: "error", message };
  }
};

export const testConnection = async ( 
  env: string,
  connectionName: string,
  connectionType: string,
  lastRenderedDocumentUri: Uri | undefined
) => {
  try {
    console.log("Testing connection");
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinConnection = new BruinTestConnection(getBruinExecutablePath(), workingDirectory);
    await bruinConnection.testConnection(env, connectionName, connectionType);
  } catch (error) {
    console.error("Error testing connection:", error);
    throw error;
  }
};

export const getIngestrSourceTables = async (
  sourceType: string,
  lastRenderedDocumentUri: Uri | undefined
) => {
  try {
    console.log("Getting ingestr source tables for type:", sourceType);
    const workingDirectory = await getWorkingDirectory(lastRenderedDocumentUri);
    const bruinIngestrSources = new BruinIngestrSources(getBruinExecutablePath(), workingDirectory);
    await bruinIngestrSources.getIngestrSources(sourceType);
  } catch (error) {
    console.error("Error getting ingestr source tables:", error);
    throw error;
  }
};