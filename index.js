/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { MiniRemote } from './src/mini/MiniRemote';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
// The sheet MiniRemoteActivity.kt opens over other apps.
AppRegistry.registerComponent('MiniRemote', () => MiniRemote);
