import { SafeAreaProvider } from 'react-native-safe-area-context';
import Renderer, { act } from 'react-test-renderer';
import { appleTVStore } from '../src/appletv/store';
import type { AppleTVDeviceInfo } from '../src/appletv/types';
import { AppsPanel } from '../src/apps/AppsPanel';
import { AddDevicePanel } from '../src/devices/AddDevicePanel';
import { InputCheck } from '../src/googletv/InputCheck';
import { inputMethods } from '../src/googletv/inputs';
import { MissingApp } from '../src/googletv/MissingApp';
import { forgetGoogleTvSetup, updateGoogleTvSetup } from '../src/googletv/setup';
import NativeAppleTV from '../src/specs/NativeAppleTV';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

const tv: AppleTVDeviceInfo = {
  id: 'googletv:1', name: 'Den', address: '10.0.0.2', port: 6466, model: 'Acme Set 55', identifier: 'googletv:1', kind: 'android_tv', controllable: true,
};
const refused = () => Object.assign(new Error("This TV can't open that"), { code: 'LINK_REFUSED' });
const launched = () => jest.mocked(NativeAppleTV.launchApp).mock.calls.map(([id]) => id);

const metrics = { frame: { x: 0, y: 0, width: 412, height: 915 }, insets: { left: 0, top: 0, right: 0, bottom: 0 } };
let tree: Renderer.ReactTestRenderer;
const render = async (element: React.ReactElement) => { await act(async () => { tree = Renderer.create(<SafeAreaProvider initialMetrics={metrics}>{element}</SafeAreaProvider>); }); };
const text = () => tree.root.findAll(n => (n.type as unknown) === 'Text').map(n => [n.props.children].flat().join('')).join('|');
const controls = (label: string) => tree.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
const press = async (label: string) => {
  expect(controls(label).length).toBeGreaterThan(0);
  await act(async () => { controls(label)[0].props.onPress(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(1600); });
};
const screens = (device = tv) => <><InputCheck device={device} /><AppsPanel device={device} active /><MissingApp device={device} /></>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.mocked(NativeAppleTV.launchApp).mockImplementation(async () => {});
  globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ results: [] }) })) as unknown as typeof fetch;
  appleTVStore.setConnection({ state: 'connected', device: tv, airplayPaired: true });
});
afterEach(async () => {
  await act(async () => { tree.unmount(); forgetGoogleTvSetup(tv.id); });
  jest.useRealTimers();
});

test('ports the TV was seen switching to become tiles above the apps', async () => {
  await render(screens());
  expect(text()).toContain('Add HDMI ports?');
  await press('Start');
  expect(NativeAppleTV.pressButton).toHaveBeenCalledWith('HOME');
  expect(text()).toContain('Is the TV on HDMI 1?');
  await press('Yes');
  await press('Yes');
  expect(text()).toContain('Is the TV on HDMI 3?');
  await press('No');
  expect(text()).toContain('HDMI ports added');
  await press('Done');
  expect(launched()).toEqual(['key:243', 'key:244', 'key:245']);
  expect(controls('Open HDMI 3')).toHaveLength(0);
  await press('Open HDMI 2');
  expect(launched().at(-1)).toBe('key:244');
  expect(NativeAppleTV.loadApps).not.toHaveBeenCalled();
});

test('a single match is not trusted, and a TV that never switches loses the feature', async () => {
  await render(screens());
  await press('Start');
  await press('Yes');
  await press('No');
  // The keys were wrong about HDMI 2, so the other way starts again from HDMI 1.
  expect(text()).toContain('Is the TV on HDMI 1?');
  expect(launched().at(-1)).toContain('mediatek');
  await press('No');
  expect(text()).toContain("HDMI ports aren't available");
  await press('OK');
  expect(controls('Add HDMI ports')).toHaveLength(0);
  expect(text()).not.toContain('HDMI');
  expect(controls('Open Netflix').length).toBeGreaterThan(0);
});

test('a TV that opens no input links is not asked about them', async () => {
  jest.mocked(NativeAppleTV.launchApp).mockImplementation(async id => { if (!id.startsWith('key:')) throw refused(); });
  const tcl = { ...tv, model: 'TCL Smart TV' };
  await render(screens(tcl));
  await press('Start');
  await act(async () => { await jest.advanceTimersByTimeAsync(1600); });
  expect(launched()).toEqual([inputMethods('TCL')[0].ports[0], 'key:243']);
  await press('No');
  expect(text()).toContain("HDMI ports aren't available");
});

test('the check is offered once by itself, then waits in the drawer', async () => {
  await render(screens());
  await press('Not now');
  expect(text()).not.toContain('Add HDMI ports?');
  await press('Add HDMI ports');
  expect(text()).toContain('Add HDMI ports?');
  await act(async () => { updateGoogleTvSetup(tv.id, {}); });
});

test('an app the TV cannot open can be hidden', async () => {
  updateGoogleTvSetup(tv.id, { offered: true, inputs: [] });
  await render(screens());
  jest.mocked(NativeAppleTV.launchApp).mockRejectedValueOnce(refused());
  await press('Open Twitch');
  expect(text()).toContain("Couldn't open Twitch");
  await press('Hide it');
  expect(controls('Open Twitch')).toHaveLength(0);
  expect(controls('Open Plex').length).toBeGreaterThan(0);
});

test('makers with their own input names get those first', () => {
  expect(inputMethods('Hisense SmartTV 4K')[0].ports[0]).toBe('content://android.media.tv/passthrough/com.hisense.tv.hitvinput%2F.hdmi.HdmiTvInputService%2FHW2');
  expect(inputMethods(null)[0].kind).toBe('key');
});

test('its code is six letters and digits', async () => {
  const other = { ...tv, id: 'googletv:2', name: 'Loft' };
  appleTVStore.setDiscovered([other]);
  await render(<AddDevicePanel onDone={jest.fn()} />);
  await press('Loft, Google TV or Android TV');
  const input = () => tree.root.find(n => n.props.accessibilityLabel === 'TV pairing code' && typeof n.props.onChangeText === 'function');
  await act(async () => { input().props.onChangeText('3b-dg'); });
  expect(input().props.value).toBe('3BD');
  expect(NativeAppleTV.submitPin).not.toHaveBeenCalled();
  await act(async () => { input().props.onChangeText('3bdc70'); });
  expect(NativeAppleTV.submitPin).toHaveBeenCalledWith('googletv:2', '3BDC70');
  await act(async () => { appleTVStore.setDiscovered([]); });
});
