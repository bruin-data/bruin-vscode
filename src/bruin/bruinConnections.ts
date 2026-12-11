import { BruinCommandOptions } from "../types";
import { BruinCommand } from "./bruinCommand";
import { BruinPanel } from "../panels/BruinPanel";
import { extractNonNullConnections } from "../utilities/helperUtils";

function isUnknownFlag(error: unknown, flag: string): boolean {
  const message = String(error);
  return message.includes("flag provided but not defined") && message.includes(`-${flag}`);
}

/**
 * Extends the BruinCommand class to implement the Bruin 'connections list' command.
 */
export class BruinConnections extends BruinCommand {
  /**
   * Specifies the Bruin command string.
   *
   * @returns {string} Returns the 'connections' command string.
   */
  protected bruinCommand(): string {
    return "connections";
  }

  /**
   * Return the connections List.
   * Communicates the results of the execution or errors back to the BruinPanel.
   *
   * @param {BruinCommandOptions} [options={}] - Optional parameters for execution, including flags and errors.
   * @returns {Promise<void>} A promise that resolves when the execution is complete or an error is caught.
   */
  public async getConnections({
    flags = ["list"],
    ignoresErrors = false,
    environment,
  }: BruinCommandOptions & { environment?: string } = {}): Promise<void> {
    // Add environment flag if provided
    const commandFlags = environment 
      ? ["list", "-env", environment]
      : flags;

    await this.listJSON(commandFlags, ignoresErrors, true)
      .then(
        (result) => {
          const connections = JSON.parse(result);
          this.postMessageToPanels("success", connections);
          return connections;
        },
        (error) => {
          console.error("Error occurred while getting connections:", error); // Debug message
          if (error.includes("No help topic for")) {
            const cliError =
              "The Bruin CLI command was not recognized. Please check that Bruin CLI is installed and the command is correct.";
            //   console.error("CLI error message:", cliError); // Debug message
            this.postMessageToPanels("error", cliError);
          } else {
            // Try to parse JSON error and extract the error message
            let errorMessage = error;
            try {
              const parsedError = JSON.parse(error);
              if (parsedError.error) {
                errorMessage = parsedError.error;
              }
            } catch {
              // If not JSON, use the original error
            }
            this.postMessageToPanels("error", errorMessage);
          }
        }
      )
      .catch((err) => {
        console.error("Connections list command error", err);
      });
  }

  // listJSON lists connections as JSON. Newer CLIs print it only with --dangerously-output-json and reject -o json,
  // since it holds secret values; older CLIs don't know the flag and use -o json.
  private async listJSON(flags: string[], ignoresErrors: boolean, asWritten: boolean): Promise<string> {
    const list = (jsonFlags: string[]) => (asWritten ? this.listAsWritten(jsonFlags) : this.run(jsonFlags));
    try {
      try {
        return await list([...flags, "--dangerously-output-json"]);
      } catch (error) {
        if (isUnknownFlag(error, "dangerously-output-json")) {
          return await list([...flags, "-o", "json"]);
        }
        throw error;
      }
    } catch (error) {
      if (ignoresErrors) {
        return "";
      }
      throw error;
    }
  }

  // listAsWritten lists settings as .bruin.yml writes them, so saving an edit keeps ${VAR} references and key file
  // paths instead of writing their values. CLIs without --as-written get the list as before.
  private async listAsWritten(flags: string[]): Promise<string> {
    try {
      return await this.run([...flags, "--as-written"]);
    } catch (error) {
      if (isUnknownFlag(error, "as-written")) {
        return this.run(flags);
      }
      throw error;
    }
  }

  /**
   * Helper function to post messages to the panel with a specific status and message.
   *
   * @param {string} status - Status of the message ('success' or 'error').
   * @param {string | any} message - The message content to send to the panel.
   */
  private postMessageToPanels(status: string, message: string | any) {
    BruinPanel.postMessage("connections-list-message", { status, message });
  }

  /**
   * Get connections specifically for the Activity Bar provider.
   * Returns the connections directly without posting to panels.
   *
   * @param {BruinCommandOptions} [options={}] - Optional parameters for execution, including flags and errors.
   * @returns {Promise<Connection[]>} A promise that resolves with the connections array.
   */
  public async getConnectionsForActivityBar({
    flags = ["list"],
    ignoresErrors = false,
    environment,
  }: BruinCommandOptions & { environment?: string } = {}): Promise<any[]> {
    try {
      // Add environment flag if provided
      const commandFlags = environment 
        ? ["list", "-env", environment]
        : flags;
        
      const result = await this.listJSON(commandFlags, ignoresErrors, false);
      const connections = extractNonNullConnections(JSON.parse(result));
      return connections;
    } catch (error) {
      console.error("Error occurred while getting connections for activity bar:", error);
      throw error;
    }
  }
}

/**
 * Extends the BruinCommand class to implement the Bruin 'connections delete' command.
 */
