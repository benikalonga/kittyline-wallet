import { walletCommands } from '../domain/wallet';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...walletCommands,
};
