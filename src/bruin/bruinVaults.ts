import { BruinCommand } from "./bruinCommand";

export const VAULT_MOVE_MIN_CLI_VERSION = "0.11.845";

export type VaultMoveStep = "vaults" | "plan" | "move";

export interface VaultMoveTarget {
  environment: string;
  name: string;
  vault: string;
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