export class BruinDeleteConnection extends BruinCommand {
  bruinWorkspace: string = "";
  /**
   * Specifies the Bruin command string.
   *
   * @returns {string} Returns the 'connections delete' command string.
   */
  protected bruinCommand(): string {
    return "connections";
  }
  // bruin connections delete --env staging --name MY_SECRET       # Delete a connection
  // Returns the CLI's error message, or undefined when the connection was deleted.
  public async deleteConnection(
    env: string,
    connectionName: string,
    {
      flags = ["delete", "--env", env, "--name", connectionName],
      ignoresErrors = false,
      notify = true,
    }: BruinCommandOptions & { notify?: boolean } = {}
  ): Promise<string | undefined> {
    try {
      await this.run([...flags], { ignoresErrors });
    } catch (error) {
      console.error("Error occurred while deleting connection:", error);
      if (notify) {
        this.postMessageToPanels("error", cliErrorMessage(error), env, connectionName);
      }
      return cliErrorMessage(error);
    }
    if (notify) {
      this.postMessageToPanels(
        "success",
        `Connection "${connectionName}" deleted successfully.`,
        env,
        connectionName
      );
    }
    return undefined;
  }

  private postMessageToPanels(status: string, message: string, environment: string, name: string) {
    BruinPanel.postMessage("connection-deleted-message", { status, message, environment, name });
  }
}
export class BruinTestConnection extends BruinCommand {
  bruinWorkspace: string = "";

  protected bruinCommand(): string {
    return "connections";
  }
  public isLoading: boolean = false;

  public async testConnection(
    env: string,
    connectionName: string,
    connectionType: string,
    { ignoresErrors = false }: BruinCommandOptions = {}
  ): Promise<void> {
    this.isLoading = true;
    const flags = [
      "test",
      "--env",
      env,
      "--type",
      connectionType,
      "--name",
      connectionName,
      "-o",
      "json",
    ];
    console.log("Testing connection with flags:", flags); // Debug message
    BruinPanel.postMessage("connection-tested-message", {
      status: "loading",
      message: "Testing connection...",
    });
    try {
      await this.run(flags, { ignoresErrors })
        .then(
          (result) => {
            if(result.includes("support")){
              this.postMessageToPanels("unsupported", result);
              return;
            }
            console.log(`Successfully tested connection "${connectionName}".`); // Debug message
            
            this.postMessageToPanels(
              "success",
              `Connection "${connectionName}" tested successfully.`
            );
          },
          (error) => {
            console.error("Error occurred while testing connection:", error); // Debug message
            this.postMessageToPanels("error", error);
          }
        )
        .catch((err) => {
          console.error("Connections test command error", err);
        });
    } finally {
      this.isLoading = false;
    }
  }

  private postMessageToPanels(status: string, message: any) {
    BruinPanel.postMessage("connection-tested-message", { status, message });
  }
}

export class BruinCreateConnection extends BruinCommand {
  bruinWorkspace: string = "";

  protected bruinCommand(): string {
    return "connections";
  }

  // Returns the CLI's error message, or undefined when the connection was added.
  public async createConnection(
    env: string,
    connectionName: string,
    connectionType: string,
    credentials: any,
    { ignoresErrors = false, notify = true }: BruinCommandOptions & { notify?: boolean } = {}
  ): Promise<string | undefined> {
    const credentialsString = JSON.stringify(credentials);
    const flags = [
      "add",
      "--env",
      env,
      "--type",
      connectionType,
      "--name",
      connectionName,
      "--credentials",
      credentialsString,
      "-o",
      "json",
    ];

    let errorMessage: string | undefined;
    try {
      const result = await this.run(flags, { ignoresErrors });
      if (result) {
        errorMessage = cliErrorMessage(result);
      }
    } catch (error) {
      errorMessage = cliErrorMessage(error);
    }

    if (notify) {
      if (errorMessage === undefined) {
        this.postMessageToPanels("success", {
          name: connectionName,
          type: connectionType,
          environment: env,
          credentials: credentials,
        });
      } else {
        this.postMessageToPanels("error", errorMessage);
      }
    }
    return errorMessage;
  }

  private postMessageToPanels(status: string, message: any) {
    BruinPanel.postMessage("connection-created-message", { status, message });
  }
}

export class BruinGetAllBruinConnections extends BruinCommand {
  protected bruinCommand(): string {
    return "internal";
  }

  public async getConnectionsListFromSchema({
    flags = ["connections"],
    ignoresErrors = false,
  }: BruinCommandOptions = {}): Promise<void> {
    await this.run([...flags], { ignoresErrors })
      .then(
        (result) => {
          const connections = JSON.parse(result);
          this.postMessageToPanels("success", connections);
          return connections;
        },
        (error) => {
          this.postMessageToPanels("error", error);
        }
      )
      .catch((err) => {
        console.error("Internal Connections command error", err);
      });
  }

  private postMessageToPanels(status: string, message: string | any) {
    BruinPanel.postMessage("connections-schema-message", { status, message });
  }
}

/**
 * cliErrorMessage is the message a failed CLI call gave: the "error" of its JSON output, or its text.
 */
export function cliErrorMessage(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error ?? "")).trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === "string") {
      return parsed.error;
    }
  } catch {
    // Not JSON: the CLI printed the message as text.
  }
  return text;
}
