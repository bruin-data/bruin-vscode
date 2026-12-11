import { BruinCommand } from "./bruinCommand";

export const VAULT_MOVE_MIN_CLI_VERSION = "0.11.845";
// The first CLI that moves several connections in one run, so 1Password asks for approval once. Older ones take only
// the last --name, so they must not be given several.
export const VAULT_MOVE_MANY_MIN_CLI_VERSION = "0.11.850";

export type VaultMoveStep = "vaults" | "plan" | "move" | "moveMany";

export interface VaultMoveTarget {
  environment: string;
  name: string;
  vault: string;
  names?: string[];
}

/**
 * Runs the CLI commands that move a connection into a 1Password item: `connections vaults` and
 * `connections move-to-vault`, as a dry run for the plan and with --yes for the move.
 */
export class BruinVaults extends BruinCommand {
  protected bruinCommand(): string {
    return "connections";
  }

  public async listVaults(): Promise<unknown> {
    return JSON.parse(await this.run(["vaults", "-o", "json"]));
  }

  public async createVault(name: string): Promise<unknown> {
    return JSON.parse(await this.run(["vaults", "create", "--name", name, "-o", "json"]));
  }

  public async planMove(target: VaultMoveTarget): Promise<unknown> {
    return JSON.parse(await this.run([...moveFlags(target), "--dry-run", "-o", "json"]));
  }

  public async move(target: VaultMoveTarget): Promise<unknown> {
    return JSON.parse(await this.run([...moveFlags(target), "--yes", "-o", "json"]));
  }

  // moveMany moves several connections in one run. The CLI exits with an error when any of them fails, but still prints
  // what moved on stdout, so that output is the result too, even when something was also written to stderr.
  public async moveMany({ environment, names = [], vault }: VaultMoveTarget): Promise<unknown> {
    const flags = ["move-to-vault", "--env", environment, ...names.flatMap((name) => ["--name", name])];
    try {
      return JSON.parse(await this.run([...flags, "--vault", vault, "--yes", "-o", "json"], { rejectsWithOutput: true }));
    } catch (error) {
      const result = parseJSON(String(error));
      if (result && Array.isArray(result.moved)) {
        return result;
      }
      throw error;
    }
  }
}

const moveFlags = ({ environment, name, vault }: VaultMoveTarget) => [
  "move-to-vault",
  "--env",
  environment,
  "--name",
  name,
  "--vault",
  vault,
];

const parseJSON = (text: string): any => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
