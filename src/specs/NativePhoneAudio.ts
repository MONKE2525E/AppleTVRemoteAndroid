import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/** Sends what the phone plays to speakers. Payloads are typed in src/speakers/phoneAudio.ts. */
export interface Spec extends TurboModule {
  /** Plays to these speakers. Android asks first unless something is already being sent. False when that was declined. */
  start(mix: Object): Promise<boolean>;
  stop(): void;
  setVolume(level: CodegenTypes.Double): void;
  setSpeakerVolume(id: string, level: CodegenTypes.Double): void;
  /** Plays to a speaker again after something else was started on it. */
  retry(id: string): void;
  /** Also plays out loud on the phone. */
  setOnPhone(on: boolean): void;
  getState(): Promise<Object>;

  addListener(eventName: string): void;
  removeListeners(count: CodegenTypes.Double): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('PhoneAudio');
