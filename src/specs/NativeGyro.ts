import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/** Motion sensors for the gyro prototype. */
export interface Spec extends TurboModule {
  /** Turns the sensors on, keeps the screen on and stops it from rotating. */
  start(): void;
  stop(): void;
  /** Starts keeping samples. */
  begin(): void;
  discard(): void;
  /** Writes the samples since begin() as <name>.csv and resolves how many gyro samples it holds. */
  save(name: string, meta: string): Promise<number>;
  remove(name: string): void;
  listTakes(): Promise<string[]>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Gyro');
